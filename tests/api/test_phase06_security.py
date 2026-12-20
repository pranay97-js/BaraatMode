"""Phase 06 Security Hardening & Negative Regression Suite."""
from datetime import UTC, datetime, timedelta
from pathlib import Path
import pytest
import yaml
from fastapi.testclient import TestClient

from api.app import create_app
from api.config import Settings
from shared.repository import LocalDynamoRepository, invite_pk, wedding_pk
from tests.api.test_foundation import _test_settings


def test_guest_token_entropy_expiry_revocation_reissue_and_headers(tmp_path):
    cfg = _test_settings(tmp_path)
    app = create_app(cfg)
    client = TestClient(app)
    host_h = {"Authorization": "Bearer dev-host:demo"}

    client.post("/host/weddings/demo/seed", headers=host_h)
    inv1 = client.post("/host/weddings/demo/invites", headers=host_h, json={"householdId": "H1"}).json()
    token1 = inv1["shareUrl"].split("#", 1)[1]
    assert len(token1) >= 32  # >= 192 bits entropy

    # Security headers enforced on guest endpoints
    g_res = client.get("/guest/me", headers={"Authorization": f"Bearer {token1}"})
    assert g_res.status_code == 200
    assert g_res.headers.get("cache-control") == "no-store"
    assert g_res.headers.get("referrer-policy") == "no-referrer"
    assert g_res.headers.get("x-content-type-options") == "nosniff"
    assert g_res.headers.get("x-frame-options") == "DENY"
    assert "H2" not in g_res.text and "conflicts" not in g_res.json()

    # Revoke takes effect on the very next request
    assert client.delete(f"/host/weddings/demo/invites/{inv1['inviteId']}", headers=host_h).status_code == 200
    assert client.get("/guest/me", headers={"Authorization": f"Bearer {token1}"}).status_code in (401, 403)
    assert client.get("/guest/notifications", headers={"Authorization": f"Bearer {token1}"}).status_code in (401, 403)

    # Reissue creates a new working token while old stays dead
    inv2 = client.post("/host/weddings/demo/invites", headers=host_h, json={"householdId": "H1"}).json()
    token2 = inv2["shareUrl"].split("#", 1)[1]
    assert token2 != token1
    assert client.get("/guest/me", headers={"Authorization": f"Bearer {token2}"}).status_code == 200
    assert client.get("/guest/me", headers={"Authorization": f"Bearer {token1}"}).status_code in (401, 403)

    # Expired link rejected
    import hashlib
    repo = LocalDynamoRepository(cfg.local_adapter_sqlite_path)
    digest2 = hashlib.sha256(token2.encode("utf-8")).hexdigest()
    inv_row = repo.get(invite_pk(digest2), "META")
    assert inv_row is not None
    wed_row = repo.get(wedding_pk("demo"), f"INVITE#{inv2['inviteId']}")
    assert wed_row is not None
    repo.batch_put([
        {**inv_row, "expiry": (datetime.now(UTC) - timedelta(minutes=5)).isoformat()},
        {**wed_row, "expiry": (datetime.now(UTC) - timedelta(minutes=5)).isoformat()},
    ])
    assert client.get("/guest/me", headers={"Authorization": f"Bearer {token2}"}).status_code in (401, 403)


def test_rbac_tampered_rsvp_unauthorized_replay_and_oversized_payload(tmp_path):
    cfg = _test_settings(tmp_path)
    client = TestClient(create_app(cfg))
    host_h = {"Authorization": "Bearer dev-host:demo"}
    usher_h = {"Authorization": "Bearer dev-usher:demo"}

    client.post("/host/weddings/demo/seed", headers=host_h)
    inv = client.post("/host/weddings/demo/invites", headers=host_h, json={"householdId": "H1"}).json()
    guest_h = {"Authorization": f"Bearer {inv['shareUrl'].split('#', 1)[1]}"}

    # Usher RBAC negative matrix
    assert client.post("/host/weddings/demo/invites", headers=usher_h, json={"householdId": "H1"}).status_code == 403
    assert client.post("/host/weddings/demo/proposals", headers=usher_h, json={"sessionId": "reception"}).status_code == 403
    assert client.post("/host/weddings/demo/replay", headers=usher_h, json={"fixtureEventId": "late-train-2215"}).status_code == 403
    assert client.put("/host/weddings/demo/conflicts", headers=usher_h, json={"sessionId": "reception", "conflicts": []}).status_code == 403
    u_dash = client.get("/staff/weddings/demo/dashboard?sessionId=reception", headers=usher_h).json()
    assert u_dash["conflicts"] is None and u_dash["exceptions"] == []

    # Guest cannot access host routes
    assert client.get("/staff/weddings/demo/dashboard?sessionId=reception", headers=guest_h).status_code in (401, 403)
    assert client.post("/host/weddings/demo/replay", headers=guest_h, json={"fixtureEventId": "late-train-2215"}).status_code in (401, 403)

    # Tampered / invalid RSVP payloads rejected cleanly (422)
    me = client.get("/guest/me", headers=guest_h).json()
    bad_extra = client.put(
        "/guest/rsvp",
        headers=guest_h,
        json={
            "expectedRevision": me["sharedInputRevision"],
            "confirmationStatus": "CONFIRMED",
            "groupSize": 4,
            "itinerary": me["itinerary"],
            "departureSubgroups": me["departureSubgroups"],
            "seatingClusters": me["seatingClusters"],
            "consentPrefs": me["consentPrefs"],
            "tamperedAdminFlag": True,
        },
    )
    assert bad_extra.status_code == 422

    bad_status = client.put(
        "/guest/rsvp",
        headers=guest_h,
        json={
            "expectedRevision": me["sharedInputRevision"],
            "confirmationStatus": "INVALID_STATE",
            "groupSize": 4,
            "itinerary": me["itinerary"],
            "departureSubgroups": me["departureSubgroups"],
            "seatingClusters": me["seatingClusters"],
            "consentPrefs": me["consentPrefs"],
        },
    )
    assert bad_status.status_code == 422

    # Oversized payload (> 64 KB) rejected with HTTP 413
    oversized = client.post(
        "/host/weddings/demo/replay",
        headers=host_h,
        content=("{" + '"pad":"' + ("x" * 70_000) + '"}').encode("utf-8"),
    )
    assert oversized.status_code == 413


