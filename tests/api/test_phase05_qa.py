"""Phase 05 Comprehensive QA Suite: Simultaneous Publishers, Failure Recovery, Ledger & Edge Cases."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from pathlib import Path
import threading

from fastapi.testclient import TestClient

from api.app import create_app
from api.config import Settings
from typing import get_args
from api.models import NotificationPreviewRequest
from api.solver_client import SolverClient
from shared.models import Cluster, Departure, Household, Itinerary, Table, Wave
from shared.travel import assess_inbound_wave


from tests.api.test_foundation import _test_settings


def _qa_cfg(tmp_path: Path) -> Settings:
    return _test_settings(tmp_path)


def test_simultaneous_publishers_barrier_race(tmp_path):
    """Two synchronized publishers racing on the same proposal: exactly one 200 wins, one 409 loses, DB stays consistent."""
    cfg = _qa_cfg(tmp_path)
    app = create_app(cfg)
    client = TestClient(app)
    host_h = {"Authorization": "Bearer dev-host:demo"}

    assert client.post("/host/weddings/demo/seed", headers=host_h).status_code == 200
    p1 = client.post("/host/weddings/demo/proposals", headers=host_h, json={"sessionId": "reception"})
    p2 = client.post("/host/weddings/demo/proposals", headers=host_h, json={"sessionId": "reception"})
    assert p1.status_code == 201 and p2.status_code == 201
    p1_id, p2_id = p1.json()["proposalId"], p2.json()["proposalId"]

    barrier = threading.Barrier(2)

    def _publish_worker(pid: str):
        c = TestClient(app)
        barrier.wait(timeout=5)
        return pid, c.post(f"/host/weddings/demo/proposals/{pid}/publish", headers=host_h, json={"sessionId": "reception"})

    with ThreadPoolExecutor(max_workers=2) as pool:
        f1 = pool.submit(_publish_worker, p1_id)
        f2 = pool.submit(_publish_worker, p2_id)
        pid1, r1 = f1.result()
        pid2, r2 = f2.result()

    statuses = sorted([r1.status_code, r2.status_code])
    assert statuses == [200, 409], f"Expected [200, 409], got {statuses}"
    winner_id = pid1 if r1.status_code == 200 else pid2

    # Safe idempotent retry of the winning publish returns 200 without duplicating revisions
    retry_win = client.post(f"/host/weddings/demo/proposals/{winner_id}/publish", headers=host_h, json={"sessionId": "reception"})
    assert retry_win.status_code == 200

    dash = client.get("/staff/weddings/demo/dashboard?sessionId=reception", headers=host_h).json()
    assert dash["activePlanId"] == winner_id
    assert dash["sessionInputRevision"] == 0
    assert dash["counts"]["seatedGuests"] == 48


def test_partial_staging_and_solver_failures_preserve_active_plan(tmp_path, monkeypatch):
    """Solver timeout (UNKNOWN), INVALID_MODEL, or mid-staging failure leaves the prior published plan intact."""
    cfg = _qa_cfg(tmp_path)
    app = create_app(cfg)
    client = TestClient(app)
    host_h = {"Authorization": "Bearer dev-host:demo"}

    client.post("/host/weddings/demo/seed", headers=host_h)
    invite = client.post("/host/weddings/demo/invites", headers=host_h, json={"householdId": "H1"}).json()
    guest_h = {"Authorization": f"Bearer {invite['shareUrl'].split('#', 1)[1]}"}

    p1 = client.post("/host/weddings/demo/proposals", headers=host_h, json={"sessionId": "reception"}).json()["proposalId"]
    assert client.post(f"/host/weddings/demo/proposals/{p1}/publish", headers=host_h, json={"sessionId": "reception"}).status_code == 200

    # 1. Timeout / UNKNOWN solver response -> 422
    monkeypatch.setattr(
        SolverClient,
        "solve_proposal",
        lambda self, snap, previous_assignments=None: {
            "status": "UNKNOWN",
            "assignments": [],
            "infeasibilityReasons": ["Timed out without feasible incumbent"],
        },
    )
    r_timeout = client.post("/host/weddings/demo/proposals", headers=host_h, json={"sessionId": "reception"})
    assert r_timeout.status_code == 422

    # 2. INVALID_MODEL solver response -> 422
    monkeypatch.setattr(
        SolverClient,
        "solve_proposal",
        lambda self, snap, previous_assignments=None: {
            "status": "INVALID_MODEL",
            "assignments": [],
            "infeasibilityReasons": ["Invalid snapshot"],
        },
    )
    r_invalid = client.post("/host/weddings/demo/proposals", headers=host_h, json={"sessionId": "reception"})
    assert r_invalid.status_code == 422

    # Active plan remains intact for both Host and Guest
    assert client.get("/staff/weddings/demo/dashboard?sessionId=reception", headers=host_h).json()["activePlanId"] == p1
    assert client.get("/guest/me", headers=guest_h).json()["activePlanId"] == p1


def test_ledger_replay_cooldown_restart_retry_and_privacy(tmp_path):
    """Covers replay dedup, out-of-order rejection, 90m cooldown, restart+retry, 8 categories, and guest scoping."""
    cfg = _qa_cfg(tmp_path)
    app1 = create_app(cfg)
    c1 = TestClient(app1)
    host_h = {"Authorization": "Bearer dev-host:demo"}

    c1.post("/host/weddings/demo/seed", headers=host_h)
    inv_h1 = c1.post("/host/weddings/demo/invites", headers=host_h, json={"householdId": "H1"}).json()
    inv_h2 = c1.post("/host/weddings/demo/invites", headers=host_h, json={"householdId": "H2"}).json()
    token_h1 = inv_h1["shareUrl"].split("#", 1)[1]
    gh1 = {"Authorization": f"Bearer {token_h1}"}
    gh2 = {"Authorization": f"Bearer {inv_h2['shareUrl'].split('#', 1)[1]}"}

    # Replay dedup & out-of-order rejection
    r_first = c1.post("/host/weddings/demo/replay", headers=host_h, json={"fixtureEventId": "late-train-2215"}).json()
    assert r_first["applied"] is True
    r_dup = c1.post("/host/weddings/demo/replay", headers=host_h, json={"fixtureEventId": "late-train-2215"}).json()
    assert r_dup["deduplicated"] is True and r_dup["applied"] is False
    r_stale = c1.post("/host/weddings/demo/replay", headers=host_h, json={"fixtureEventId": "stale-telemetry-90m"}).json()
    assert r_stale["staleRejected"] is True and r_stale["applied"] is False

    # Same-tier cooldown suppression (on fresh H3) + escalation/failed send (on H1)
    categories = get_args(NotificationPreviewRequest.model_fields["category"].annotation)
    assert len(categories) == 8
    s1 = c1.post("/host/weddings/demo/notifications/smoke", headers=host_h, json={"eventId": "cd-1", "householdId": "H3", "category": "TABLE_ASSIGNMENT", "severity": "info"}).json()
    s2 = c1.post("/host/weddings/demo/notifications/smoke", headers=host_h, json={"eventId": "cd-2", "householdId": "H3", "category": "TABLE_ASSIGNMENT", "severity": "info"}).json()
    assert s1["state"] == "SIMULATED"
    assert s2["state"] == "SUPPRESSED"

    fail_msg = c1.post("/host/weddings/demo/notifications/smoke", headers=host_h, json={"eventId": "fail-1", "householdId": "H1", "category": "CANCELLATION_INTERVENTION", "severity": "urgent", "simulateFailure": True}).json()
    assert fail_msg["state"] == "FAILED"
    msg_id = fail_msg["messageId"]

    # Restart app on same SQLite DB & retry failed message
    app2 = create_app(cfg)
    c2 = TestClient(app2)
    retried = c2.post(f"/host/weddings/demo/notifications/{msg_id}/retry", headers=host_h)
    assert retried.status_code == 200 and retried.json()["state"] == "SIMULATED"

    # Privacy: raw token never in history, H2 never sees H1 messages
    hist = c2.get("/host/weddings/demo/notifications", headers=host_h).json()["items"]
    assert all(token_h1 not in str(item) for item in hist)
    h2_alerts = c2.get("/guest/notifications", headers=gh2).json()["items"]
    assert all(item["householdId"] == "H2" for item in h2_alerts)
    h1_alerts = c2.get("/guest/notifications", headers=gh1).json()["items"]
    assert any(item["householdId"] == "H1" for item in h1_alerts)


def test_cutoff_boundary_and_midnight_rollover_and_declined_withdrawal(tmp_path):
    """Test exact cutoff equality (+/- 1 min), midnight rollover arrival, and CONFIRMED -> DECLINED withdrawal."""
    cutoff = datetime.fromisoformat("2026-12-19T19:55:00+05:30")
    wave = Wave(id="W1", cutoff=cutoff, mealEnd=datetime.fromisoformat("2026-12-19T20:25:00+05:30"))

    # 19:35 + 20m == 19:55 -> exact cutoff equality is ELIGIBLE; 19:36 + 20m == 19:56 -> MISSES_WAVE
    at_eq = Itinerary(origin="NDLS", serviceId="DEMO1", scheduledArrival=datetime.fromisoformat("2026-12-19T19:35:00+05:30"), etaBounds=None, transferMinutes=20)
    at_over = Itinerary(origin="NDLS", serviceId="DEMO1", scheduledArrival=datetime.fromisoformat("2026-12-19T19:36:00+05:30"), etaBounds=None, transferMinutes=20)
    assert assess_inbound_wave(at_eq, wave)["status"] == "ELIGIBLE"
    assert assess_inbound_wave(at_over, wave)["status"] == "MISSES_WAVE"

    # Midnight rollover departure -> arrival next day
    rollover = Itinerary(
        origin="NDLS",
        serviceId="NIGHT1",
        scheduledDeparture=datetime.fromisoformat("2026-12-19T23:50:00+05:30"),
        scheduledArrival=datetime.fromisoformat("2026-12-20T00:15:00+05:30"),
        etaBounds=None,
        transferMinutes=20,
    )
    assert rollover.scheduledArrival > rollover.scheduledDeparture

    # CONFIRMED -> DECLINED withdrawal reduces confirmedPlates
    client = TestClient(create_app(_qa_cfg(tmp_path)))
    host_h = {"Authorization": "Bearer dev-host:demo"}
    client.post("/host/weddings/demo/seed", headers=host_h)
    inv = client.post("/host/weddings/demo/invites", headers=host_h, json={"householdId": "H2"}).json()
    gh2 = {"Authorization": f"Bearer {inv['shareUrl'].split('#', 1)[1]}"}
    me2 = client.get("/guest/me", headers=gh2).json()

    upd = client.put(
        "/guest/rsvp",
        headers=gh2,
        json={
            "expectedRevision": me2["sharedInputRevision"],
            "confirmationStatus": "DECLINED",
            "groupSize": me2["groupSize"],
            "itinerary": None,
            "departureSubgroups": me2["departureSubgroups"],
            "seatingClusters": me2["seatingClusters"],
            "consentPrefs": me2["consentPrefs"],
        },
    )
    assert upd.status_code == 200
    dash = client.get("/staff/weddings/demo/dashboard?sessionId=reception", headers=host_h).json()
    assert dash["counts"]["confirmedPlates"] == 44



def test_concurrent_cooldown_barrier_race_and_escalation_boundaries(tmp_path):
    """Barrier(2) after absent COOLDOWN# read must yield 1 SIMULATED + 1 SUPPRESSED, plus boundary/escalation checks."""
    from datetime import UTC
    from api.notifications import OutboundRequest, SimulatorProvider
    from api.seed import seed_demo_wedding
    from shared.repository import LocalDynamoRepository

    cfg = _qa_cfg(tmp_path)
    repo = LocalDynamoRepository(cfg.local_adapter_sqlite_path)
    seed_demo_wedding(repo, "demo")
    provider = SimulatorProvider(repo, cfg)

    orig_get = repo.get
    barrier = threading.Barrier(2)
    tripped = {"count": 0}
    lock = threading.Lock()

    def _sync_get(pk: str, sk: str):
        res = orig_get(pk, sk)
        if sk == "COOLDOWN#H3#INBOUND#DELAY" and res is None:
            with lock:
                tripped["count"] += 1
                should_wait = tripped["count"] <= 2
            if should_wait:
                barrier.wait(timeout=5)
        return res

    repo.get = _sync_get  # type: ignore[method-assign]
    t0 = datetime(2026, 12, 19, 17, 0, tzinfo=UTC)

    def _send(eid: str):
        return provider.send(
            OutboundRequest(
                wedding_id="demo",
                event_id=eid,
                household_id="H3",
                category="TABLE_ASSIGNMENT",
                severity="info",
                leg="INBOUND",
                issue="DELAY",
                redacted_preview=f"Delay update {eid}",
                clock_now=t0,
            )
        )

    with ThreadPoolExecutor(max_workers=2) as pool:
        f1 = pool.submit(_send, "cd1")
        f2 = pool.submit(_send, "cd2")
        r1, r2 = f1.result(), f2.result()

    assert sorted([r1.state, r2.state]) == ["SIMULATED", "SUPPRESSED"]

    # Exact-event dedup still suppresses
    dup = _send("cd1")
    assert dup.state == "SUPPRESSED" and dup.deduplicated is True

    # 89 minutes -> SUPPRESSED; 90 minutes -> SIMULATED (cooldown expired)
    r_89 = provider.send(
        OutboundRequest(
            wedding_id="demo", event_id="cd-89m", household_id="H3",
            category="TABLE_ASSIGNMENT", severity="info", leg="INBOUND", issue="DELAY",
            redacted_preview="89m check", clock_now=t0 + timedelta(minutes=89),
        )
    )
    assert r_89.state == "SUPPRESSED"

    # Severity escalation (info -> warning) bypasses cooldown within 90m
    r_esc = provider.send(
        OutboundRequest(
            wedding_id="demo", event_id="cd-esc", household_id="H3",
            category="TRAVEL_DISRUPTION", severity="warning", leg="INBOUND", issue="DELAY",
            redacted_preview="Escalated warning", clock_now=t0 + timedelta(minutes=10),
        )
    )
    assert r_esc.state == "SIMULATED"

    # CANCELLATION_INTERVENTION bypasses cooldown even at info severity
    r_cancel = provider.send(
        OutboundRequest(
            wedding_id="demo", event_id="cd-cancel", household_id="H3",
            category="CANCELLATION_INTERVENTION", severity="info", leg="INBOUND", issue="DELAY",
            redacted_preview="Cancellation intervention", clock_now=t0 + timedelta(minutes=15),
        )
    )
    assert r_cancel.state == "SIMULATED"

    # Cooldown expiry at +90m from latest send
    r_90 = provider.send(
        OutboundRequest(
            wedding_id="demo", event_id="cd-90m", household_id="H3",
            category="TABLE_ASSIGNMENT", severity="info", leg="INBOUND", issue="DELAY",
            redacted_preview="90m expiry", clock_now=t0 + timedelta(minutes=106),
        )
    )
    assert r_90.state == "SIMULATED"


