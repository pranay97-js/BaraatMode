"""NotificationLedger, Outbox Drain, Cooldown/Escalation, Retry, and Provider Boundaries."""
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Literal, Protocol
from uuid import uuid4

from api.config import Settings
from shared.clocks import wall_now
from shared.repository import Conflict, Write, wedding_pk

NotificationCategory = Literal[
    "WEDDING_INVITATION",
    "RSVP_CONFIRMATION",
    "TRAVEL_DISRUPTION",
    "DINNER_WAVE_REASSIGNMENT",
    "TABLE_ASSIGNMENT",
    "DEPARTURE_REMINDER",
    "RETURN_DISRUPTION",
    "CANCELLATION_INTERVENTION",
]
NotificationSeverity = Literal["info", "warning", "urgent"]
DeliveryState = Literal["QUEUED", "SIMULATED", "FAILED", "SUPPRESSED", "PROVIDER_ACCEPTED", "DELIVERED"]

SEVERITY_RANK = {"info": 1, "warning": 2, "urgent": 3}


class ExternalMessagingDisabledError(RuntimeError):
    """Raised when an external provider is called while ENABLE_EXTERNAL_MESSAGING=false."""


@dataclass(frozen=True)
class OutboundRequest:
    wedding_id: str
    event_id: str
    household_id: str
    category: NotificationCategory
    severity: NotificationSeverity
    redacted_preview: str
    leg: str = "INBOUND"
    issue: str = "GENERAL"
    simulate_failure: bool = False
    clock_now: datetime | None = None


@dataclass(frozen=True)
class DispatchResult:
    message_id: str
    state: DeliveryState
    deduplicated: bool
    provider: str
    attempt_number: int = 1


def redact_preview(text: str) -> str:
    """Ensure raw invite fragments or bearer tokens never appear in stored previews or logs."""
    if "#" in text:
        prefix, _, _ = text.partition("#")
        return f"{prefix}#[REDACTED]"
    return text


class NotificationProvider(Protocol):
    def send(self, req: OutboundRequest) -> DispatchResult: ...


class SimulatorProvider:
    """Executable P0 notification simulator with ledger dedup, 90m cooldown, escalation bypass & retry."""

    def __init__(self, repo, settings: Settings):
        if settings.notification_provider != "simulator" or settings.enable_external_messaging:
            raise ExternalMessagingDisabledError("SimulatorProvider requires simulator mode with external disabled")
        self.repo = repo
        self.settings = settings

    def send(self, req: OutboundRequest) -> DispatchResult:
        if "#" in req.redacted_preview:
            raise ValueError("Raw fragment tokens must be redacted from stored previews")
        now_dt = req.clock_now or wall_now()
        now_iso = now_dt.isoformat()
        pk = wedding_pk(req.wedding_id)

        # 1. Exact event deduplication key (PRD: wedding, event ID, recipient, category)
        ledger_sk = f"LEDGER#{req.wedding_id}#{req.event_id}#{req.household_id}#{req.category}"
        # 2. Active cooldown key per recipient + leg + issue (90m default; escalation/cancellation bypasses)
        cooldown_sk = f"COOLDOWN#{req.household_id}#{req.leg}#{req.issue}"
        cooldown_until = (now_dt + timedelta(minutes=self.settings.notification_default_cooldown_minutes)).isoformat()

        for _ in range(6):
            existing_cooldown = self.repo.get(pk, cooldown_sk)
            cooldown_suppressed = False
            if existing_cooldown:
                until = datetime.fromisoformat(existing_cooldown["cooldownUntil"])
                prev_rank = SEVERITY_RANK.get(existing_cooldown.get("severity", "info"), 1)
                new_rank = SEVERITY_RANK.get(req.severity, 1)
                is_escalation = new_rank > prev_rank or req.category == "CANCELLATION_INTERVENTION"
                if now_dt < until and not is_escalation:
                    cooldown_suppressed = True

            msg_id = f"msg-{uuid4().hex[:12]}"
            state: DeliveryState = "SUPPRESSED" if cooldown_suppressed else ("FAILED" if req.simulate_failure else "SIMULATED")
            msg_sk = f"MSG#{now_iso}#{msg_id}"

            ledger_item = {
                "PK": pk,
                "SK": ledger_sk,
                "eventId": req.event_id,
                "householdId": req.household_id,
                "category": req.category,
                "severity": req.severity,
                "state": state,
                "attemptNumber": 1,
                "errorCode": "SIMULATED_FAILURE" if state == "FAILED" else None,
                "messageId": msg_id,
                "createdAt": now_iso,
            }
            msg_item = {
                "PK": pk,
                "SK": msg_sk,
                "messageId": msg_id,
                "eventId": req.event_id,
                "householdId": req.household_id,
                "category": req.category,
                "severity": req.severity,
                "state": state,
                "attemptNumber": 1,
                "errorCode": "SIMULATED_FAILURE" if state == "FAILED" else None,
                "redactedPreview": redact_preview(req.redacted_preview),
                "createdAt": now_iso,
            }
            writes = [Write(ledger_item, create_only=True), Write(msg_item, create_only=True)]
            if not cooldown_suppressed:
                if existing_cooldown is None:
                    writes.append(
                        Write(
                            {
                                "PK": pk,
                                "SK": cooldown_sk,
                                "householdId": req.household_id,
                                "leg": req.leg,
                                "issue": req.issue,
                                "severity": req.severity,
                                "cooldownUntil": cooldown_until,
                                "version": 1,
                            },
                            create_only=True,
                        )
                    )
                else:
                    prev_ver = existing_cooldown.get("version")
                    expected = {"version": prev_ver} if prev_ver is not None else {"cooldownUntil": existing_cooldown["cooldownUntil"]}
                    writes.append(
                        Write(
                            {
                                "PK": pk,
                                "SK": cooldown_sk,
                                "householdId": req.household_id,
                                "leg": req.leg,
                                "issue": req.issue,
                                "severity": req.severity,
                                "cooldownUntil": cooldown_until,
                                "version": (int(prev_ver) + 1) if prev_ver is not None else 2,
                            },
                            expected=expected,
                        )
                    )
            try:
                self.repo.transact(writes)
                return DispatchResult(message_id=msg_id, state=state, deduplicated=cooldown_suppressed, provider="simulator")
            except Conflict:
                existing_ledger = self.repo.get(pk, ledger_sk)
                if existing_ledger is not None:
                    return DispatchResult(
                        message_id=existing_ledger.get("messageId", msg_id),
                        state="SUPPRESSED",
                        deduplicated=True,
                        provider="simulator",
                    )
                # Cooldown race lost to another concurrent event: retry with fresh COOLDOWN# state
                continue

        raise Conflict("Exceeded cooldown contention retries")


