# Baraat Mode

**Fog-Aware Round-Trip Travel & Shaadi Seating Sync**

> **Live Application:** [https://baraatmode-demo.amplify.app/](https://baraatmode-demo.amplify.app/) *(deployed in `ap-south-1`; subject to final live E2E verification)*  
> **Demo Video (3 min):** Recording in progress (link will be added upon publication)

---

## The Problem

North Indian winter weddings face sudden **dense fog delays** across trains, flights, and highways. When a family's inbound train slips by 90 minutes:
- Naive spreadsheet reshuffles break **wheelchair accessibility**, separate **nuclear families**, or violate **interpersonal conflict rules**.
- Guests who arrive late for Wave 1 dinner may still have **early-morning return trains**, turning a late dinner into a missed departure.
- Asking elderly relatives or traveling guests to download an app or create accounts fails at the venue gate.

## The Solution

**Baraat Mode** turns **simulated fog replay events and guest-entered itineraries** into **constraint-safe seating & catering decisions** without requiring any guest app or login:

1. **Zero-App Guest `#fragment` Magic Links:** Guests open a single link (`/g#...`); the token is stripped from the browser URL bar, hashed (`INVITE#<tokenDigest>`), and scoped strictly to their household with `Cache-Control: no-store` and `Referrer-Policy: no-referrer`.
2. **Deterministic OR-Tools CP-SAT Seating Engine:** Solves Wave 1 / Wave 2 seating within a **2.0s budget**, protecting nuclear family atomicity, wheelchair-accessible & heated zones, interpersonal conflict edges (`not_same_table`, `not_adjacent_table`), 10% contiguous fog buffers, and booked return-departure deadlines.
3. **Two-Step Stage & Atomic Publish (`409` Guard):** Proposals are validated by an **Independent Constraint Validator** before staging and committed via DynamoDB `TransactWriteItems` checking `activePlanId`, `sharedInputRevision`, and `sessionInputRevision`—returning **HTTP `409 Conflict`** if a concurrent gate check-in or RSVP arrives mid-review.

---

## Key Working Features

- **Host Command Center & Interactive Hall Floorplan:** Live SVG floorplan with Wave 1 / Wave 2 switching, heated/accessible/buffer zones, table readiness toggles, conflict management, and synchronized Before/After proposal comparison.
- **4-Scenario Chaos & Fog Replay Engine:** Deterministic replay of *Winter Fog Delay* (canonical 17:10 shift flagging a 10-minute return-deadline conflict), *Stale Rail Telemetry*, *No Feasible Seating*, and *Gate Check-In Collision (`409`)*.
- **Mobile-First Gate Check-In:** Idempotent (`requestId`) check-in and walk-in registration for Ushers with strict RBAC isolation (Ushers cannot publish plans, issue invites, or view host-only conflict reasons).
- **Zero-App Guest Dashboard:** 5-step round-trip RSVP (supporting asymmetric family return groups and separate-seating consent), live 15-second polled Dinner Pass, and personal travel/alert timeline.
- **Outbound Notification Simulator & Ledger:** Full 8-category notification ledger with 90-minute cooldown deduplication and permanent `Simulation mode · No external messages sent` guardrail (`ENABLE_EXTERNAL_MESSAGING=false`).

---

## Technical Differentiators

1. **Solver Isolation & Independent Verification:** `solver/` runs OR-Tools CP-SAT in an ECR container Lambda with **zero DynamoDB write permissions** (`AWSLambdaBasicExecutionRole` only). Every solver output must pass `shared/validator.py` inside `api/` before staging or publishing.
2. **Dual-Clock Separation:** Keeps the **demo fixture clock** (dinner wave cutoffs and rail freshness) strictly separate from the **real server wall clock** (Cognito JWT & invite token expiry).
3. **Local-First, Dual-Adapter Storage:** Identical transaction & condition-expression semantics across **DynamoDB**, **DynamoDB Local**, and a zero-Docker **SQLite `LocalDynamoRepository`** so the full suite runs on any laptop.
4. **Immutable CloudFormation Change-Set Pipeline:** `infra/scripts/deploy.ps1` pins `SolverFunction` to an immutable `@sha256:` ECR digest, inspects `--template-stage Original`, binds `-Execute` to `.local/approved-deploy-plan.json` hashes, and waits for `CREATE_COMPLETE` / `UPDATE_COMPLETE`.

---

## AWS Architecture (`ap-south-1` Mumbai)

```mermaid
flowchart LR
    Guest["Guest Browser<br/>(/g#fragment)"] -->|Static SPA Assets| Amplify["AWS Amplify Hosting<br/>React + TypeScript SPA"]
    Staff["Host / Usher Browser<br/>(/auth PKCE S256)"] -->|Static SPA Assets| Amplify
    Staff -->|OAuth2 Code + PKCE| Cognito["Amazon Cognito<br/>StaffUserPool (Host/Usher)"]
    Staff -->|HTTPS + Cognito JWT| HttpApi["Amazon API Gateway<br/>HTTP API v2 (25 req/s)"]
    Guest -->|HTTPS + Bearer Token| HttpApi
    Cognito -.->|JWT Authorizer| HttpApi
    HttpApi --> ApiFn["AWS Lambda: ApiFunction<br/>Python 3.12 · FastAPI + Mangum<br/>Independent Validator"]
    ApiFn -->|Invoke| SolverFn["AWS Lambda: SolverFunction<br/>ECR Container · OR-Tools CP-SAT<br/>Zero DB Permissions"]
    ECR["Amazon ECR<br/>Immutable @sha256 Image"] -.->|ImageUri| SolverFn
    ApiFn -->|TransactWriteItems + OCC| DDB[("Amazon DynamoDB<br/>BaraatModeTable (On-Demand)")]
    ApiFn --> CW["Amazon CloudWatch<br/>7-Day Logs + 4 Alarms"]
    HttpApi --> CW
    SolverFn --> CW
```

### AWS Services Used (`infra/template.yaml`)
- **AWS Amplify Hosting:** Static React/TypeScript SPA hosting with SPA `200 (Rewrite)` routing.
- **Amazon API Gateway (HTTP API v2):** `CognitoStaffAuthorizer`, CORS origin lock, `25 req/s` throttling (`50` burst).
- **AWS Lambda (`ApiFunction` & `SolverFunction`):** Python 3.12 FastAPI/Mangum API + isolated ECR container OR-Tools CP-SAT solver.
- **Amazon ECR:** Immutable (`IMMUTABLE` tags, `@sha256:` digest-pinned) container repository for `SolverFunction`.
- **Amazon DynamoDB:** Single-table `BaraatModeTable` (`PK`/`SK`, `PAY_PER_REQUEST` On-Demand).
- **Amazon Cognito:** `StaffUserPool` (`AllowAdminCreateUserOnly: true`), `Host`/`Usher` groups, PKCE `S256` SPA client, Hosted UI domain.
- **Amazon CloudWatch:** 7-day log retention (`ApiLogGroup`, `SolverLogGroup`) and 4 alarms (`HttpApi5xxAlarm`, `ApiLambdaErrorsAlarm`, `SolverErrorsAlarm`, `SolverDurationAlarm`).

---

## Technology Stack

| Layer | Technology |
|---|---|
| **Frontend** | React 19, TypeScript, Vite, Tailwind CSS, React Router 7 |
| **API & Domain** | Python 3.12, FastAPI, Mangum, Pydantic v2, Boto3 |
| **Optimization** | Google OR-Tools CP-SAT + Independent Constraint Validator |
| **Database** | Amazon DynamoDB (Cloud) / DynamoDB Local / SQLite `LocalDynamoRepository` |
| **Auth & Security** | Amazon Cognito PKCE (`S256`), 256-bit `#fragment` invite digests, CSP & `no-store` headers |
| **IaC & Testing** | AWS SAM (`infra/template.yaml`), Docker, pytest, Playwright |

---

## Screenshots

| Entry Experience (Desktop) | Interactive Hall Floorplan (Desktop) |
|---|---|
| ![Baraat Mode Entry](docs/screenshots/entry-desktop.png) | ![Host Hall Floorplan](docs/screenshots/host-hall-desktop.png) |

| Host Command Center (Tablet) | Gate Check-In (Mobile 360px) |
|---|---|
| ![Host Tablet View](docs/screenshots/host-tablet.png) | ![Mobile Gate Check-In](docs/screenshots/gate-mobile-360.png) |

---

## Local Setup Instructions

### 1. Terminal 1 — Python Backend & Solver (`.venv`)
```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r tests/solver/requirements.txt -r api/requirements.txt
.\.venv\Scripts\python.exe -m api.seed --wedding-id demo
.\.venv\Scripts\python.exe -m uvicorn api.app:app --reload --port 8000
```

### 2. Terminal 2 — Frontend (`web/`)
```powershell
npm.cmd --prefix web ci
npm.cmd --prefix web run dev
```
Open `http://localhost:5173` and visit `/auth` (staff sign-in), `/host`, `/gate`, or generate a guest invite link (`/g#...`).

### 3. Run Verification Suites
```powershell
# Backend, Solver, Security, QA & Deployment Prep Tests
.\.venv\Scripts\python.exe -B -m pytest -p no:cacheprovider -v --tb=short tests/api tests/solver

# Frontend TypeScript Check & Build
npm.cmd --prefix web run lint
npm.cmd --prefix web run build
```

---

## Verified Test & Benchmark Results

- **Backend, Solver, Security & QA (`pytest tests/api tests/solver`):**
  - **73 passed, 0 skipped** with DynamoDB Local enabled (verified in Phase 07A sign-off).
  - **67 passed, 6 skipped** in zero-Docker SQLite mode after the final `infra/scripts/deploy.ps1` patch (`6` DynamoDB Local cases skipped when `TRACK_A_DDB_PORT` is unset).
- **Playwright E2E (`e2e/`):**
  - Cognito PKCE flow (`e2e/pkce.spec.ts`): **1 passed**.
  - Full Host / Gate / Guest / `409` Replay / Responsive (`e2e/baraat-mode.spec.ts`): **3 passed**.
- **OR-Tools CP-SAT Solver Benchmarks (`n = 10` warm-start runs, `seed=42`, `workers=1`, `2.0s` budget):**
  - **12 Households (48 guests):** median `1.85 ms`, p95 `2.18 ms`, `10/10 OPTIMAL`, `0` validator errors.
  - **100 Households (400 guests):** median `11.00 ms`, p95 `12.29 ms`, `10/10 OPTIMAL`, `400/400` seated, `0` moves, `0` validator errors.

---

## Honest Limitations

- **External Messaging Disabled:** `NOTIFICATION_PROVIDER=simulator` and `ENABLE_EXTERNAL_MESSAGING=false` are enforced; no live SMS or WhatsApp messages are sent (TRAI DLT / Meta approval out of hackathon scope).
- **Simulated Travel Telemetry:** Fog disruptions use deterministic allowlisted replay fixtures rather than paid live Indian Railways/flight APIs.
- **Demo Scope:** Seeded demo data is synthetic (`weddingId=demo`); multi-session extensions beyond the core Reception Dinner flow and deterministic P1 Smart Intake Parser enhancements remain documented on the roadmap.

## Learning & Growth

- Separating **CP-SAT optimization** (zero DB permissions) from **Independent Constraint Validation** and **DynamoDB `TransactWriteItems` (`409` OCC)** prevents race conditions between background solves and live gate check-ins.
- Testing Windows PowerShell `5.1` + AWS SAM CLI `1.175.0` + Amplify manual `.zip` deployments surfaced real cross-platform edges (backslash ZIP entries, `2>&1` `NativeCommandError`, `--template-stage Original`, and `--image-repositories`) that are now covered by automated regression tests.