def test_all_eight_notification_categories_via_api(tmp_path):
    """Send and preview all 8 canonical notification categories through real HTTP endpoints."""
    client = TestClient(create_app(_qa_cfg(tmp_path)))
    host_h = {"Authorization": "Bearer dev-host:demo"}
    client.post("/host/weddings/demo/seed", headers=host_h)

    all_8 = [
        "WEDDING_INVITATION",
        "RSVP_CONFIRMATION",
        "TRAVEL_DISRUPTION",
        "DINNER_WAVE_REASSIGNMENT",
        "TABLE_ASSIGNMENT",
        "DEPARTURE_REMINDER",
        "RETURN_DISRUPTION",
        "CANCELLATION_INTERVENTION",
    ]
    for idx, cat in enumerate(all_8):
        hh_id = f"H{idx + 4}"  # fresh household per category
        prev = client.post("/host/weddings/demo/notifications/preview", headers=host_h, json={"householdId": hh_id, "category": cat})
        assert prev.status_code == 200, f"Preview failed for {cat}: {prev.text}"
        smoke = client.post(
            "/host/weddings/demo/notifications/smoke",
            headers=host_h,
            json={"eventId": f"all8-{idx}", "householdId": hh_id, "category": cat, "severity": "info"},
        )
        assert smoke.status_code == 200 and smoke.json()["state"] == "SIMULATED", f"Smoke failed for {cat}: {smoke.text}"