def test_prod_fail_closed_and_sam_least_privilege_iam(tmp_path):
    # Production/staging mode refuses local-dev auth, external messaging, or non-simulator providers
    with pytest.raises(RuntimeError):
        _test_settings(tmp_path, app_env="production", auth_mode="local-dev").validate_runtime_safety()

    with pytest.raises(RuntimeError):
        _test_settings(tmp_path, app_env="staging", auth_mode="cognito", cognito_user_pool_id="", cognito_client_id="").validate_runtime_safety()

    with pytest.raises(RuntimeError):
        _test_settings(tmp_path, enable_external_messaging=True).validate_runtime_safety()

    with pytest.raises(RuntimeError):
        _test_settings(tmp_path, notification_provider="sns").validate_runtime_safety()

    # SAM template IAM least-privilege check
    class _SamLoader(yaml.SafeLoader):
        pass

    for tag in ("!Ref", "!Sub", "!GetAtt", "!If", "!Equals", "!Not", "!Select", "!Split"):
        _SamLoader.add_constructor(tag, lambda loader, node: None)

    sam = yaml.load(Path("infra/template.yaml").read_text(encoding="utf-8"), Loader=_SamLoader)
    assert sam["Resources"]["StaffUserPool"]["Properties"]["AdminCreateUserConfig"]["AllowAdminCreateUserOnly"] is True
    solver_policies = sam["Resources"]["SolverFunction"]["Properties"]["Policies"]
    assert solver_policies == ["AWSLambdaBasicExecutionRole"]
    api_policies = sam["Resources"]["ApiFunction"]["Properties"]["Policies"]
    policy_names = {k for p in api_policies if isinstance(p, dict) for k in p.keys()}
    assert policy_names == {"DynamoDBCrudPolicy", "LambdaInvokePolicy"}
    assert "sns:Publish" not in Path("infra/template.yaml").read_text(encoding="utf-8")


def test_cognito_claims_validation_enforces_token_use_subject_exp_and_server_membership(tmp_path):
    from types import SimpleNamespace
    from fastapi import HTTPException
    from api.auth import require_staff

    cfg = _test_settings(
        tmp_path,
        app_env="staging",
        auth_mode="cognito",
        cognito_user_pool_id="ap-south-1_pool",
        cognito_client_id="client123",
    )
    repo = LocalDynamoRepository(cfg.local_adapter_sqlite_path)
    repo.batch_put([{"PK": wedding_pk("demo"), "SK": "STAFF#user-1", "role": "Host", "active": True}])

    future_exp = (datetime.now(UTC) + timedelta(hours=1)).timestamp()

    def _req(claim_overrides=None):
        base = {
            "token_use": "access",
            "sub": "user-1",
            "iss": "https://cognito-idp.ap-south-1.amazonaws.com/ap-south-1_pool",
            "client_id": "client123",
            "exp": future_exp,
            "cognito:groups": ["Host"],
        }
        if claim_overrides:
            for k, v in claim_overrides.items():
                if v is None:
                    base.pop(k, None)
                else:
                    base[k] = v
        return SimpleNamespace(scope={"aws.event": {"requestContext": {"authorizer": {"jwt": {"claims": base}}}}})

    actor = require_staff("demo", _req(), authorization="Bearer dummy", settings=cfg)
    assert actor.role == "Host" and actor.actor_id == "user-1" and actor.wedding_ids == ("demo",)

    negative_cases = [
        ({"token_use": "id"}, 401),
        ({"token_use": None}, 401),
        ({"sub": ""}, 401),
        ({"sub": None}, 401),
        ({"iss": "https://evil.example.com"}, 401),
        ({"client_id": "wrong-client"}, 401),
        ({"client_id": None, "aud": "client123"}, 401),  # missing client_id rejected even if aud matches
        ({"exp": None}, 401),
        ({"exp": "not-a-number"}, 401),
        ({"exp": float("nan")}, 401),
        ({"exp": (datetime.now(UTC) - timedelta(seconds=10)).timestamp()}, 401),
        ({"cognito:groups": []}, 403),
        ({"cognito:groups": ["Usher"]}, 403),  # mismatch with server-side Host membership
    ]
    for overrides, expected_status in negative_cases:
        with pytest.raises(HTTPException) as exc:
            require_staff("demo", _req(overrides), authorization="Bearer dummy", settings=cfg)
        assert exc.value.status_code == expected_status, f"Failed for {overrides}: got {exc.value.status_code}"

    # Absent, malformed, or inactive membership records rejected (403)
    for bad_sk, bad_active in [("STAFF#no-active", None), ("STAFF#str-active", "true"), ("STAFF#int-active", 1), ("STAFF#inactive", False)]:
        row = {"PK": wedding_pk("demo"), "SK": bad_sk, "role": "Host"}
        if bad_active is not None:
            row["active"] = bad_active
        repo.batch_put([row])
        sub_id = bad_sk.removeprefix("STAFF#")
        with pytest.raises(HTTPException) as bad_mem:
            require_staff("demo", _req({"sub": sub_id}), authorization="Bearer dummy", settings=cfg)
        assert bad_mem.value.status_code == 403, f"Expected 403 for {bad_sk}={bad_active}"

    # No server-side membership for other-wed -> 403
    with pytest.raises(HTTPException) as bad_wed:
        require_staff("other-wed", _req(), authorization="Bearer dummy", settings=cfg)
    assert bad_wed.value.status_code == 403


