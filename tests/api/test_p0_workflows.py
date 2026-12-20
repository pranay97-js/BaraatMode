"""Phase 04 P0 End-to-End API, OCC (409), Replay, Session Isolation & Notification Tests."""
from pathlib import Path

from fastapi.testclient import TestClient

from api.app import create_app
from api.config import Settings
from shared.repository import LocalDynamoRepository


def _cfg(tmp_path: Path) -> Settings:
    return Settings(
        app_env="test",
        aws_region="ap-south-1",
        ddb_mode="local-adapter",
        dynamodb_table_name="BaraatMode-test",
        dynamodb_endpoint_url=None,
        local_adapter_sqlite_path=str(tmp_path / "p0.sqlite"),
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


def test_invite_lifecycle_rsvp_revocation_and_rbac(tmp_path):
    client = TestClient(create_app(_cfg(tmp_path)))
    host_h = {"Authorization": "Bearer dev-host:demo"}
    usher_h = {"Authorization": "Bearer dev-usher:demo"}

    client.post("/host/weddings/demo/seed", headers=host_h)

    # Usher forbidden from host-only endpoints
    assert client.post("/host/weddings/demo/invites", headers=usher_h, json={"householdId": "H1"}).status_code == 403
    assert client.post("/host/weddings/demo/proposals", headers=usher_h).status_code == 403

    # Host creates invite; raw fragment returned once and redacted in stored messages
    inv = client.post("/host/weddings/demo/invites", headers=host_h, json={"householdId": "H1"})
    assert inv.status_code == 201
    share_url = inv.json()["shareUrl"]
    invite_id = inv.json()["inviteId"]
    token = share_url.split("#", 1)[1]
    guest_h = {"Authorization": f"Bearer {token}"}

    notifs = client.get("/host/weddings/demo/notifications", headers=host_h).json()["items"]
    assert all(token not in item["redactedPreview"] for item in notifs)

    me = client.get("/guest/me", headers=guest_h)
    assert me.status_code == 200
    assert me.headers["cache-control"] == "no-store"
    assert me.headers["referrer-policy"] == "no-referrer"
    me_body = me.json()
    assert me_body["householdId"] == "H1"

    # Stale RSVP revision rejected with 409; valid save increments revision
    bad_rsvp = client.put(
        "/guest/rsvp",
        headers=guest_h,
        json={
            "expectedRevision": 999,
            "confirmationStatus": "CONFIRMED",
            "groupSize": 4,
            "itinerary": me_body["itinerary"],
            "departureSubgroups": me_body["departureSubgroups"],
            "seatingClusters": me_body["seatingClusters"],
        },
    )
    assert bad_rsvp.status_code == 409

    good_rsvp = client.put(
        "/guest/rsvp",
        headers=guest_h,
        json={
            "expectedRevision": me_body["sharedInputRevision"],
            "confirmationStatus": "CONFIRMED",
            "groupSize": 4,
            "itinerary": None,
            "departureSubgroups": me_body["departureSubgroups"],
            "seatingClusters": me_body["seatingClusters"],
        },
    )
    assert good_rsvp.status_code == 200
    assert good_rsvp.json()["itinerary"] is None

    # Revoke takes effect on next request
    rev = client.delete(f"/host/weddings/demo/invites/{invite_id}", headers=host_h)
    assert rev.status_code == 200 and rev.json()["revoked"] is True
    assert client.get("/guest/me", headers=guest_h).status_code == 401


def test_page12_fog_recovery_and_409_walkin_collision(tmp_path):
    client = TestClient(create_app(_cfg(tmp_path)))
    host_h = {"Authorization": "Bearer dev-host:demo"}
    usher_h = {"Authorization": "Bearer dev-usher:demo"}

    client.post("/host/weddings/demo/seed", headers=host_h)
    token = client.post("/host/weddings/demo/invites", headers=host_h, json={"householdId": "H1"}).json()["shareUrl"].split("#", 1)[1]
    guest_h = {"Authorization": f"Bearer {token}"}

    # 1. Initial publish in Wave 1
    p1 = client.post("/host/weddings/demo/proposals", headers=host_h, json={"sessionId": "reception"})
    assert p1.status_code == 201
    p1_id = p1.json()["proposalId"]
    pub1 = client.post(f"/host/weddings/demo/proposals/{p1_id}/publish", headers=host_h, json={"sessionId": "reception"})
    assert pub1.status_code == 200
    # Idempotent duplicate publish
    assert client.post(f"/host/weddings/demo/proposals/{p1_id}/publish", headers=host_h, json={"sessionId": "reception"}).status_code == 200

    assert client.get("/guest/me", headers=guest_h).json()["assignment"]["wave"] == "W1"

    # 2. Replay 22:15 fog delay -> dedup on repeat; repair leaves C1 unresolved due to 10m conflict
    r1 = client.post("/host/weddings/demo/replay", headers=host_h, json={"fixtureEventId": "late-train-2215"})
    r2 = client.post("/host/weddings/demo/replay", headers=host_h, json={"fixtureEventId": "late-train-2215"})
    assert r1.json()["applied"] is True and r2.json()["deduplicated"] is True

    p_conflict = client.post("/host/weddings/demo/proposals", headers=host_h, json={"sessionId": "reception"})
    assert p_conflict.status_code == 201
    c1_conflict = next(a for a in p_conflict.json()["assignments"] if a["clusterId"] == "C1")
    assert c1_conflict["status"] == "UNRESOLVED" and "return deadline" in c1_conflict["reason"]
    # Partial publish requires acknowledgment
    assert client.post(
        f"/host/weddings/demo/proposals/{p_conflict.json()['proposalId']}/publish",
        headers=host_h,
        json={"sessionId": "reception", "acknowledgeUnresolved": False},
    ).status_code == 422

    # Active Wave 1 remains visible to guest until host publishes replacement
    assert client.get("/guest/me", headers=guest_h).json()["assignment"]["wave"] == "W1"

    # 3. Alternate 22:45 fixture -> C1 seated cleanly in W2
    client.post("/host/weddings/demo/replay", headers=host_h, json={"fixtureEventId": "late-train-2245"})
    p2 = client.post("/host/weddings/demo/proposals", headers=host_h, json={"sessionId": "reception"})
    assert p2.status_code == 201
    p2_id = p2.json()["proposalId"]
    c1_p2 = next(a for a in p2.json()["assignments"] if a["clusterId"] == "C1")
    assert c1_p2["status"] == "SEATED" and c1_p2["wave"] == "W2"

    # 4. Concurrent Usher walk-in before publish -> 409, p1 preserved, zero new alerts
    notifs_before = len(client.get("/host/weddings/demo/notifications", headers=host_h).json()["items"])
    walkin = client.post(
        "/staff/weddings/demo/checkins",
        headers=usher_h,
        json={"requestId": "req-walkin-001", "sessionId": "reception", "mode": "WALK_IN", "displayLabel": "Gate Walk-In", "groupSize": 4},
    )
    assert walkin.status_code == 200 and walkin.json()["idempotentReplay"] is False
    # Idempotent retry
    assert client.post(
        "/staff/weddings/demo/checkins",
        headers=usher_h,
        json={"requestId": "req-walkin-001", "sessionId": "reception", "mode": "WALK_IN", "displayLabel": "Gate Walk-In", "groupSize": 4},
    ).json()["idempotentReplay"] is True

    stale_pub = client.post(f"/host/weddings/demo/proposals/{p2_id}/publish", headers=host_h, json={"sessionId": "reception"})
    assert stale_pub.status_code == 409
    assert len(client.get("/host/weddings/demo/notifications", headers=host_h).json()["items"]) == notifs_before
    assert client.get("/guest/me", headers=guest_h).json()["activePlanId"] == p1_id

    # 5. Host regenerates & publishes cleanly after walk-in
    p3 = client.post("/host/weddings/demo/proposals", headers=host_h, json={"sessionId": "reception"})
    assert p3.status_code == 201
    pub3 = client.post(f"/host/weddings/demo/proposals/{p3.json()['proposalId']}/publish", headers=host_h, json={"sessionId": "reception"})
    assert pub3.status_code == 200
    assert client.get("/guest/me", headers=guest_h).json()["assignment"]["wave"] == "W2"


def test_session_isolation_notifications_and_chaos(tmp_path):
    client = TestClient(create_app(_cfg(tmp_path)))
    host_h = {"Authorization": "Bearer dev-host:demo"}
    usher_h = {"Authorization": "Bearer dev-usher:demo"}

    client.post("/host/weddings/demo/seed", headers=host_h)
    p_rec = client.post("/host/weddings/demo/proposals", headers=host_h, json={"sessionId": "reception"}).json()["proposalId"]
    client.post(f"/host/weddings/demo/proposals/{p_rec}/publish", headers=host_h, json={"sessionId": "reception"})

    # Mutate brunch_preview -> reception activePlanId & sessionInputRevision remain isolated
    client.patch("/host/weddings/demo/tables/T0", headers=host_h, json={"sessionId": "brunch_preview", "reserve": True})
    client.post("/staff/weddings/demo/checkins", headers=usher_h, json={"requestId": "brunch-ci-1", "sessionId": "brunch_preview", "mode": "HOUSEHOLD", "householdId": "H2"})

    rec_dash = client.get("/staff/weddings/demo/dashboard?sessionId=reception", headers=host_h).json()
    brunch_dash = client.get("/staff/weddings/demo/dashboard?sessionId=brunch_preview", headers=host_h).json()
    assert rec_dash["activePlanId"] == p_rec and rec_dash["sessionInputRevision"] == 0
    assert brunch_dash["activePlanId"] is None and brunch_dash["sessionInputRevision"] == 2

    # Notification preview (zero side effects), failure + retry under same ID, and chaos isolation
    count_before = len(client.get("/host/weddings/demo/notifications", headers=host_h).json()["items"])
    prev = client.post("/host/weddings/demo/notifications/preview", headers=host_h, json={"householdId": "H1", "category": "DINNER_WAVE_REASSIGNMENT"})
    assert prev.status_code == 200 and prev.json()["sideEffects"] is False
    assert len(client.get("/host/weddings/demo/notifications", headers=host_h).json()["items"]) == count_before

    fail = client.post(
        "/host/weddings/demo/notifications/smoke",
        headers=host_h,
        json={"eventId": "fail-1", "householdId": "H1", "category": "TRAVEL_DISRUPTION", "severity": "warning", "simulateFailure": True},
    )
    msg_id = fail.json()["messageId"]
    assert fail.json()["state"] == "FAILED"
    retried = client.post(f"/host/weddings/demo/notifications/{msg_id}/retry", headers=host_h)
    assert retried.status_code == 200 and retried.json()["messageId"] == msg_id and retried.json()["state"] == "SIMULATED" and retried.json()["attemptNumber"] == 2

    # Run isolated chaos scenario -> demo main activePlanId stays untouched
    chaos = client.post("/host/weddings/demo/chaos", headers=host_h, json={"scenarioId": "gate-checkin-collision"})
    assert chaos.status_code == 200 and chaos.json()["collision"]["statusCode"] == 409
    assert client.get("/staff/weddings/demo/dashboard?sessionId=reception", headers=host_h).json()["activePlanId"] == p_rec



def test_authoritative_conflict_enforcement_privacy_and_invalidation(tmp_path):
    client = TestClient(create_app(_cfg(tmp_path)))
    host_h = {"Authorization": "Bearer dev-host:demo"}
    usher_h = {"Authorization": "Bearer dev-usher:demo"}

    client.post("/host/weddings/demo/seed", headers=host_h)
    invite = client.post("/host/weddings/demo/invites", headers=host_h, json={"householdId": "H2"}).json()
    guest_h = {"Authorization": f"Bearer {invite['shareUrl'].split('#', 1)[1]}"}

    # 1. Host sees authoritative conflicts; Usher & Guest never do
    host_dash = client.get("/staff/weddings/demo/dashboard?sessionId=reception", headers=host_h).json()
    assert len(host_dash["conflicts"]) == 2
    usher_dash = client.get("/staff/weddings/demo/dashboard?sessionId=reception", headers=usher_h).json()
    assert usher_dash["conflicts"] is None
    guest_me = client.get("/guest/me", headers=guest_h).json()
    assert "conflicts" not in guest_me

    # 2. Seeded conflicts enforced across proposal generation & publish
    p1 = client.post("/host/weddings/demo/proposals", headers=host_h, json={"sessionId": "reception"})
    assert p1.status_code == 201
    p1_id = p1.json()["proposalId"]
    assert client.post(f"/host/weddings/demo/proposals/{p1_id}/publish", headers=host_h, json={"sessionId": "reception"}).status_code == 200

    dash_after_pub = client.get("/staff/weddings/demo/dashboard?sessionId=reception", headers=host_h).json()
    tables_by_id = {t["id"]: t for t in dash_after_pub["tables"]}
    assign_by_cid = {a["clusterId"]: a for a in dash_after_pub["assignments"] if a["status"] == "SEATED"}
    assert (assign_by_cid["C2"]["wave"], assign_by_cid["C2"]["table"]) != (assign_by_cid["C3"]["wave"], assign_by_cid["C3"]["table"])
    if assign_by_cid["C4"]["wave"] == assign_by_cid["C5"]["wave"]:
        assert assign_by_cid["C5"]["table"] not in tables_by_id[assign_by_cid["C4"]["table"]]["adjacentIds"]

    # 3. Stage proposal, then edit conflicts -> Usher forbidden (403), Host bumps revision & invalidates staged proposal (409)
    p2 = client.post("/host/weddings/demo/proposals", headers=host_h, json={"sessionId": "reception"})
    assert p2.status_code == 201
    p2_id = p2.json()["proposalId"]

    new_rules = host_dash["conflicts"] + [{"left": "C6", "right": "C7", "rule": "not_adjacent_table"}]
    assert client.put("/host/weddings/demo/conflicts", headers=usher_h, json={"sessionId": "reception", "conflicts": new_rules}).status_code == 403
    upd = client.put("/host/weddings/demo/conflicts", headers=host_h, json={"sessionId": "reception", "conflicts": new_rules})
    assert upd.status_code == 200 and len(upd.json()["conflicts"]) == 3

    assert client.post(f"/host/weddings/demo/proposals/{p2_id}/publish", headers=host_h, json={"sessionId": "reception"}).status_code == 409

    p3 = client.post("/host/weddings/demo/proposals", headers=host_h, json={"sessionId": "reception"})
    assert p3.status_code == 201
    p3_id = p3.json()["proposalId"]
    assert client.post(f"/host/weddings/demo/proposals/{p3_id}/publish", headers=host_h, json={"sessionId": "reception"}).status_code == 200
    final_assign = {a["clusterId"]: a for a in client.get("/staff/weddings/demo/dashboard?sessionId=reception", headers=host_h).json()["assignments"]}
    if final_assign["C6"]["wave"] == final_assign["C7"]["wave"]:
        assert final_assign["C7"]["table"] not in tables_by_id[final_assign["C6"]["table"]]["adjacentIds"]


def test_solver_client_invokes_full_handler_without_silent_fallback(tmp_path, monkeypatch):
    import sys
    import pytest
    from api.solver_client import SolverClient
    from fixtures.wedding import wedding

    snap, _ = wedding(benchmark=False)
    client = SolverClient(_cfg(tmp_path))

    called = {"count": 0}
    import solver.handler as sh
    orig = sh.handler

    def spy_handler(event, context=None):
        called["count"] += 1
        return orig(event, context)

    monkeypatch.setattr(sh, "handler", spy_handler)
    res = client.solve_proposal(snap)
    assert called["count"] == 1
    assert res["status"] == "OPTIMAL"

    monkeypatch.setitem(sys.modules, "solver.handler", None)
    with pytest.raises(ImportError):
        client.solve_proposal(snap)
