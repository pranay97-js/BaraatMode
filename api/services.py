"""Track B domain services: Invites, Guest RSVP, Rail Replay, Stage/Publish OCC, Check-In, Tables & Chaos."""
import hashlib
import secrets
from datetime import datetime, timedelta
from uuid import uuid4

from fastapi import HTTPException

from api.config import Settings
from api.models import (
    CheckinRequest,
    GuestRsvpRequest,
    InviteCreateRequest,
    PublishRequest,
    ReplayRequest,
    TablePatchRequest,
)
from api.notifications import OutboundRequest, build_notification_provider
from api.seed import seed_demo_wedding
from api.solver_client import SolverClient
from fixtures.wedding import at, page12
from shared.clocks import wall_now
from shared.models import (
    Assignment,
    Cluster,
    ConflictRule,
    Departure,
    Household,
    Placement,
    Snapshot,
    Table,
    Wave,
)
from shared.repository import Conflict, Write, invite_pk, wedding_pk
from shared.validator import IndependentConstraintValidator


ALLOWLISTED_REPLAY_EVENTS = {
    "late-train-2215": {
        "serviceId": "DEMO1",
        "serviceDate": "2026-12-19",
        "providerEventId": "evt-fog-12002-2215",
        "observedAt": "2026-12-19T17:10:00+05:30",
        "status": "DELAYED",
        "validity": "LIVE",
        "etaBounds": ("2026-12-19T20:05:00+05:30", "2026-12-19T20:25:00+05:30"),
        "source": "SYNTHETIC_REPLAY",
        "alternate": False,
    },
    "late-train-2245": {
        "serviceId": "DEMO1",
        "serviceDate": "2026-12-19",
        "providerEventId": "evt-fog-12002-2245",
        "observedAt": "2026-12-19T17:10:00+05:30",
        "status": "DELAYED",
        "validity": "LIVE",
        "etaBounds": ("2026-12-19T20:05:00+05:30", "2026-12-19T20:25:00+05:30"),
        "source": "SYNTHETIC_REPLAY",
        "alternate": True,
    },
    "stale-telemetry-90m": {
        "serviceId": "DEMO1",
        "serviceDate": "2026-12-19",
        "providerEventId": "evt-stale-90m",
        "observedAt": "2026-12-19T15:30:00+05:30",
        "status": "STALE",
        "validity": "STALE",
        "etaBounds": None,
        "source": "SYNTHETIC_REPLAY",
        "alternate": None,
    },
    "no-feasible-seats": {
        "serviceId": "DEMO1",
        "serviceDate": "2026-12-19",
        "providerEventId": "evt-infeasible-tight",
        "observedAt": "2026-12-19T17:15:00+05:30",
        "status": "CONFLICT_LOCKED",
        "validity": "LIVE",
        "etaBounds": ("2026-12-19T20:05:00+05:30", "2026-12-19T20:25:00+05:30"),
        "source": "SYNTHETIC_REPLAY",
        "alternate": False,
    },
}


def _strip_keys(row: dict) -> dict:
    copy = dict(row)
    copy.pop("PK", None)
    copy.pop("SK", None)
    return copy