def test_oversized_413_headers_request_id_and_streaming_limit(tmp_path):
    """Verify 413 returns security headers + requestId for both declared Content-Length and chunked stream, and allows <= 65536."""
    import asyncio
    cfg = _test_settings(tmp_path)
    app = create_app(cfg)
    client = TestClient(app)
    host_h = {"Authorization": "Bearer dev-host:demo"}
    client.post("/host/weddings/demo/seed", headers=host_h)
    inv = client.post("/host/weddings/demo/invites", headers=host_h, json={"householdId": "H1"}).json()
    guest_h = {"Authorization": f"Bearer {inv['shareUrl'].split('#', 1)[1]}"}

    # 1. Exactly 65,536 bytes is NOT rejected as 413
    exact_body = b'{"pad":"' + (b"x" * (65_536 - 10)) + b'"}'
    assert len(exact_body) == 65_536
    r_ok = client.put("/guest/rsvp", headers={**guest_h, "Content-Type": "application/json"}, content=exact_body)
    assert r_ok.status_code == 422  # schema error, not 413

    # 2. 65,537 bytes with Content-Length -> 413 with security headers & requestId
    over_body = b'{"pad":"' + (b"x" * (65_537 - 10)) + b'"}'
    assert len(over_body) == 65_537
    r_413 = client.put("/guest/rsvp", headers={**guest_h, "Content-Type": "application/json"}, content=over_body)
    assert r_413.status_code == 413
    assert "requestId" in r_413.json()
    assert r_413.headers.get("cache-control") == "no-store"
    assert r_413.headers.get("referrer-policy") == "no-referrer"
    assert r_413.headers.get("x-content-type-options") == "nosniff"
    assert r_413.headers.get("x-frame-options") == "DENY"

    # 3. Streaming request WITHOUT Content-Length exceeding 65,536 bytes -> 413 with headers & requestId
    async def _run_chunked_stream():
        scope = {
            "type": "http",
            "asgi": {"version": "3.0"},
            "http_version": "1.1",
            "method": "PUT",
            "path": "/guest/rsvp",
            "raw_path": b"/guest/rsvp",
            "query_string": b"",
            "headers": [(b"content-type", b"application/json")],
        }
        chunks = [b"x" * 32_768, b"y" * 32_769]  # 65,537 bytes total, no content-length header

        async def _receive():
            if chunks:
                return {"type": "http.request", "body": chunks.pop(0), "more_body": bool(chunks)}
            return {"type": "http.request", "body": b"", "more_body": False}

        sent = []
        async def _send(msg):
            sent.append(msg)

        await app(scope, _receive, _send)
        return sent

    sent_msgs = asyncio.run(_run_chunked_stream())
    start_msg = next(m for m in sent_msgs if m["type"] == "http.response.start")
    body_msg = next(m for m in sent_msgs if m["type"] == "http.response.body")
    hdrs = {k.decode("latin1").lower(): v.decode("latin1") for k, v in start_msg["headers"]}
    assert start_msg["status"] == 413
    assert hdrs.get("cache-control") == "no-store"
    assert hdrs.get("referrer-policy") == "no-referrer"
    assert hdrs.get("x-content-type-options") == "nosniff"
    assert hdrs.get("x-frame-options") == "DENY"
    assert b"requestId" in body_msg["body"]
