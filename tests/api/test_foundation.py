"""Phase 03 Foundation verification suite (API, seed, RBAC, simulator, CP-SAT vertical slice, OpenAPI & SAM)."""
from pathlib import Path

import pytest
import yaml
from fastapi.testclient import TestClient
from openapi_spec_validator import validate as validate_openapi

from api.app import create_app
from api.config import Settings
from api.notifications import ExternalMessagingDisabledError, SnsSmsProvider, WhatsAppProvider
from api.seed import seed_demo_wedding
from shared.repository import LocalDynamoRepository


def _test_settings(tmp_path: Path, **overrides) -> Settings:
    base = dict(
        app_env="test",
        aws_region="ap-south-1",
        ddb_mode="local-adapter",
        dynamodb_table_name="BaraatMode-test",
        dynamodb_endpoint_url=None,
        local_adapter_sqlite_path=str(tmp_path / "test.sqlite"),
        auth_mode="local-dev",
        cognito_user_pool_id="",
        cognito_client_id="",
        solver_mode="in-process",
        solver_url="http://localhost:8002",
        solver_lambda_name="",
        solver_time_limit_seconds=2.0,
        solver_random_seed=42,
        solver_num_workers=1,
        notification_provider="simulator",
        enable_external_messaging=False,
        notification_default_cooldown_minutes=90,
        cors_allow_origins=("http://localhost:5173",),
        fixture_clock_iso="2026-12-19T17:00:00+05:30",
    )
    base.update(overrides)
    return Settings(**base)


def test_fail_closed_unsafe_flags(tmp_path):
    with pytest.raises(RuntimeError, match="local-dev"):
        _test_settings(tmp_path, app_env="production", auth_mode="local-dev").validate_runtime_safety()
    with pytest.raises(RuntimeError, match="ENABLE_EXTERNAL_MESSAGING"):
        _test_settings(tmp_path, enable_external_messaging=True).validate_runtime_safety()
    with pytest.raises(RuntimeError, match="NOTIFICATION_PROVIDER"):
        _test_settings(tmp_path, notification_provider="sns").validate_runtime_safety()


def test_external_providers_refuse_execution(tmp_path):
    cfg = _test_settings(tmp_path)
    for cls in (SnsSmsProvider, WhatsAppProvider):
        with pytest.raises(ExternalMessagingDisabledError):
            cls(cfg).send(None)  # type: ignore[arg-type]


def test_seed_idempotency_session_isolation_and_restart_persistence(tmp_path):
    db_path = tmp_path / "persist.sqlite"
    repo1 = LocalDynamoRepository(db_path)

    first = seed_demo_wedding(repo1, "demo")
    second = seed_demo_wedding(repo1, "demo")
    assert first["seeded"] is True
    assert second["seeded"] is False
    assert second["alreadyPresent"] is True
    assert first["itemCount"] == second["itemCount"]

    with pytest.raises(ValueError, match="demo"):
        seed_demo_wedding(repo1, "prod-wedding")

    # Simulate process restart with fresh repository instance
    repo2 = LocalDynamoRepository(db_path)
    assert repo2.get("WEDDING#demo", "SESSION#reception#META")["floorplanId"] == "main"
    assert repo2.get("WEDDING#demo", "SESSION#brunch_preview#META")["floorplanId"] == "main"
    assert len(repo2.query("WEDDING#demo", "HH#")) == 12