def _compute_exit_info(hh: Household, wave: Wave | None) -> tuple[str | None, int | None]:
    deadlines: list[datetime] = []
    for g in hh.departureSubgroups:
        if g.departure:
            deadlines.append(g.departure - timedelta(minutes=g.transferMinutes + g.boardingMinutes))
    if not deadlines:
        return None, None
    earliest = min(deadlines)
    conflict_mins = None
    if wave:
        diff = int((wave.mealEnd + timedelta(minutes=wave.exitMinutes) - earliest).total_seconds() // 60)
        conflict_mins = diff if diff > 0 else 0
    return earliest.isoformat(), conflict_mins


def create_invite(repo, settings: Settings, wedding_id: str, req: InviteCreateRequest) -> dict:
    pk = wedding_pk(wedding_id)
    if not repo.get(pk, f"HH#{req.householdId}"):
        raise HTTPException(status_code=404, detail={"code": "HOUSEHOLD_NOT_FOUND", "message": "Household not found"})

    raw_token = secrets.token_urlsafe(32)
    digest = hashlib.sha256(raw_token.encode("utf-8")).hexdigest()
    invite_id = f"inv-{uuid4().hex[:12]}"
    now_dt = wall_now()
    expiry_iso = (now_dt + timedelta(hours=req.expiresInHours)).isoformat()

    token_item = {
        "PK": invite_pk(digest),
        "SK": "META",
        "weddingId": wedding_id,
        "householdId": req.householdId,
        "inviteId": invite_id,
        "expiry": expiry_iso,
        "revoked": False,
        "createdAt": now_dt.isoformat(),
    }
    rev_item = {
        "PK": pk,
        "SK": f"INVITE#{invite_id}",
        "inviteId": invite_id,
        "householdId": req.householdId,
        "tokenDigest": digest,
        "expiry": expiry_iso,
        "revoked": False,
        "createdAt": now_dt.isoformat(),
    }
    repo.transact([Write(token_item, create_only=True), Write(rev_item, create_only=True)])

    base_url = settings.cors_allow_origins[0] if settings.cors_allow_origins else "http://localhost:5173"
    share_url = f"{base_url.rstrip('/')}/g#{raw_token}"

    provider = build_notification_provider(repo, settings)
    provider.send(
        OutboundRequest(
            wedding_id=wedding_id,
            event_id=f"invite-{invite_id}",
            household_id=req.householdId,
            category="WEDDING_INVITATION",
            severity="info",
            redacted_preview=f"Invitation issued for household {req.householdId} (invite link redacted)",
        )
    )
    return {
        "inviteId": invite_id,
        "householdId": req.householdId,
        "shareUrl": share_url,
        "expiresAt": expiry_iso,
    }


def revoke_invite(repo, wedding_id: str, invite_id: str) -> dict:
    pk = wedding_pk(wedding_id)
    rev_item = repo.get(pk, f"INVITE#{invite_id}")
    if not rev_item:
        raise HTTPException(status_code=404, detail={"code": "INVITE_NOT_FOUND", "message": "Invite not found"})
    digest = rev_item["tokenDigest"]
    token_item = repo.get(invite_pk(digest), "META")
    if not token_item:
        raise HTTPException(status_code=404, detail={"code": "INVITE_NOT_FOUND", "message": "Invite digest missing"})
    repo.transact(
        [
            Write({**rev_item, "revoked": True}, expected={"revoked": rev_item.get("revoked", False)}),
            Write({**token_item, "revoked": True}, expected={"revoked": token_item.get("revoked", False)}),
        ]
    )
    return {"inviteId": invite_id, "revoked": True}


def get_guest_me(repo, wedding_id: str, household_id: str, session_id: str = "reception") -> dict:
    pk = wedding_pk(wedding_id)
    meta = repo.get(pk, "META")
    sess = repo.get(pk, f"SESSION#{session_id}#META")
    hh_row = repo.get(pk, f"HH#{household_id}")
    if not meta or not sess or not hh_row:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "Household or wedding missing"})

    hh = Household.model_validate(_strip_keys(hh_row))
    waves = {w["id"]: Wave.model_validate(w) for w in (meta.get("waves") or meta.get("waveSetup") or [])}
    active_plan_id = sess.get("activePlanId")
    assignment = None
    assigned_wave = None
    if active_plan_id:
        assigns = repo.query(pk, f"SESSION#{session_id}#PLAN#{active_plan_id}#ASSIGN#")
        hh_assigns = [_strip_keys(a) for a in assigns if a.get("householdId") == household_id]
        if hh_assigns:
            assignment = hh_assigns[0]
            if assignment.get("wave") in waves:
                assigned_wave = waves[assignment["wave"]]

    exit_deadline, conflict_mins = _compute_exit_info(hh, assigned_wave)
    rail_rows = repo.query(pk, "RAIL#")
    return {
        "householdId": hh.id,
        "displayLabel": hh.displayLabel,
        "groupSize": hh.groupSize,
        "confirmationStatus": hh.confirmationStatus,
        "itinerary": hh.itinerary.model_dump(mode="json") if hh.itinerary else None,
        "departureSubgroups": [d.model_dump(mode="json") for d in hh.departureSubgroups],
        "seatingClusters": [c.model_dump(mode="json") for c in hh.seatingClusters],
        "consentPrefs": hh.consentPrefs,
        "assignment": assignment,
        "activePlanId": active_plan_id,
        "railStatus": rail_rows[0] if rail_rows else None,
        "exitDeadline": exit_deadline,
        "returnConflictMinutes": conflict_mins,
        "sharedInputRevision": int(meta.get("sharedInputRevision", 0)),
        "sessionInputRevision": int(sess.get("sessionInputRevision", 0)),
        "lastRefreshedAt": wall_now().isoformat(),
    }


