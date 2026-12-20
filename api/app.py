"""Baraat Mode API Lambda (FastAPI + Mangum) — Full P0 Endpoints."""
from contextlib import asynccontextmanager
from uuid import uuid4

from fastapi import Depends, FastAPI, Header, HTTPException, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from mangum import Mangum
from pydantic import BaseModel, Field

from api.auth import GuestActor, StaffActor, require_host, require_staff, verify_guest_token
from api.config import Settings, build_repository, ensure_local_table_exists, get_settings
from api.models import (
    ChaosScenarioRequest,
    CheckinRequest,
    ConflictsUpdateRequest,
    GuestRsvpRequest,
    InviteCreateRequest,
    NotificationPreviewRequest,
    NotificationSmokeRequest,
    ProposalCreateRequest,
    PublishRequest,
    ReplayRequest,
    TablePatchRequest,
)
from api.notifications import (
    OutboundRequest,
    build_notification_provider,
    list_notifications,
    redact_preview,
    retry_simulated_message,
)
from api.seed import seed_demo_wedding
from api.services import (
    apply_replay_event,
    create_invite,
    get_guest_me,
    patch_table,
    publish_proposal,
    record_checkin,
    revoke_invite,
    run_chaos_scenario,
    stage_proposal,
    update_guest_rsvp,
    update_session_conflicts,
)
from api.solver_client import SolverClient
from shared.models import Assignment, Household, Snapshot, Table, Wave
from shared.repository import wedding_pk
from shared.validator import IndependentConstraintValidator


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings = get_settings()
    settings.validate_runtime_safety()
    ensure_local_table_exists(settings)
    yield


