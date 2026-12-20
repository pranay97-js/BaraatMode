# DynamoDB Data Model & Concurrency Specification (`docs/data-model.md`)

**Storage Engine:** Amazon DynamoDB On-Demand (`PAY_PER_REQUEST`) in `ap-south-1`; local parity via DynamoDB Local (Docker) and `shared.repository.LocalDynamoRepository` (SQLite WAL).

---

## 1. Key Schema & Access Patterns

| Partition Key (`PK`) | Sort Key (`SK`) | Scope & Minimum Fields | Access Pattern |
| --- | --- | --- | --- |
| `WEDDING#<id>` | `META` | `timezone` (`Asia/Kolkata`), `sharedInputRevision` (int), `waves` (`waveSetup` legacy read-only), `fixtureClockIso`, `defaultFloorplanId` | `get(PK, "META")` |
| `WEDDING#<id>` | `FLOORPLAN#<fpId>` | Physical tables (`capacity`, `accessiblePositions`, `zone`, `adjacentIds`) | `query(PK, "FLOORPLAN#")` |
| `WEDDING#<id>` | `SESSION#<sessId>#META` | `floorplanId`, `sessionTiming`, `activePlanId`, `sessionInputRevision`, `freezeMinutes` | `get(PK, "SESSION#<id>#META")` |
| `WEDDING#<id>` | `SESSION#<sessId>#WAVE#<wId>#TABLE#<tId>` | Per-session/wave `reserve`, `readiness`, `lockedByClusterId` | `query(PK, "SESSION#<id>#WAVE#")` |
| `WEDDING#<id>` | `HH#<hhId>` | `Household` fields (`displayLabel`, `groupSize`, `itinerary`, `departureSubgroups`, `seatingClusters`, `confirmationStatus`, `consentPrefs`) | `query(PK, "HH#")` |
| `WEDDING#<id>` | `RAIL#<serviceDate>#<serviceId>` | `status`, `providerEventId`, `observedAt`, `receivedAt`, `validity`, `scheduledArrival`, `etaBounds`, `source` | `get(PK, "RAIL#<date>#<svc>")` |
| `WEDDING#<id>` | `SESSION#<sessId>#CHECKIN#<hhId>` | `status` (`AT_VENUE\|SEATED\|WALK_IN`), `actor`, `checkedInAt`, `requestId`, `groupSize` | `query(PK, "SESSION#<id>#CHECKIN#")` |
| `WEDDING#<id>` | `SESSION#<sessId>#PLAN#<propId>#META` | `basePlanId`, `baseSessionRevision`, `baseSharedRevision`, `status`, `validUntil`, `validatorOutput`, `expectedAssignmentCount`, `solveMillis` | `get(PK, ...)` |
| `WEDDING#<id>` | `SESSION#<sessId>#PLAN#<propId>#ASSIGN#<cId>` | `householdId`, `wave`, `table`, `status`, `reason` | `query(PK, "...#ASSIGN#")` |
| `WEDDING#<id>` | `INVITE#<inviteId>` | `householdId`, `tokenDigest`, `expiry`, `revoked`, `createdAt` | O(1) lookup for `DELETE /invites/{inviteId}` |
| `INVITE#<tokenDigest>` | `META` | `weddingId`, `householdId`, `inviteId`, `expiry`, `revoked` | O(1) guest token auth |
| `WEDDING#<id>` | `LEDGER#<hhOrTrv>#<cat>#<bucket>` | `severity`, `createdAt`, `state`, `attemptNumber`, `errorCode`, `cooldownUntil` | Conditional create (`create_only=True`) dedup |
| `WEDDING#<id>` | `OUTBOX#PUB#<sessId>#<propId>` | `sessionId`, `proposalId`, `status` (`PENDING\|DRAINED`), `attemptCount`, `createdAt` | Atomic `create_only=True` in `publish`; idempotent drain |
| `WEDDING#<id>` | `MSG#<ts>#<msgId>` | Simulated/queued outbound preview (no raw invite fragment) | `query(PK, "MSG#")` |
| `WEDDING#<id>` | `AUDIT#<ts>#<eventId>` | `actorId`, `role`, `action`, `revision`, `requestId` (redacted) | Immutable audit trail |

---

## 2. Example Records: Before & After a Gate Collision (`409`)

### Step A — Staged Proposal (`17:12:00 IST`)
- `WEDDING#demo / META`: `{ "sharedInputRevision": 4 }`
- `WEDDING#demo / SESSION#reception#META`: `{ "activePlanId": "p1", "sessionInputRevision": 7 }`
- `WEDDING#demo / SESSION#reception#PLAN#p2#META`:
  ```json
  {
    "PK": "WEDDING#demo",
    "SK": "SESSION#reception#PLAN#p2#META",
    "basePlanId": "p1",
    "baseSessionRevision": 7,
    "baseSharedRevision": 4,
    "status": "READY",
    "validUntil": "2026-12-19T11:52:00Z",
    "expectedAssignmentCount": 12
  }
  ```