def update_guest_rsvp(repo, settings: Settings, wedding_id: str, household_id: str, body: GuestRsvpRequest) -> dict:
    pk = wedding_pk(wedding_id)
    meta = repo.get(pk, "META")
    existing_hh = repo.get(pk, f"HH#{household_id}")
    if not meta or not existing_hh:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "Household missing"})

    current_rev = int(meta.get("sharedInputRevision", 0))
    if body.expectedRevision != current_rev:
        raise HTTPException(
            status_code=409,
            detail={"code": "STALE_RSVP_REVISION", "message": "Household data changed; reload before saving"},
        )

    try:
        updated_hh = Household.model_validate(
            {
                "id": household_id,
                "displayLabel": existing_hh["displayLabel"],
                "groupSize": body.groupSize,
                "itinerary": body.itinerary.model_dump(mode="json") if body.itinerary else None,
                "departureSubgroups": [d.model_dump(mode="json") for d in body.departureSubgroups],
                "seatingClusters": [c.model_dump(mode="json") for c in body.seatingClusters],
                "confirmationStatus": body.confirmationStatus,
                "consentPrefs": body.consentPrefs,
                "isWalkIn": existing_hh.get("isWalkIn", False),
            }
        )
    except Exception as exc:
        raise HTTPException(status_code=422, detail={"code": "INVALID_RSVP", "message": str(exc)}) from exc

    new_hh_item = {"PK": pk, "SK": f"HH#{household_id}", **updated_hh.model_dump(mode="json")}
    new_meta = {**meta, "sharedInputRevision": current_rev + 1}
    try:
        repo.transact(
            [
                Write(new_hh_item),
                Write(new_meta, expected={"sharedInputRevision": current_rev}),
            ]
        )
    except Conflict as exc:
        raise HTTPException(status_code=409, detail={"code": "CONCURRENT_RSVP_EDIT", "message": "Concurrent edit conflict"}) from exc

    build_notification_provider(repo, settings).send(
        OutboundRequest(
            wedding_id=wedding_id,
            event_id=f"rsvp-{household_id}-rev-{current_rev + 1}",
            household_id=household_id,
            category="RSVP_CONFIRMATION",
            severity="info",
            redacted_preview=f"RSVP updated ({updated_hh.confirmationStatus}, group size {updated_hh.groupSize})",
        )
    )
    return get_guest_me(repo, wedding_id, household_id)


def apply_replay_event(repo, settings: Settings, wedding_id: str, req: ReplayRequest) -> dict:
    event_def = ALLOWLISTED_REPLAY_EVENTS.get(req.fixtureEventId)
    if not event_def:
        raise HTTPException(status_code=422, detail={"code": "UNKNOWN_REPLAY_EVENT", "message": "Event ID not in allowlist"})

    pk = wedding_pk(wedding_id)
    meta = repo.get(pk, "META")
    if not meta:
        raise HTTPException(status_code=404, detail={"code": "WEDDING_NOT_FOUND", "message": "Wedding not found"})

    rail_sk = f"RAIL#{event_def['serviceDate']}#{event_def['serviceId']}"
    existing_rail = repo.get(pk, rail_sk)
    if existing_rail:
        if existing_rail.get("providerEventId") == event_def["providerEventId"]:
            return {
                "applied": False,
                "deduplicated": True,
                "staleRejected": False,
                "sharedInputRevision": int(meta.get("sharedInputRevision", 0)),
            }
        prev_obs = datetime.fromisoformat(existing_rail["observedAt"])
        new_obs = datetime.fromisoformat(event_def["observedAt"])
        if new_obs < prev_obs:
            return {
                "applied": False,
                "deduplicated": False,
                "staleRejected": True,
                "sharedInputRevision": int(meta.get("sharedInputRevision", 0)),
            }

    current_rev = int(meta.get("sharedInputRevision", 0))
    rail_item = {
        "PK": pk,
        "SK": rail_sk,
        "serviceDate": event_def["serviceDate"],
        "serviceId": event_def["serviceId"],
        "status": event_def["status"],
        "providerEventId": event_def["providerEventId"],
        "observedAt": event_def["observedAt"],
        "receivedAt": wall_now().isoformat(),
        "validity": event_def["validity"],
        "scheduledArrival": "2026-12-19T19:00:00+05:30",
        "etaBounds": list(event_def["etaBounds"]) if event_def["etaBounds"] else None,
        "source": event_def["source"],
    }

    writes = [
        Write(rail_item),
        Write({**meta, "sharedInputRevision": current_rev + 1}, expected={"sharedInputRevision": current_rev}),
    ]
    if event_def["alternate"] is not None:
        h1_updated = page12(delayed=True, alternate=bool(event_def["alternate"]))
        writes.append(Write({"PK": pk, "SK": "HH#H1", **h1_updated.model_dump(mode="json")}))
    if req.fixtureEventId == "no-feasible-seats":
        # Force an impossible constraint on T0 (accessiblePositions=0 across hall) for the conflict demo
        for t in repo.query(pk, "TABLE#"):
            writes.append(Write({**t, "accessiblePositions": 0}))

    try:
        repo.transact(writes)
    except Conflict as exc:
        raise HTTPException(status_code=409, detail={"code": "REPLAY_REVISION_CONFLICT", "message": "Concurrent mutation"}) from exc

    build_notification_provider(repo, settings).send(
        OutboundRequest(
            wedding_id=wedding_id,
            event_id=f"replay-{event_def['providerEventId']}",
            household_id="H1",
            category="TRAVEL_DISRUPTION",
            severity="warning" if event_def["status"] != "STALE" else "info",
            redacted_preview=f"Synthetic rail update ({event_def['serviceId']}): {event_def['status']}",
        )
    )
    return {
        "applied": True,
        "deduplicated": False,
        "staleRejected": False,
        "sharedInputRevision": current_rev + 1,
    }


