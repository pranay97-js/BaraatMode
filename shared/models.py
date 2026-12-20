from datetime import UTC
from typing import Annotated, Literal

from pydantic import AfterValidator, AwareDatetime, BaseModel, Field, model_validator

Id = Annotated[str, Field(pattern=r"^[A-Za-z0-9_-]{1,64}$")]
Count = Annotated[int, Field(ge=0, strict=True)]
Instant = Annotated[AwareDatetime, AfterValidator(lambda dt: dt.astimezone(UTC))]


class Record(BaseModel, extra="forbid"):
    pass


class Wave(Record):
    id: Id
    cutoff: Instant
    mealEnd: Instant
    mealStart: Instant | None = None
    freezeMinutes: Count = 60
    resetMinutes: Count = 30
    exitMinutes: Count = 0

    @model_validator(mode="after")
    def check_interval(self):
        if self.mealStart and self.mealStart > self.mealEnd:
            raise ValueError("Meal starts after its end")
        return self


class Table(Record):
    id: Id
    capacity: Count
    accessiblePositions: Count
    zone: Literal["STANDARD", "HEATED", "DRAUGHT", "EXIT_FAST", "BUFFER"]
    adjacentIds: list[Id] = []
    reserve: bool = False
    perWaveReadiness: dict[Id, bool]


class Cluster(Record):
    id: Id
    members: list[Id] = Field(min_length=1)
    wheelchairs: Count = 0
    requiresHeated: bool = False


class Departure(Record):
    members: list[Id] = Field(min_length=1)
    departure: Instant | None
    destination: str | None = None
    serviceId: Id | None = None
    transferMinutes: Count
    boardingMinutes: Count


class Itinerary(Record):
    origin: str
    serviceId: Id
    scheduledDeparture: Instant | None = None
    scheduledArrival: Instant
    etaBounds: tuple[Instant, Instant] | None
    transferMinutes: Count

    @model_validator(mode="after")
    def chronology(self):
        if self.scheduledDeparture and self.scheduledDeparture > self.scheduledArrival:
            raise ValueError("Journey ends before departure")
        return self


class Household(Record):
    id: Id
    displayLabel: str
    groupSize: Count
    itinerary: Itinerary | None
    departureSubgroups: list[Departure]
    seatingClusters: list[Cluster] = Field(min_length=1)
    confirmationStatus: Literal["CONFIRMED", "PENDING", "DECLINED"]
    consentPrefs: dict[str, bool] = {}
    isWalkIn: bool = False

    @model_validator(mode="after")
    def membership(self):
        groups = self.seatingClusters
        members = [m for c in groups for m in c.members]
        returns = [m for g in self.departureSubgroups for m in g.members]
        if len(set(members)) != self.groupSize or len(members) != self.groupSize or sorted(members) != sorted(returns):
            raise ValueError("Each traveler needs one seating cluster and one return group")
        if any(c.wheelchairs > len(c.members) for c in groups):
            raise ValueError("Invalid wheelchair count")
        if len(groups) > 1 and not self.consentPrefs.get("allowSplit"):
            raise ValueError("Split requires explicit consent")
        if self.itinerary and self.itinerary.etaBounds:
            start, end = self.itinerary.etaBounds
            if start > end:
                raise ValueError("Reversed ETA")
        return self


class Placement(Record):
    wave: Id
    table: Id


class ConflictRule(Record):
    left: Id
    right: Id
    rule: Literal["not_same_table", "not_adjacent_table"]


class Snapshot(Record):
    waves: list[Wave] = Field(min_length=1, max_length=10)
    tables: list[Table] = Field(min_length=1, max_length=250)
    households: list[Household] = Field(min_length=1, max_length=500)
    locks: dict[Id, Placement] = {}
    conflicts: list[ConflictRule] = []

    @model_validator(mode="after")
    def references(self):
        clusters = [c for h in self.households for c in h.seatingClusters]
        for rows in [self.waves, self.tables, self.households, clusters]:
            if len({r.id for r in rows}) != len(rows):
                raise ValueError("Duplicate identifier")
        waves = {w.id for w in self.waves}
        tables = {t.id for t in self.tables}
        ids = {c.id for c in clusters}
        confirmed = {c.id for h in self.households if h.confirmationStatus == "CONFIRMED"
                     for c in h.seatingClusters}
        if any(w.cutoff > w.mealEnd for w in self.waves):
            raise ValueError("Invalid sitting interval")
        for t in self.tables:
            if t.accessiblePositions > t.capacity or set(t.perWaveReadiness) != waves:
                raise ValueError("Invalid table availability")
            if not set(t.adjacentIds) <= tables - {t.id}:
                raise ValueError("Invalid adjacency")
        if not self.locks.keys() <= confirmed or any(p.wave not in waves or p.table not in tables for p in self.locks.values()):
            raise ValueError("Unknown lock target")
        for rule in self.conflicts:
            if rule.left == rule.right or not {rule.left, rule.right} <= ids:
                raise ValueError("Invalid conflict")
        return self


class Assignment(Record):
    clusterId: Id
    householdId: Id
    wave: Id | None = None
    table: Id | None = None
    status: Literal["SEATED", "UNRESOLVED"]
    reason: str | None = None

    @model_validator(mode="after")
    def outcome(self):
        if self.status == "SEATED":
            if not self.wave or not self.table:
                raise ValueError("Missing placement")
        elif self.wave or self.table or not (self.reason or "").strip():
            raise ValueError("Unresolved requires a reason and no placement")
        return self
