"""API Pydantic v2 request and response models aligned with docs/openapi.yaml."""
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from shared.models import Cluster, ConflictRule, Departure, Itinerary


class InviteCreateRequest(BaseModel):
    householdId: str = Field(pattern=r"^[A-Za-z0-9_-]{1,64}$")
    expiresInHours: int = Field(default=168, ge=1, le=720)


class GuestRsvpRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expectedRevision: int = Field(ge=0)
    confirmationStatus: Literal["CONFIRMED", "PENDING", "DECLINED"]
    groupSize: int = Field(ge=1)
    itinerary: Itinerary | None = None
    departureSubgroups: list[Departure] = Field(min_length=1)
    seatingClusters: list[Cluster] = Field(min_length=1)
    consentPrefs: dict[str, bool] = Field(default_factory=dict)


class ReplayRequest(BaseModel):
    fixtureEventId: str = Field(min_length=1, max_length=128)
    sessionId: str = Field(default="reception", pattern=r"^[A-Za-z0-9_-]{1,64}$")


class ProposalCreateRequest(BaseModel):
    sessionId: str = Field(default="reception", pattern=r"^[A-Za-z0-9_-]{1,64}$")


class PublishRequest(BaseModel):
    sessionId: str = Field(default="reception", pattern=r"^[A-Za-z0-9_-]{1,64}$")
    acknowledgeUnresolved: bool = False


class CheckinRequest(BaseModel):
    requestId: str = Field(min_length=8, max_length=128)
    sessionId: str = Field(default="reception", pattern=r"^[A-Za-z0-9_-]{1,64}$")
    mode: Literal["HOUSEHOLD", "WALK_IN"]
    householdId: str | None = Field(default=None, pattern=r"^[A-Za-z0-9_-]{1,64}$")
    displayLabel: str | None = Field(default=None, min_length=1, max_length=120)
    groupSize: int | None = Field(default=None, ge=1, le=20)
    wheelchairs: int = Field(default=0, ge=0, le=10)
    requiresHeated: bool = False


class TablePatchRequest(BaseModel):
    sessionId: str = Field(default="reception", pattern=r"^[A-Za-z0-9_-]{1,64}$")
    reserve: bool | None = None
    perWaveReadiness: dict[str, bool] | None = None


class NotificationPreviewRequest(BaseModel):
    householdId: str = Field(pattern=r"^[A-Za-z0-9_-]{1,64}$")
    category: Literal[
        "WEDDING_INVITATION",
        "RSVP_CONFIRMATION",
        "TRAVEL_DISRUPTION",
        "DINNER_WAVE_REASSIGNMENT",
        "TABLE_ASSIGNMENT",
        "DEPARTURE_REMINDER",
        "RETURN_DISRUPTION",
        "CANCELLATION_INTERVENTION",
    ]


class NotificationSmokeRequest(BaseModel):
    eventId: str = "smoke-event-1"
    householdId: str = "H1"
    category: str = "TABLE_ASSIGNMENT"
    severity: Literal["info", "warning", "urgent"] = "info"
    simulateFailure: bool = False


class ChaosScenarioRequest(BaseModel):
    scenarioId: Literal[
        "late-train-2215",
        "late-train-2245",
        "stale-telemetry-90m",
        "no-feasible-seats",
        "gate-checkin-collision",
    ]
    targetWeddingId: str | None = Field(default=None, pattern=r"^demo-[A-Za-z0-9_-]{1,58}$")
    extra: dict[str, Any] = Field(default_factory=dict)


class ConflictsUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    sessionId: str = "reception"
    conflicts: list[ConflictRule]