def _build_snapshot_and_prev(repo, wedding_id: str, session_id: str) -> tuple[Snapshot, list[Assignment], dict, dict]:
    pk = wedding_pk(wedding_id)
    meta = repo.get(pk, "META")
    sess = repo.get(pk, f"SESSION#{session_id}#META")
    if not meta or not sess:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "Wedding or session missing"})

    waves = [Wave.model_validate(w) for w in (meta.get("waves") or meta.get("waveSetup") or [])]
    tables_raw = repo.query(pk, "TABLE#")
    sess_table_rows = repo.query(pk, f"SESSION#{session_id}#WAVE#")
    sess_map = {(r["waveId"], r["tableId"]): r for r in sess_table_rows}

    tables: list[Table] = []
    for t_row in tables_raw:
        t_clean = _strip_keys(t_row)
        t_id = t_clean["id"]
        per_wave = {}
        is_reserved = bool(t_clean.get("reserve", False))
        for w in waves:
            override = sess_map.get((w.id, t_id))
            per_wave[w.id] = bool(override["readiness"]) if override else bool(t_clean["perWaveReadiness"].get(w.id, False))
            if override and "reserve" in override:
                is_reserved = bool(override["reserve"])
        t_clean["perWaveReadiness"] = per_wave
        t_clean["reserve"] = is_reserved
        tables.append(Table.model_validate(t_clean))

    households = [Household.model_validate(_strip_keys(h)) for h in repo.query(pk, "HH#")]
    prev_assigns: list[Assignment] = []
    locks: dict[str, Placement] = {}
    active_plan_id = sess.get("activePlanId")
    if active_plan_id:
        for row in repo.query(pk, f"SESSION#{session_id}#PLAN#{active_plan_id}#ASSIGN#"):
            clean_assign = _strip_keys(row)
            clean_assign.pop("proposalId", None)
            prev_assigns.append(Assignment.model_validate(clean_assign))

    # Respect check-in locks and 60-minute wave freeze locks against fixture clock
    fixture_now = datetime.fromisoformat(meta.get("fixtureClockIso", "2026-12-19T17:00:00+05:30"))
    frozen_waves = {
        w.id for w in waves if fixture_now >= (w.mealStart or w.cutoff) - timedelta(minutes=w.freezeMinutes)
    }
    checked_in_hh = {c["householdId"] for c in repo.query(pk, f"SESSION#{session_id}#CHECKIN#") if c.get("status") != "WALK_IN"}
    for a in prev_assigns:
        if a.status == "SEATED" and (a.wave in frozen_waves or a.householdId in checked_in_hh):
            locks[a.clusterId] = Placement(wave=a.wave, table=a.table)  # type: ignore[arg-type]

    conflicts = [ConflictRule.model_validate(c) for c in sess.get("conflicts", [])]
    return Snapshot(waves=waves, tables=tables, households=households, locks=locks, conflicts=conflicts), prev_assigns, meta, sess