### Step B — Concurrent Gate Walk-In (`17:12:30 IST`, Before Host Approves `p2`)
- Usher calls `POST /staff/weddings/demo/checkins` (`requestId="req-walkin-99"`).
- `API Lambda` executes atomic 2-item `transact()`:
  1. `Write(CHECKIN#walkin-1, create_only=True)`
  2. `Write(SESSION#reception#META with sessionInputRevision=8, expected={"activePlanId": "p1", "sessionInputRevision": 7})` *(Guards `activePlanId` as well as `sessionInputRevision` so replacing the full session record cannot revert a racing publish.)*

### Step C — Host Clicks Approve `p2` (`17:12:45 IST`) -> Atomic 4-Item Publish (`HTTP 409` on Either Conflict)
- `API Lambda` verifies `wall_now() <= validUntil` (returning `HTTP 422` if expired), then executes an atomic **4-item** `transact()`:
  1. **Shared revision guard (`WEDDING#demo / META`):** `ConditionCheck` (`condition_only=True` in Phase 03 `shared.repository.Write`, or guarded `Write(meta_item, expected={"sharedInputRevision": 4})` using current `Write`) asserting `sharedInputRevision == 4`.
  2. `Write(SESSION#reception#META with activePlanId="p2", expected={"activePlanId": "p1", "sessionInputRevision": 7})`
  3. `Write(SESSION#reception#PLAN#p2#META with status="PUBLISHED", expected={"status": "READY"})`
  4. `Write(WEDDING#demo / OUTBOX#PUB#reception#p2 with status="PENDING", create_only=True)`
- **Conflict Case 1 (Gate Walk-In `7 -> 8`):** Item 2 fails `sessionInputRevision == 7` -> `Conflict` -> **`HTTP 409`**.
- **Conflict Case 2 (Shared Input Change `4 -> 5`, e.g., RSVP/Replay):** Item 1 fails `sharedInputRevision == 4` -> `Conflict` -> **`HTTP 409`**.
- **State Preserved on Either `409`:** `activePlanId` remains `"p1"`, `CHECKIN#walkin-1` (if any) persists, `p2` stays `READY`, and **zero** `OUTBOX#` or `LEDGER#` events are created.
- **Success Case (`200`):** All 4 items commit atomically, creating **exactly 1** `OUTBOX#PUB#reception#p2` item drained idempotently by `NotificationService` (re-drains are safe via `create_only=True` ledger keys).

---

## 3. Consistency & Failure Protections

1. **Failed Staging Prevention:** `batch_put` writes `PLAN#<id>#ASSIGN#*` items first; if any chunk fails after retries, `PLAN#<id>#META` never transitions from `STAGING` to `READY`, so `publish` rejects it (`422`).
2. **Expired Proposal Rejection:** Immediately before `transact()`, `publish` checks `wall_now() <= validUntil` (plus wave freeze/freshness bounds) and rejects expired proposals with `422`.
3. **Physical Table Cross-Session Protection:** When two sessions have overlapping time windows on the same `floorplanId`, table assignment writes verify/lock a conditional occupancy slot `FLOORPLAN#<fpId>#OCCUPANCY#<tableId>#<windowBucket>` so one physical table cannot be double-booked across sessions.
4. **Preventing Stale Proposals From Generating Alerts:** Publication notifications are emitted solely via `OUTBOX#PUB#<sessId>#<propId>` (`create_only=True`) inside the same 4-item `publish` `transact()`. On any `409` conflict (gate check-in OR shared revision bump) or `422` expiry/validation failure, the transaction aborts with **zero** outbox or notification records. Idempotent outbox drain (`PENDING -> DRAINED`) ensures safe retries with at most 1 notification per recipient/category.

---

## 4. Notification Provider Matrix & Parser Interface

### 4.1 Notification Providers (`NOTIFICATION_PROVIDER=simulator`, `ENABLE_EXTERNAL_MESSAGING=false`)
| Class | Status in P0 | Behavior |
| --- | --- | --- |
| `SimulatorProvider` | **Executable (Default)** | Writes `MSG#` & `LEDGER#` (`SIMULATED`, `FAILED`, `QUEUED`, `SUPPRESSED`); supports failure injection & retry under same ID |
| `SnsSmsProvider` | Contract Only (`P2`) | Refuses execution while `ENABLE_EXTERNAL_MESSAGING=false`; defines DLT `EntityId`/`TemplateId` boundary |
| `WhatsAppProvider` | Contract Only (`P2`) | Refuses execution while `ENABLE_EXTERNAL_MESSAGING=false`; defines approved template boundary |

### 4.2 P1 Deterministic Parser Interface (`ITravelParser`)
- `parse(raw_text: str) -> ParsedItineraryResponse`: returns `fields` (`value`, `confidence` `0..1`, `sourceSpan`), `ambiguousFields[]`, and `requiresConfirmation = True`. Never mutates RSVP state directly.