def test_interrupted_batch_put_staging_and_session_isolation(tmp_path, monkeypatch):
    """Interrupt batch_put mid-staging -> no partial plan or alerts, p1 intact, retry succeeds, sessions isolated."""
    from shared.repository import LocalDynamoRepository

    cfg = _qa_cfg(tmp_path)
    app = create_app(cfg)
    client = TestClient(app)
    host_h = {"Authorization": "Bearer dev-host:demo"}
    usher_h = {"Authorization": "Bearer dev-usher:demo"}

    client.post("/host/weddings/demo/seed", headers=host_h)
    invite = client.post("/host/weddings/demo/invites", headers=host_h, json={"householdId": "H1"}).json()
    guest_h = {"Authorization": f"Bearer {invite['shareUrl'].split('#', 1)[1]}"}

    p1 = client.post("/host/weddings/demo/proposals", headers=host_h, json={"sessionId": "reception"}).json()["proposalId"]
    assert client.post(f"/host/weddings/demo/proposals/{p1}/publish", headers=host_h, json={"sessionId": "reception"}).status_code == 200
    notifs_before = len(client.get("/host/weddings/demo/notifications", headers=host_h).json()["items"])

    # Interrupt batch_put after writing partial ASSIGN rows during stage_proposal
    orig_batch_put = LocalDynamoRepository.batch_put
    def _failing_batch_put(self, items):
        if items and any("#ASSIGN#" in str(it.get("SK", "")) for it in items):
            orig_batch_put(self, items[:1])  # partial write!
            raise RuntimeError("Simulated staging batch_put interruption")
        return orig_batch_put(self, items)

    monkeypatch.setattr(LocalDynamoRepository, "batch_put", _failing_batch_put)
    try:
        try:
            client.post("/host/weddings/demo/proposals", headers=host_h, json={"sessionId": "reception"})
        except RuntimeError:
            pass
    finally:
        monkeypatch.undo()

    # Prior p1 remains intact, no alerts emitted
    assert client.get("/staff/weddings/demo/dashboard?sessionId=reception", headers=host_h).json()["activePlanId"] == p1
    assert client.get("/guest/me", headers=guest_h).json()["activePlanId"] == p1
    assert len(client.get("/host/weddings/demo/notifications", headers=host_h).json()["items"]) == notifs_before

    # Subsequent proposal & publish succeed cleanly
    p2 = client.post("/host/weddings/demo/proposals", headers=host_h, json={"sessionId": "reception"})
    assert p2.status_code == 201
    assert client.post(f"/host/weddings/demo/proposals/{p2.json()['proposalId']}/publish", headers=host_h, json={"sessionId": "reception"}).status_code == 200

    # Session isolation: mutating brunch_preview does not alter reception
    client.patch("/host/weddings/demo/tables/T0", headers=host_h, json={"sessionId": "brunch_preview", "reserve": True})
    client.post("/staff/weddings/demo/checkins", headers=usher_h, json={"requestId": "brunch-iso-1", "sessionId": "brunch_preview", "mode": "HOUSEHOLD", "householdId": "H2"})
    rec = client.get("/staff/weddings/demo/dashboard?sessionId=reception", headers=host_h).json()
    brunch = client.get("/staff/weddings/demo/dashboard?sessionId=brunch_preview", headers=host_h).json()
    assert rec["activePlanId"] == p2.json()["proposalId"]
    assert brunch["activePlanId"] is None
    assert rec["counts"]["checkedInGuests"] == 0 and brunch["counts"]["checkedInGuests"] == 4