def update_session_conflicts(repo, wedding_id: str, session_id: str, conflicts: list[ConflictRule]) -> dict:
    """Atomically replace session conflict rules and bump sessionInputRevision to invalidate stale proposals."""
    pk = wedding_pk(wedding_id)
    sess = repo.get(pk, f"SESSION#{session_id}#META")
    if not sess:
        raise HTTPException(status_code=404, detail={"code": "SESSION_NOT_FOUND", "message": "Session missing"})

    households = [Household.model_validate(_strip_keys(h)) for h in repo.query(pk, "HH#")]
    valid_cluster_ids = {c.id for h in households for c in h.seatingClusters}
    for rule in conflicts:
        if rule.left == rule.right or not {rule.left, rule.right} <= valid_cluster_ids:
            raise HTTPException(
                status_code=422,
                detail={"code": "INVALID_CONFLICT_RULE", "message": f"Invalid conflict pair: {rule.left}/{rule.right}"},
            )

    cur_rev = int(sess.get("sessionInputRevision", 0))
    serialized = [c.model_dump(mode="json") for c in conflicts]
    try:
        repo.transact([
            Write(
                {**sess, "conflicts": serialized, "sessionInputRevision": cur_rev + 1},
                expected={"sessionInputRevision": cur_rev},
            )
        ])
    except Conflict as exc:
        raise HTTPException(status_code=409, detail={"code": "CONFLICT_UPDATE_RACE", "message": "Concurrent session mutation"}) from exc

    return {
        "sessionId": session_id,
        "conflicts": serialized,
        "sessionInputRevision": cur_rev + 1,
    }


def stage_proposal(repo, settings: Settings, wedding_id: str, session_id: str) -> dict:
    pk = wedding_pk(wedding_id)
    snapshot, prev_assigns, meta1, sess1 = _build_snapshot_and_prev(repo, wedding_id, session_id)
    base_shared_rev = int(meta1.get("sharedInputRevision", 0))
    base_session_rev = int(sess1.get("sessionInputRevision", 0))
    base_plan_id = sess1.get("activePlanId")

    raw_solver = SolverClient(settings).solve_proposal(snapshot, previous_assignments=prev_assigns)
    status_name = raw_solver.get("status", "UNKNOWN")
    assignments = [Assignment.model_validate(a) for a in raw_solver.get("assignments", [])]
    if not assignments or status_name in ("INFEASIBLE", "UNKNOWN", "INVALID_MODEL"):
        raise HTTPException(
            status_code=422,
            detail={
                "code": "SOLVER_NO_VALID_INCUMBENT",
                "message": "; ".join(raw_solver.get("infeasibilityReasons") or [f"Solver returned {status_name}"]),
            },
        )

    validation = IndependentConstraintValidator.validate_with_exceptions(snapshot, assignments)
    if validation.errors:
        raise HTTPException(
            status_code=422,
            detail={"code": "VALIDATOR_REJECTED", "message": "; ".join(validation.errors)},
        )

    # Consistent re-read check before staging
    meta2 = repo.get(pk, "META")
    sess2 = repo.get(pk, f"SESSION#{session_id}#META")
    if (
        int(meta2.get("sharedInputRevision", 0)) != base_shared_rev
        or int(sess2.get("sessionInputRevision", 0)) != base_session_rev
        or sess2.get("activePlanId") != base_plan_id
    ):
        raise HTTPException(
            status_code=409,
            detail={"code": "INPUT_CHANGED_DURING_SOLVE", "message": "Wedding or session state changed during solve"},
        )

    prop_id = f"prop-{uuid4().hex[:10]}"
    valid_until = (wall_now() + timedelta(minutes=10)).isoformat()
    assign_items = [
        {
            "PK": pk,
            "SK": f"SESSION#{session_id}#PLAN#{prop_id}#ASSIGN#{a.clusterId}",
            "proposalId": prop_id,
            **a.model_dump(mode="json"),
        }
        for a in assignments
    ]
    repo.batch_put(assign_items)
    written = repo.query(pk, f"SESSION#{session_id}#PLAN#{prop_id}#ASSIGN#")
    if len(written) != len(assignments):
        raise HTTPException(status_code=500, detail={"code": "STAGING_INCOMPLETE", "message": "Staging verification failed"})

    plan_meta = {
        "PK": pk,
        "SK": f"SESSION#{session_id}#PLAN#{prop_id}#META",
        "proposalId": prop_id,
        "sessionId": session_id,
        "basePlanId": base_plan_id,
        "baseSessionRevision": base_session_rev,
        "baseSharedRevision": base_shared_rev,
        "status": "READY",
        "validUntil": valid_until,
        "solveMillis": int(raw_solver.get("solveMillis", 0)),
        "solverStatus": status_name,
        "expectedAssignmentCount": len(assignments),
        "metrics": raw_solver.get("metrics", {}),
        "validatorOutput": validation.model_dump(mode="json"),
        "createdAt": wall_now().isoformat(),
    }
    repo.transact([Write(plan_meta, create_only=True)])
    return {
        "proposalId": prop_id,
        "status": "READY",
        "basePlanId": base_plan_id,
        "baseSessionRevision": base_session_rev,
        "baseSharedRevision": base_shared_rev,
        "validUntil": valid_until,
        "solveMillis": plan_meta["solveMillis"],
        "solverStatus": status_name,
        "assignments": [a.model_dump(mode="json") for a in assignments],
        "validatorOutput": plan_meta["validatorOutput"],
        "metrics": plan_meta["metrics"],
    }