def test_vertical_slice_api_solver_rbac_and_simulator(tmp_path):
    cfg = _test_settings(tmp_path)
    client = TestClient(create_app(cfg))

    assert client.get("/health").json()["notificationProvider"] == "simulator"

    # Usher cannot seed or run host smoke-solve
    usher_headers = {"Authorization": "Bearer dev-usher:demo"}
    host_headers = {"Authorization": "Bearer dev-host:demo"}

    assert client.post("/host/weddings/demo/seed", headers=usher_headers).status_code == 403
    seed_res = client.post("/host/weddings/demo/seed", headers=host_headers)
    assert seed_res.status_code == 200 and seed_res.json()["seeded"] is True

    # Role-filtered dashboard across both sessions
    host_dash = client.get("/staff/weddings/demo/dashboard?sessionId=reception", headers=host_headers)
    usher_dash = client.get("/staff/weddings/demo/dashboard?sessionId=brunch_preview", headers=usher_headers)
    assert host_dash.status_code == 200 and len(host_dash.json()["conflicts"]) == 2
    assert usher_dash.status_code == 200 and usher_dash.json()["conflicts"] is None

    # Real OR-Tools CP-SAT smoke solve + validator check
    solve_ok = client.post("/host/weddings/demo/smoke-solve", headers=host_headers, json={"waveId": "W1"})
    assert solve_ok.status_code == 200
    body_ok = solve_ok.json()
    assert body_ok["status"] == "OPTIMAL"
    assert len(body_ok["assignments"]) == 12
    assert body_ok["validatorErrors"] == []

    # Reducing table T0 capacity by 1 makes single-wave 48-guest placement INFEASIBLE
    solve_infeasible = client.post(
        "/host/weddings/demo/smoke-solve",
        headers=host_headers,
        json={"waveId": "W1", "tableCapacityOverrides": {"T0": 7}},
    )
    assert solve_infeasible.status_code == 200
    assert solve_infeasible.json()["status"] == "INFEASIBLE"

    # SimulatorProvider smoke + duplicate suppression + fragment redaction
    n1 = client.post("/host/weddings/demo/notifications/smoke", headers=host_headers, json={"eventId": "ev-1"})
    n2 = client.post("/host/weddings/demo/notifications/smoke", headers=host_headers, json={"eventId": "ev-1"})
    assert n1.status_code == 200 and n1.json()["state"] == "SIMULATED" and n1.json()["deduplicated"] is False
    assert n2.status_code == 200 and n2.json()["state"] == "SUPPRESSED" and n2.json()["deduplicated"] is True


def test_reset_clears_stale_notifications_preserves_other_weddings_and_heals_interrupted_seed(tmp_path):
    cfg = _test_settings(tmp_path)
    repo = LocalDynamoRepository(tmp_path / "test.sqlite")
    client = TestClient(create_app(cfg))
    host_headers = {"Authorization": "Bearer dev-host:demo"}

    # Seed demo + write an unrelated wedding that must survive demo reset
    assert client.post("/host/weddings/demo/seed", headers=host_headers).json()["itemCount"] == 46
    from shared.repository import Write

    repo.transact([Write({"PK": "WEDDING#other-wed", "SK": "META", "title": "Unrelated Wedding"}, create_only=True)])

    # Create simulated notification + ledger + cooldown rows (46 -> 49)
    n1 = client.post("/host/weddings/demo/notifications/smoke", headers=host_headers, json={"eventId": "ev-1"})
    assert n1.status_code == 200 and n1.json()["state"] == "SIMULATED"
    assert len(repo.query("WEDDING#demo")) == 49

    # Reset demo -> back to 46, unrelated wedding untouched, ev-1 can send fresh SIMULATED alert
    reset_res = client.post("/host/weddings/demo/seed", headers=host_headers, json={"reset": True})
    assert reset_res.status_code == 200 and reset_res.json()["itemCount"] == 46
    assert repo.get("WEDDING#other-wed", "META")["title"] == "Unrelated Wedding"

    n_after = client.post("/host/weddings/demo/notifications/smoke", headers=host_headers, json={"eventId": "ev-1"})
    assert n_after.status_code == 200 and n_after.json()["state"] == "SIMULATED" and n_after.json()["deduplicated"] is False

    # Interrupted seed (incomplete META without seedComplete=True) must self-heal on reset=False
    repo.transact([Write({"PK": "WEDDING#demo-broken", "SK": "META", "seedComplete": False})])
    healed = seed_demo_wedding(repo, "demo-broken", reset=False)
    assert healed["seeded"] is True and healed["itemCount"] == 46


def test_sam_packaging_bundle_and_compose_alignment(tmp_path):
    import shutil
    import subprocess
    import sys

    reqs = Path("requirements.txt").read_text(encoding="utf-8")
    for pkg in ("fastapi", "mangum", "pydantic", "boto3", "httpx"):
        assert pkg in reqs
    assert "pytest" not in reqs and "uvicorn" not in reqs

    samignore = Path(".samignore").read_text(encoding="utf-8")
    for excluded in (".venv/", ".data/", ".env", "web/", "tests/", "solver/", "Antigravity-Handoff/"):
        assert excluded in samignore

    bundle = tmp_path / "sam_bundle"
    bundle.mkdir()
    shutil.copy2("requirements.txt", bundle / "requirements.txt")
    for pkg_dir in ("api", "shared", "fixtures"):
        shutil.copytree(pkg_dir, bundle / pkg_dir, ignore=shutil.ignore_patterns("__pycache__", "*.pyc"))

    probe = subprocess.run(
        [sys.executable, "-c", "import api.app, shared.repository, fixtures.wedding; print('OK')"],
        cwd=bundle,
        capture_output=True,
        text=True,
        check=True,
    )
    assert probe.stdout.strip() == "OK"

    compose = yaml.safe_load(Path("docker-compose.yml").read_text(encoding="utf-8"))
    assert "dynamodb-local" in compose["services"]
    assert "8001:8000" in compose["services"]["dynamodb-local"]["ports"]