def retry_simulated_message(repo, settings: Settings, wedding_id: str, message_id: str) -> dict:
    """Retry a FAILED simulated notification under the same messageId, retaining attempt history."""
    if settings.notification_provider != "simulator" or settings.enable_external_messaging:
        raise ExternalMessagingDisabledError("Retry is restricted to SimulatorProvider")
    pk = wedding_pk(wedding_id)
    msgs = repo.query(pk, "MSG#")
    target = next((m for m in msgs if m.get("messageId") == message_id), None)
    if not target:
        raise KeyError("Message not found")
    if target.get("state") != "FAILED":
        return target

    now_iso = wall_now().isoformat()
    next_attempt = int(target.get("attemptNumber", 1)) + 1
    history = list(target.get("attemptHistory") or [{"attempt": 1, "state": "FAILED", "at": target["createdAt"]}])
    history.append({"attempt": next_attempt, "state": "SIMULATED", "at": now_iso})

    updated_msg = {
        **target,
        "state": "SIMULATED",
        "attemptNumber": next_attempt,
        "errorCode": None,
        "attemptHistory": history,
        "updatedAt": now_iso,
    }
    ledger_sk = f"LEDGER#{wedding_id}#{target.get('eventId', message_id)}#{target['householdId']}#{target['category']}"
    ledger = repo.get(pk, ledger_sk)
    writes = [Write(updated_msg, expected={"attemptNumber": target["attemptNumber"], "state": "FAILED"})]
    if ledger:
        writes.append(
            Write(
                {**ledger, "state": "SIMULATED", "attemptNumber": next_attempt, "errorCode": None, "updatedAt": now_iso},
                expected={"attemptNumber": ledger["attemptNumber"]},
            )
        )
    repo.transact(writes)
    return updated_msg


def list_notifications(repo, wedding_id: str, household_id: str | None = None) -> list[dict]:
    pk = wedding_pk(wedding_id)
    items = repo.query(pk, "MSG#")
    if household_id is not None:
        items = [m for m in items if m.get("householdId") == household_id]
    items.sort(key=lambda m: m.get("createdAt", ""), reverse=True)
    return items


class SnsSmsProvider:
    """Contract-only AWS SNS SMS provider boundary (P2)."""

    def __init__(self, settings: Settings):
        self.settings = settings

    def send(self, req: OutboundRequest) -> DispatchResult:
        if not self.settings.enable_external_messaging:
            raise ExternalMessagingDisabledError("SnsSmsProvider is disabled when ENABLE_EXTERNAL_MESSAGING=false")
        raise NotImplementedError("Live SNS SMS delivery is deferred to P2")


class WhatsAppProvider:
    """Contract-only Meta WhatsApp Cloud API provider boundary (P2)."""

    def __init__(self, settings: Settings):
        self.settings = settings

    def send(self, req: OutboundRequest) -> DispatchResult:
        if not self.settings.enable_external_messaging:
            raise ExternalMessagingDisabledError("WhatsAppProvider is disabled when ENABLE_EXTERNAL_MESSAGING=false")
        raise NotImplementedError("Live WhatsApp delivery is deferred to P2")


def build_notification_provider(repo, settings: Settings) -> NotificationProvider:
    if settings.notification_provider == "simulator" and not settings.enable_external_messaging:
        return SimulatorProvider(repo, settings)
    raise ExternalMessagingDisabledError("Only SimulatorProvider is executable in this release")