def publish_proposal(repo, settings: Settings, wedding_id: str, proposal_id: str, req: PublishRequest) -> dict:
    pk = wedding_pk(wedding_id)
    session_id = req.sessionId
    plan_meta = repo.get(pk, f"SESSION#{session_id}#PLAN#{proposal_id}#META")
    if not plan_meta:
        raise HTTPException(status_code=404, detail={"code": "PROPOSAL_NOT_FOUND", "message": "Proposal not found"})

    assigns = [_strip_keys(a) for a in repo.query(pk, f"SESSION#{session_id}#PLAN#{proposal_id}#ASSIGN#")]
    if plan_meta.get("status") == "PUBLISHED":
        return {** _strip_keys(plan_meta), "assignments": assigns}

    if plan_meta.get("status") != "READY" or len(assigns) != int(plan_meta.get("expectedAssignmentCount", -1)):
        raise HTTPException(status_code=422, detail={"code": "PROPOSAL_NOT_READY", "message": "Proposal incomplete or not READY"})

    if wall_now() > datetime.fromisoformat(plan_meta["validUntil"]):
        raise HTTPException(status_code=422, detail={"code": "PROPOSAL_EXPIRED", "message": "Proposal expired; regenerate preview"})

    unresolved_count = sum(1 for a in assigns if a.get("status") == "UNRESOLVED")
    if unresolved_count > 0 and not req.acknowledgeUnresolved:
        raise HTTPException(
            status_code=422,
            detail={"code": "UNRESOLVED_ACK_REQUIRED", "message": "Acknowledge unresolved groups before publishing partial plan"},
        )

    meta = repo.get(pk, "META")
    sess = repo.get(pk, f"SESSION#{session_id}#META")
    if not meta or not sess:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "Wedding or session missing"})

    outbox_sk = f"OUTBOX#PUB#{session_id}#{proposal_id}"
    outbox_item = {
        "PK": pk,
        "SK": outbox_sk,
        "sessionId": session_id,
        "proposalId": proposal_id,
        "status": "PENDING",
        "attemptCount": 0,
        "createdAt": wall_now().isoformat(),
    }
    published_plan_meta = {**plan_meta, "status": "PUBLISHED", "publishedAt": wall_now().isoformat()}
    updated_sess = {**sess, "activePlanId": proposal_id}

    try:
        repo.transact(
            [
                Write(
                    {"PK": pk, "SK": "META"},
                    expected={"sharedInputRevision": plan_meta["baseSharedRevision"]},
                    condition_only=True,
                ),
                Write(
                    updated_sess,
                    expected={
                        "activePlanId": plan_meta["basePlanId"],
                        "sessionInputRevision": plan_meta["baseSessionRevision"],
                    },
                ),
                Write(published_plan_meta, expected={"status": "READY"}),
                Write(outbox_item, create_only=True),
            ]
        )
    except Conflict as exc:
        raise HTTPException(
            status_code=409,
            detail={"code": "STALE_PROPOSAL_CONFLICT", "message": "State changed before publish; reload and regenerate proposal"},
        ) from exc

    # Bounded idempotent outbox drain -> SimulatorProvider
    _drain_publish_outbox(repo, settings, wedding_id, session_id, proposal_id, assigns)
    return {**_strip_keys(published_plan_meta), "assignments": assigns}


