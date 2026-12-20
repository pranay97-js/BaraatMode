"""Admin-only Cognito staff bootstrap + trusted DynamoDB STAFF#<sub_id> membership writer.

Run as module from repository root:
  python -m infra.scripts.bootstrap_staff --user-pool-id <pool> --table-name <table> --email host@example.com --role Host
"""
import argparse
import getpass
import os

import boto3

from shared.repository import wedding_pk


def bootstrap_staff_user(
    *,
    region: str,
    user_pool_id: str,
    table_name: str,
    wedding_id: str,
    email: str,
    role: str,
    temporary_password: str | None = None,
) -> dict:
    if role not in ("Host", "Usher"):
        raise ValueError("role must be 'Host' or 'Usher'")

    cognito = boto3.client("cognito-idp", region_name=region)
    ddb = boto3.resource("dynamodb", region_name=region).Table(table_name)

    try:
        create_kwargs = {
            "UserPoolId": user_pool_id,
            "Username": email,
            "UserAttributes": [
                {"Name": "email", "Value": email},
                {"Name": "email_verified", "Value": "true"},
            ],
        }
        if temporary_password:
            create_kwargs["TemporaryPassword"] = temporary_password
        resp = cognito.admin_create_user(**create_kwargs)
        attrs = {a["Name"]: a["Value"] for a in resp["User"]["Attributes"]}
        sub = attrs["sub"]
    except cognito.exceptions.UsernameExistsException:
        existing = cognito.admin_get_user(UserPoolId=user_pool_id, Username=email)
        attrs = {a["Name"]: a["Value"] for a in existing["UserAttributes"]}
        sub = attrs["sub"]

    cognito.admin_add_user_to_group(
        UserPoolId=user_pool_id,
        Username=email,
        GroupName=role,
    )

    ddb.put_item(
        Item={
            "PK": wedding_pk(wedding_id),
            "SK": f"STAFF#{sub}",
            "role": role,
            "active": True,
            "email": email,
        }
    )
    return {"weddingId": wedding_id, "sub": sub, "role": role, "active": True}


def main() -> None:
    parser = argparse.ArgumentParser(description="Bootstrap Cognito staff user and DynamoDB membership")
    parser.add_argument("--region", default=os.getenv("AWS_REGION", "ap-south-1"))
    parser.add_argument("--user-pool-id", required=True)
    parser.add_argument("--table-name", required=True)
    parser.add_argument("--wedding-id", default="demo")
    parser.add_argument("--email", required=True)
    parser.add_argument("--role", choices=["Host", "Usher"], required=True)
    parser.add_argument(
        "--prompt-temp-password",
        action="store_true",
        help="Securely prompt for an initial temporary password (never pass passwords via CLI args)",
    )
    args = parser.parse_args()

    temp_pw = getpass.getpass("Temporary password (leave empty for Cognito email invite): ") if args.prompt_temp_password else None
    out = bootstrap_staff_user(
        region=args.region,
        user_pool_id=args.user_pool_id,
        table_name=args.table_name,
        wedding_id=args.wedding_id,
        email=args.email,
        role=args.role,
        temporary_password=temp_pw or None,
    )
    print(f"Provisioned staff membership: weddingId={out['weddingId']} sub={out['sub']} role={out['role']} active={out['active']}")


if __name__ == "__main__":
    main()
