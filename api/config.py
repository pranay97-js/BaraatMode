"""Environment configuration with fail-closed security guards."""
import os
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

from shared.repository import DynamoRepository, LocalDynamoRepository


@dataclass(frozen=True)
class Settings:
    app_env: str
    aws_region: str
    ddb_mode: str
    dynamodb_table_name: str
    dynamodb_endpoint_url: str | None
    local_adapter_sqlite_path: str
    auth_mode: str
    cognito_user_pool_id: str
    cognito_client_id: str
    solver_mode: str
    solver_url: str
    solver_lambda_name: str
    solver_time_limit_seconds: float
    solver_random_seed: int
    solver_num_workers: int
    notification_provider: str
    enable_external_messaging: bool
    notification_default_cooldown_minutes: int
    cors_allow_origins: tuple[str, ...]
    fixture_clock_iso: str

    def validate_runtime_safety(self) -> None:
        if self.app_env in ("staging", "production") and self.auth_mode == "local-dev":
            raise RuntimeError("Unsafe configuration: AUTH_MODE=local-dev is forbidden in staging/production")
        if self.enable_external_messaging:
            raise RuntimeError("Unsafe configuration: ENABLE_EXTERNAL_MESSAGING=true is disabled in this release")
        if self.notification_provider != "simulator":
            raise RuntimeError("Unsafe configuration: only NOTIFICATION_PROVIDER=simulator is enabled in this release")
        if self.auth_mode == "cognito" and (not self.cognito_user_pool_id or not self.cognito_client_id):
            raise RuntimeError("Cognito configuration missing while AUTH_MODE=cognito")


def load_settings() -> Settings:
    origins = tuple(
        o.strip()
        for o in os.getenv("CORS_ALLOW_ORIGINS", "http://localhost:5173").split(",")
        if o.strip()
    )
    settings = Settings(
        app_env=os.getenv("APP_ENV", "local"),
        aws_region=os.getenv("AWS_REGION", "ap-south-1"),
        ddb_mode=os.getenv("DDB_MODE", "local-adapter"),
        dynamodb_table_name=os.getenv("DYNAMODB_TABLE_NAME", "BaraatMode-local"),
        dynamodb_endpoint_url=os.getenv("DYNAMODB_ENDPOINT_URL") or None,
        local_adapter_sqlite_path=os.getenv("LOCAL_ADAPTER_SQLITE_PATH", "./.data/baraatmode-ddb.sqlite"),
        auth_mode=os.getenv("AUTH_MODE", "local-dev"),
        cognito_user_pool_id=os.getenv("COGNITO_USER_POOL_ID", ""),
        cognito_client_id=os.getenv("COGNITO_CLIENT_ID", ""),
        solver_mode=os.getenv("SOLVER_MODE", "in-process"),
        solver_url=os.getenv("SOLVER_URL", "http://localhost:8002"),
        solver_lambda_name=os.getenv("SOLVER_LAMBDA_NAME", ""),
        solver_time_limit_seconds=float(os.getenv("SOLVER_TIME_LIMIT_SECONDS", "2.0")),
        solver_random_seed=int(os.getenv("SOLVER_RANDOM_SEED", "42")),
        solver_num_workers=int(os.getenv("SOLVER_NUM_WORKERS", "1")),
        notification_provider=os.getenv("NOTIFICATION_PROVIDER", "simulator"),
        enable_external_messaging=os.getenv("ENABLE_EXTERNAL_MESSAGING", "false").lower() == "true",
        notification_default_cooldown_minutes=int(os.getenv("NOTIFICATION_DEFAULT_COOLDOWN_MINUTES", "90")),
        cors_allow_origins=origins,
        fixture_clock_iso=os.getenv("FIXTURE_CLOCK_ISO", "2026-12-19T17:00:00+05:30"),
    )
    settings.validate_runtime_safety()
    return settings


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return load_settings()


def build_repository(settings: Settings):
    if settings.ddb_mode == "local-adapter":
        return LocalDynamoRepository(Path(settings.local_adapter_sqlite_path))
    import boto3

    kwargs = {"region_name": settings.aws_region}
    if settings.ddb_mode == "dynamodb-local":
        kwargs.update(
            endpoint_url=settings.dynamodb_endpoint_url or "http://localhost:8001",
            aws_access_key_id="local",
            aws_secret_access_key="local",
        )
    client = boto3.client("dynamodb", **kwargs)
    return DynamoRepository(client, settings.dynamodb_table_name)


def ensure_local_table_exists(settings: Settings) -> None:
    """Create the single-table schema automatically when targeting DynamoDB Local."""
    if settings.ddb_mode != "dynamodb-local":
        return
    import boto3
    from botocore.exceptions import ClientError

    client = boto3.client(
        "dynamodb",
        region_name=settings.aws_region,
        endpoint_url=settings.dynamodb_endpoint_url or "http://localhost:8001",
        aws_access_key_id="local",
        aws_secret_access_key="local",
    )
    try:
        client.describe_table(TableName=settings.dynamodb_table_name)
    except ClientError as exc:
        if exc.response.get("Error", {}).get("Code") != "ResourceNotFoundException":
            raise
        client.create_table(
            TableName=settings.dynamodb_table_name,
            BillingMode="PAY_PER_REQUEST",
            KeySchema=[
                {"AttributeName": "PK", "KeyType": "HASH"},
                {"AttributeName": "SK", "KeyType": "RANGE"},
            ],
            AttributeDefinitions=[
                {"AttributeName": "PK", "AttributeType": "S"},
                {"AttributeName": "SK", "AttributeType": "S"},
            ],
        )