def _drain_publish_outbox(
    repo, settings: Settings, wedding_id: str, session_id: str, proposal_id: str, assigns: list[dict]
) -> None:
    pk = wedding_pk(wedding_id)
    outbox_sk = f"OUTBOX#PUB#{session_id}#{proposal_id}"
    outbox = repo.get(pk, outbox_sk)
    if not outbox or outbox.get("status") == "DRAINED":
        return
    provider = build_notification_provider(repo, settings)
    for a in assigns[:25]:
        cat = "TABLE_ASSIGNMENT" if a.get("status") == "SEATED" else "CANCELLATION_INTERVENTION"
        sev = "info" if a.get("status") == "SEATED" else "warning"
        preview = (
            f"Dinner assignment: Wave {a['wave']} Table {a['table']}"
            if a.get("status") == "SEATED"
            else f"Seating review needed: {a.get('reason')}"
        )
        provider.send(
            OutboundRequest(
                wedding_id=wedding_id,
                event_id=f"pub-{proposal_id}",
                household_id=a["householdId"],
                category=cat,  # type: ignore[arg-type]
                severity=sev,  # type: ignore[arg-type]
                redacted_preview=preview,
            )
        )
    repo.transact(
        [
            Write(
                {**outbox, "status": "DRAINED", "attemptCount": int(outbox.get("attemptCount", 0)) + 1},
                expected={"status": "PENDING"},
            )
        ]
    )


def record_checkin(repo, wedding_id: str, actor_id: str, req: CheckinRequest) -> dict:
    pk = wedding_pk(wedding_id)
    req_sk = f"CHECKIN_REQ#{req.requestId}"
    existing_req = repo.get(pk, req_sk)
    if existing_req:
        return {
            "householdId": existing_req["householdId"],
            "status": existing_req["status"],
            "sessionInputRevision": existing_req["sessionInputRevision"],
            "idempotentReplay": True,
        }

    sess = repo.get(pk, f"SESSION#{req.sessionId}#META")
    if not sess:
        raise HTTPException(status_code=404, detail={"code": "SESSION_NOT_FOUND", "message": "Session not found"})

    curr_sess_rev = int(sess.get("sessionInputRevision", 0))
    curr_active_plan = sess.get("activePlanId")
    now_iso = wall_now().isoformat()
    writes: list[Write] = []

    if req.mode == "HOUSEHOLD":
        if not req.householdId or not repo.get(pk, f"HH#{req.householdId}"):
            raise HTTPException(status_code=422, detail={"code": "INVALID_HOUSEHOLD", "message": "Valid householdId required"})
        hh_id = req.householdId
        status = "AT_VENUE"
    else:
        size = req.groupSize or 1
        hh_id = f"walkin-{uuid4().hex[:8]}"
        members = [f"W{i+1}_{hh_id}" for i in range(size)]
        walkin_hh = Household(
            id=hh_id,
            displayLabel=req.displayLabel or f"Walk-In Party ({size})",
            groupSize=size,
            itinerary=None,
            departureSubgroups=[Departure(members=members, departure=None, transferMinutes=0, boardingMinutes=0)],
            seatingClusters=[Cluster(id=f"C_{hh_id}", members=members, wheelchairs=req.wheelchairs, requiresHeated=req.requiresHeated)],
            confirmationStatus="CONFIRMED",
            isWalkIn=True,
        )
        writes.append(Write({"PK": pk, "SK": f"HH#{hh_id}", **walkin_hh.model_dump(mode="json")}, create_only=True))
        status = "WALK_IN"

    new_sess_rev = curr_sess_rev + 1
    checkin_item = {
        "PK": pk,
        "SK": f"SESSION#{req.sessionId}#CHECKIN#{hh_id}",
        "householdId": hh_id,
        "status": status,
        "actor": actor_id,
        "checkedInAt": now_iso,
        "requestId": req.requestId,
        "groupSize": req.groupSize,
    }
    req_item = {
        "PK": pk,
        "SK": req_sk,
        "householdId": hh_id,
        "status": status,
        "sessionInputRevision": new_sess_rev,
    }
    writes.extend(
        [
            Write(checkin_item),
            Write(req_item, create_only=True),
            Write(
                {**sess, "sessionInputRevision": new_sess_rev},
                expected={"activePlanId": curr_active_plan, "sessionInputRevision": curr_sess_rev},
            ),
        ]
    )
    try:
        repo.transact(writes)
    except Conflict as exc:
        raise HTTPException(status_code=409, detail={"code": "CHECKIN_CONFLICT", "message": "Concurrent session mutation"}) from exc

    return {
        "householdId": hh_id,
        "status": status,
        "sessionInputRevision": new_sess_rev,
        "idempotentReplay": False,
    }