def _load_cfn_yaml(path: Path) -> dict:
    class _CfnLoader(yaml.SafeLoader):
        pass

    for tag in ("!Ref", "!Sub", "!GetAtt", "!Join", "!If", "!Equals", "!Not", "!Select", "!Split"):
        _CfnLoader.add_multi_constructor(tag, lambda loader, suffix, node: {tag: loader.construct_scalar(node) if isinstance(node, yaml.ScalarNode) else loader.construct_sequence(node)})
    return yaml.load(path.read_text(encoding="utf-8"), Loader=_CfnLoader)


def test_openapi_and_sam_template_valid():
    spec = yaml.safe_load(Path("docs/openapi.yaml").read_text(encoding="utf-8"))
    validate_openapi(spec)
    assert len(spec["paths"]) == 16

    sam = _load_cfn_yaml(Path("infra/template.yaml"))
    env = sam["Resources"]["ApiFunction"]["Properties"]["Environment"]["Variables"]
    assert env["NOTIFICATION_PROVIDER"] == "simulator"
    assert env["ENABLE_EXTERNAL_MESSAGING"] == "false"
    solver_policies = sam["Resources"]["SolverFunction"]["Properties"]["Policies"]
    assert solver_policies == ["AWSLambdaBasicExecutionRole"]


def test_api_openapi_and_sam_route_parity(tmp_path):
    """SYNC-17: Every FastAPI /host, /staff, /guest route must exist with matching method in OpenAPI and SAM."""
    import re
    from fastapi.routing import APIRoute

    def _norm(path: str) -> str:
        return re.sub(r"\{[^}]+\}", "{param}", path)

    app = create_app(_test_settings(tmp_path))
    api_routes = {
        (method, _norm(route.path))
        for route in app.routes
        if isinstance(route, APIRoute) and route.path.startswith(("/host/", "/staff/", "/guest/"))
        for method in route.methods - {"HEAD", "OPTIONS"}
    }

    openapi = yaml.safe_load(Path("docs/openapi.yaml").read_text(encoding="utf-8"))
    openapi_routes = {
        (method.upper(), _norm(path))
        for path, ops in openapi["paths"].items()
        for method in ops.keys()
        if method.lower() in {"get", "post", "put", "patch", "delete"}
    }

    class _SamLoader(yaml.SafeLoader):
        pass

    for tag in ("!Ref", "!Sub", "!GetAtt", "!If", "!Equals", "!Not", "!Select", "!Split"):
        _SamLoader.add_constructor(tag, lambda loader, node: None)

    sam = yaml.load(Path("infra/template.yaml").read_text(encoding="utf-8"), Loader=_SamLoader)
    events = sam["Resources"]["ApiFunction"]["Properties"]["Events"]
    sam_routes = {
        (ev["Properties"]["Method"].upper(), _norm(ev["Properties"]["Path"]))
        for ev in events.values()
        if ev.get("Type") == "HttpApi" and ev["Properties"]["Path"].startswith(("/host/", "/staff/", "/guest/"))
    }

    demo_only_routes = {
        ("POST", "/host/weddings/{param}/seed"),
        ("POST", "/host/weddings/{param}/chaos"),
        ("POST", "/host/weddings/{param}/smoke-solve"),
        ("POST", "/host/weddings/{param}/notifications/smoke"),
    }
    prod_api_routes = api_routes - demo_only_routes

    p1_deferred_routes = {("POST", "/guest/parse-itinerary")}

    assert prod_api_routes == (openapi_routes - p1_deferred_routes), f"OpenAPI drift: {prod_api_routes ^ (openapi_routes - p1_deferred_routes)}"
    assert prod_api_routes == (sam_routes - p1_deferred_routes), f"SAM drift: {prod_api_routes ^ (sam_routes - p1_deferred_routes)}"