def create_app(settings_override: Settings | None = None) -> FastAPI:
    settings = settings_override or get_settings()
    settings.validate_runtime_safety()

    app = FastAPI(title="Baraat Mode API", version="1.0.0", lifespan=lifespan)
    if settings_override is not None:
        app.dependency_overrides[get_settings] = lambda: settings_override

    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(settings.cors_allow_origins),
        allow_credentials=False,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type"],
    )

    def _security_headers(path: str) -> dict[str, str]:
        hdrs = {
            "X-Content-Type-Options": "nosniff",
            "X-Frame-Options": "DENY",
            "Referrer-Policy": "no-referrer",
        }
        if path.startswith(("/guest/", "/staff/", "/host/")):
            hdrs["Cache-Control"] = "no-store"
        return hdrs

    @app.middleware("http")
    async def security_headers_and_limits(request: Request, call_next):
        max_bytes = 65_536
        request_id = request.headers.get("x-request-id") or uuid4().hex[:12]
        sec_hdrs = _security_headers(request.url.path)

        content_len = request.headers.get("content-length")
        if content_len and content_len.isdigit() and int(content_len) > max_bytes:
            return JSONResponse(
                status_code=413,
                content={"code": "PAYLOAD_TOO_LARGE", "message": "Request body exceeds 64 KB limit", "requestId": request_id},
                headers=sec_hdrs,
            )

        if request.method in ("POST", "PUT", "PATCH"):
            chunks: list[bytes] = []
            total = 0
            async for chunk in request.stream():
                total += len(chunk)
                if total > max_bytes:
                    return JSONResponse(
                        status_code=413,
                        content={"code": "PAYLOAD_TOO_LARGE", "message": "Request body exceeds 64 KB limit", "requestId": request_id},
                        headers=sec_hdrs,
                    )
                chunks.append(chunk)
            request._body = b"".join(chunks)

        response = await call_next(request)
        for k, v in sec_hdrs.items():
            response.headers.setdefault(k, v)
        return response

    @app.exception_handler(HTTPException)
    async def http_exc_handler(request: Request, exc: HTTPException):
        request_id = request.headers.get("x-request-id") or uuid4().hex[:12]
        detail = exc.detail if isinstance(exc.detail, dict) else {"code": "HTTP_ERROR", "message": str(exc.detail)}
        return JSONResponse(
            status_code=exc.status_code,
            content={"code": detail.get("code", "HTTP_ERROR"), "message": detail.get("message", "Error"), "requestId": request_id},
        )

    def _guest_actor(
        authorization: str | None = Header(default=None),
        cfg: Settings = Depends(get_settings),
    ) -> GuestActor:
        if not authorization or not authorization.startswith("Bearer "):
            raise HTTPException(status_code=401, detail={"code": "UNAUTHORIZED", "message": "Missing guest token"})
        raw = authorization.removeprefix("Bearer ").strip()
        return verify_guest_token(build_repository(cfg), raw)

    def _set_guest_headers(response: Response) -> None:
        response.headers["Cache-Control"] = "no-store"
        response.headers["Referrer-Policy"] = "no-referrer"

    @app.get("/health")
    def health(cfg: Settings = Depends(get_settings)):
        return {
            "status": "ok",
            "env": cfg.app_env,
            "ddbMode": cfg.ddb_mode,
            "notificationProvider": cfg.notification_provider,
            "externalMessagingEnabled": cfg.enable_external_messaging,
        }

    # --- Invites (Host Only) ---
    @app.post("/host/weddings/{wedding_id}/invites", status_code=201)
    def post_invite(
        wedding_id: str,
        body: InviteCreateRequest,
        actor: StaffActor = Depends(require_host),
        cfg: Settings = Depends(get_settings),
    ):
        return create_invite(build_repository(cfg), cfg, wedding_id, body)

    @app.delete("/host/weddings/{wedding_id}/invites/{invite_id}")
    def delete_invite(
        wedding_id: str,
        invite_id: str,
        actor: StaffActor = Depends(require_host),
        cfg: Settings = Depends(get_settings),
    ):
        return revoke_invite(build_repository(cfg), wedding_id, invite_id)

    # --- Guest Routes (Household Token Isolated + no-store) ---
    @app.get("/guest/me")
    def guest_me(
        response: Response,
        sessionId: str = "reception",
        guest: GuestActor = Depends(_guest_actor),
        cfg: Settings = Depends(get_settings),
    ):
        _set_guest_headers(response)
        return get_guest_me(build_repository(cfg), guest.wedding_id, guest.household_id, sessionId)

    @app.put("/guest/rsvp")
    def guest_rsvp(
        response: Response,
        body: GuestRsvpRequest,
        guest: GuestActor = Depends(_guest_actor),
        cfg: Settings = Depends(get_settings),
    ):
        _set_guest_headers(response)
        return update_guest_rsvp(build_repository(cfg), cfg, guest.wedding_id, guest.household_id, body)

    @app.get("/guest/notifications")
    def guest_notifications(
        response: Response,
        guest: GuestActor = Depends(_guest_actor),
        cfg: Settings = Depends(get_settings),
    ):
        _set_guest_headers(response)
        items = list_notifications(build_repository(cfg), guest.wedding_id, household_id=guest.household_id)
        return {"items": items}

    # --- Staff Dashboard (Host & Usher Role-Filtered) ---
    @app.get("/staff/weddings/{wedding_id}/dashboard")
    def staff_dashboard(
        wedding_id: str,
        sessionId: str = "reception",
        actor: StaffActor = Depends(require_staff),
        cfg: Settings = Depends(get_settings),
    ):
        repo = build_repository(cfg)
        pk = wedding_pk(wedding_id)
        meta = repo.get(pk, "META")
        if not meta:
            raise HTTPException(status_code=404, detail={"code": "WEDDING_NOT_FOUND", "message": "Wedding not found"})
        sess_meta = repo.get(pk, f"SESSION#{sessionId}#META")
        if not sess_meta:
            raise HTTPException(status_code=404, detail={"code": "SESSION_NOT_FOUND", "message": "Session not found"})

        households = repo.query(pk, "HH#")
        tables = repo.query(pk, "TABLE#")
        checkins = repo.query(pk, f"SESSION#{sessionId}#CHECKIN#")
        active_plan_id = sess_meta.get("activePlanId")
        assignments = repo.query(pk, f"SESSION#{sessionId}#PLAN#{active_plan_id}#ASSIGN#") if active_plan_id else []
        rail_rows = repo.query(pk, "RAIL#")

        confirmed_guests = sum(int(h.get("groupSize", 0)) for h in households if h.get("confirmationStatus") == "CONFIRMED")
        checked_in_hh = {c["householdId"] for c in checkins}
        checked_in_guests = sum(int(h.get("groupSize", 0)) for h in households if h["id"] in checked_in_hh)
        unresolved_clusters = [a for a in assignments if a.get("status") == "UNRESOLVED"]
        seated_guests = sum(
            int(h.get("groupSize", 0))
            for h in households
            if any(a.get("householdId") == h["id"] and a.get("status") == "SEATED" for a in assignments)
        )

        return {
            "weddingId": wedding_id,
            "sessionId": sessionId,
            "role": actor.role,
            "waves": meta.get("waves") or meta.get("waveSetup") or [],
            "fixtureClockIso": meta.get("fixtureClockIso"),
            "activePlanId": active_plan_id,
            "sharedInputRevision": int(meta.get("sharedInputRevision", 0)),
            "sessionInputRevision": int(sess_meta.get("sessionInputRevision", 0)),
            "households": households,
            "tables": tables,
            "checkins": checkins,
            "assignments": assignments,
            "railStatus": rail_rows[0] if rail_rows else None,
            "counts": {
                "confirmedPlates": confirmed_guests,
                "seatedGuests": seated_guests,
                "checkedInGuests": checked_in_guests,
                "unresolvedCount": len(unresolved_clusters),
            },
            "conflicts": sess_meta.get("conflicts", []) if actor.role == "Host" else None,
            "exceptions": [f"{u['clusterId']}: {u.get('reason')}" for u in unresolved_clusters] if actor.role == "Host" else [],
        }

    # --- Replay, Proposals, Publish, Check-In & Table Controls ---
    @app.post("/host/weddings/{wedding_id}/replay")
    def post_replay(
        wedding_id: str,
        body: ReplayRequest,
        actor: StaffActor = Depends(require_host),
        cfg: Settings = Depends(get_settings),
    ):
        return apply_replay_event(build_repository(cfg), cfg, wedding_id, body)

    @app.put("/host/weddings/{wedding_id}/conflicts")
    def put_conflicts(
        wedding_id: str,
        body: ConflictsUpdateRequest,
        actor: StaffActor = Depends(require_host),
        cfg: Settings = Depends(get_settings),
    ):
        return update_session_conflicts(build_repository(cfg), wedding_id, body.sessionId, body.conflicts)

    @app.post("/host/weddings/{wedding_id}/proposals", status_code=201)
    def post_proposal(
        wedding_id: str,
        body: ProposalCreateRequest | None = None,
        actor: StaffActor = Depends(require_host),
        cfg: Settings = Depends(get_settings),
    ):
        return stage_proposal(build_repository(cfg), cfg, wedding_id, (body.sessionId if body else "reception"))

    @app.post("/host/weddings/{wedding_id}/proposals/{proposal_id}/publish")
    def post_publish(
        wedding_id: str,
        proposal_id: str,
        body: PublishRequest | None = None,
        actor: StaffActor = Depends(require_host),
        cfg: Settings = Depends(get_settings),
    ):
        return publish_proposal(build_repository(cfg), cfg, wedding_id, proposal_id, body or PublishRequest())

    @app.post("/staff/weddings/{wedding_id}/checkins")
    def post_checkin(
        wedding_id: str,
        body: CheckinRequest,
        actor: StaffActor = Depends(require_staff),
        cfg: Settings = Depends(get_settings),
    ):
        return record_checkin(build_repository(cfg), wedding_id, actor.actor_id, body)

    @app.patch("/host/weddings/{wedding_id}/tables/{table_id}")
    def patch_table_route(
        wedding_id: str,
        table_id: str,
        body: TablePatchRequest,
        actor: StaffActor = Depends(require_host),
        cfg: Settings = Depends(get_settings),
    ):
        return patch_table(build_repository(cfg), wedding_id, table_id, body)

    # --- Notification Simulator Console (Host) ---
    @app.get("/host/weddings/{wedding_id}/notifications")
    def host_notifications(
        wedding_id: str,
        actor: StaffActor = Depends(require_host),
        cfg: Settings = Depends(get_settings),
    ):
        return {
            "provider": cfg.notification_provider,
            "externalMessagingEnabled": cfg.enable_external_messaging,
            "items": list_notifications(build_repository(cfg), wedding_id),
        }

    @app.post("/host/weddings/{wedding_id}/notifications/preview")
    def host_notification_preview(
        wedding_id: str,
        body: NotificationPreviewRequest,
        actor: StaffActor = Depends(require_host),
    ):
        return {
            "householdId": body.householdId,
            "category": body.category,
            "redactedPreview": redact_preview(f"[{body.category}] Simulated update for {body.householdId} (invite #redacted)"),
            "sideEffects": False,
        }

    @app.post("/host/weddings/{wedding_id}/notifications/{message_id}/retry")
    def host_notification_retry(
        wedding_id: str,
        message_id: str,
        actor: StaffActor = Depends(require_host),
        cfg: Settings = Depends(get_settings),
    ):
        try:
            return retry_simulated_message(build_repository(cfg), cfg, wedding_id, message_id)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail={"code": "MESSAGE_NOT_FOUND", "message": "Message not found"}) from exc

    @app.post("/host/weddings/{wedding_id}/notifications/smoke")
    def smoke_notify(
        wedding_id: str,
        body: NotificationSmokeRequest | None = None,
        actor: StaffActor = Depends(require_host),
        cfg: Settings = Depends(get_settings),
    ):
        req_body = body or NotificationSmokeRequest()
        provider = build_notification_provider(build_repository(cfg), cfg)
        res = provider.send(
            OutboundRequest(
                wedding_id=wedding_id,
                event_id=req_body.eventId,
                household_id=req_body.householdId,
                category=req_body.category,  # type: ignore[arg-type]
                severity=req_body.severity,
                redacted_preview=f"Simulated {req_body.category} for household {req_body.householdId}",
                simulate_failure=req_body.simulateFailure,
            )
        )
        return {
            "messageId": res.message_id,
            "state": res.state,
            "deduplicated": res.deduplicated,
            "provider": res.provider,
        }

    # --- Seed & Chaos Runner (Dev/Demo Restricted) ---
    class SeedRequest(BaseModel):
        reset: bool = False

    @app.post("/host/weddings/{wedding_id}/seed")
    def seed_wedding(
        wedding_id: str,
        body: SeedRequest | None = None,
        actor: StaffActor = Depends(require_host),
        cfg: Settings = Depends(get_settings),
    ):
        if cfg.app_env not in ("local", "test"):
            raise HTTPException(status_code=403, detail={"code": "FORBIDDEN", "message": "Seed endpoint disabled outside local/test"})
        try:
            return seed_demo_wedding(build_repository(cfg), wedding_id, reset=bool(body and body.reset))
        except ValueError as exc:
            raise HTTPException(status_code=400, detail={"code": "INVALID_SEED_TARGET", "message": str(exc)}) from exc

    @app.post("/host/weddings/{wedding_id}/chaos")
    def post_chaos(
        wedding_id: str,
        body: ChaosScenarioRequest,
        actor: StaffActor = Depends(require_host),
        cfg: Settings = Depends(get_settings),
    ):
        return run_chaos_scenario(build_repository(cfg), cfg, body.scenarioId, body.targetWeddingId)

    class SmokeSolveRequest(BaseModel):
        waveId: str = "W1"
        tableCapacityOverrides: dict[str, int] = Field(default_factory=dict)

    @app.post("/host/weddings/{wedding_id}/smoke-solve")
    def smoke_solve(
        wedding_id: str,
        body: SmokeSolveRequest | None = None,
        actor: StaffActor = Depends(require_host),
        cfg: Settings = Depends(get_settings),
    ):
        repo = build_repository(cfg)
        pk = wedding_pk(wedding_id)
        meta = repo.get(pk, "META")
        if not meta:
            raise HTTPException(status_code=404, detail={"code": "WEDDING_NOT_FOUND", "message": "Wedding not found"})
        raw_waves = meta.get("waves") or meta.get("waveSetup") or []
        target_wave_id = body.waveId if body else "W1"
        waves = [Wave.model_validate(w) for w in raw_waves if w.get("id") == target_wave_id]
        if not waves:
            raise HTTPException(status_code=422, detail={"code": "INVALID_WAVE", "message": "Wave not found"})
        tables = []
        overrides = body.tableCapacityOverrides if body else {}
        for row in repo.query(pk, "TABLE#"):
            row_copy = dict(row)
            row_copy.pop("PK", None)
            row_copy.pop("SK", None)
            if row_copy["id"] in overrides:
                row_copy["capacity"] = overrides[row_copy["id"]]
            row_copy["perWaveReadiness"] = {target_wave_id: bool(row_copy["perWaveReadiness"].get(target_wave_id, False))}
            tables.append(Table.model_validate(row_copy))
        households = []
        for row in repo.query(pk, "HH#"):
            row_copy = dict(row)
            row_copy.pop("PK", None)
            row_copy.pop("SK", None)
            households.append(Household.model_validate(row_copy))

        snapshot = Snapshot(waves=waves, tables=tables, households=households)
        raw_result = SolverClient(cfg).solve_smoke(snapshot)
        assignments = [Assignment.model_validate(a) for a in raw_result.get("assignments", [])]
        validation = IndependentConstraintValidator.validate_with_exceptions(snapshot, assignments) if assignments else None
        return {
            "status": raw_result.get("status"),
            "solveMillis": int(round(float(raw_result.get("solveSeconds", 0.0)) * 1000)),
            "assignments": [a.model_dump(mode="json") for a in assignments],
            "validatorErrors": validation.errors if validation else ["No feasible assignments"],
        }

    return app


app = create_app()
handler = Mangum(app)