def patch_table(repo, wedding_id: str, table_id: str, req: TablePatchRequest) -> dict:
    pk = wedding_pk(wedding_id)
    table = repo.get(pk, f"TABLE#{table_id}")
    sess = repo.get(pk, f"SESSION#{req.sessionId}#META")
    if not table or not sess:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "Table or session not found"})

    curr_rev = int(sess.get("sessionInputRevision", 0))
    curr_plan = sess.get("activePlanId")
    updated_table = dict(table)
    if req.reserve is not None:
        updated_table["reserve"] = req.reserve
    if req.perWaveReadiness is not None:
        merged = dict(updated_table.get("perWaveReadiness", {}))
        merged.update(req.perWaveReadiness)
        updated_table["perWaveReadiness"] = merged

    writes = [
        Write(updated_table),
        Write(
            {**sess, "sessionInputRevision": curr_rev + 1},
            expected={"activePlanId": curr_plan, "sessionInputRevision": curr_rev},
        ),
    ]
    for wave_id, ready in updated_table["perWaveReadiness"].items():
        writes.append(
            Write(
                {
                    "PK": pk,
                    "SK": f"SESSION#{req.sessionId}#WAVE#{wave_id}#TABLE#{table_id}",
                    "sessionId": req.sessionId,
                    "waveId": wave_id,
                    "tableId": table_id,
                    "reserve": updated_table["reserve"],
                    "readiness": ready,
                }
            )
        )
    repo.transact(writes)
    return {"tableId": table_id, "reserve": updated_table["reserve"], "perWaveReadiness": updated_table["perWaveReadiness"], "sessionInputRevision": curr_rev + 1}


def run_chaos_scenario(repo, settings: Settings, scenario_id: str, target_wedding_id: str | None = None) -> dict:
    """Execute one of the 4 PRD chaos/replay scenarios on an isolated demo-* wedding ID."""
    wed_id = target_wedding_id or f"demo-chaos-{scenario_id}"
    seed_demo_wedding(repo, wed_id, reset=True)
    initial = stage_proposal(repo, settings, wed_id, "reception")
    published = publish_proposal(repo, settings, wed_id, initial["proposalId"], PublishRequest(sessionId="reception"))

    if scenario_id in ("late-train-2215", "late-train-2245", "stale-telemetry-90m"):
        replay_res = apply_replay_event(repo, settings, wed_id, ReplayRequest(fixtureEventId=scenario_id))
        repair = stage_proposal(repo, settings, wed_id, "reception")
        return {
            "scenarioId": scenario_id,
            "weddingId": wed_id,
            "initialPlanId": published["proposalId"],
            "replay": replay_res,
            "repairProposal": repair,
        }

    if scenario_id == "no-feasible-seats":
        apply_replay_event(repo, settings, wed_id, ReplayRequest(fixtureEventId="no-feasible-seats"))
        try:
            repair = stage_proposal(repo, settings, wed_id, "reception")
            return {"scenarioId": scenario_id, "weddingId": wed_id, "repairProposal": repair}
        except HTTPException as exc:
            return {"scenarioId": scenario_id, "weddingId": wed_id, "expectedRejection": exc.detail, "activePlanPreserved": published["proposalId"]}

    if scenario_id == "gate-checkin-collision":
        apply_replay_event(repo, settings, wed_id, ReplayRequest(fixtureEventId="late-train-2245"))
        repair = stage_proposal(repo, settings, wed_id, "reception")
        checkin = record_checkin(
            repo,
            wed_id,
            "local-usher",
            CheckinRequest(requestId=f"chaos-walkin-{uuid4().hex[:8]}", mode="WALK_IN", displayLabel="Chaos Walk-In", groupSize=4),
        )
        collision_error = None
        try:
            publish_proposal(repo, settings, wed_id, repair["proposalId"], PublishRequest(sessionId="reception"))
        except HTTPException as exc:
            collision_error = {"statusCode": exc.status_code, "detail": exc.detail}
        return {
            "scenarioId": scenario_id,
            "weddingId": wed_id,
            "activePlanPreserved": published["proposalId"],
            "checkin": checkin,
            "collision": collision_error,
        }

    raise HTTPException(status_code=422, detail={"code": "UNKNOWN_SCENARIO", "message": "Unsupported scenario"})
