# Baraat Mode

**Fog-Aware Round-Trip Travel & Shaadi Seating Sync**

> **Live Application:** [https://baraatmode-demo.amplify.app/](https://baraatmode-demo.amplify.app/) *(subject to final live E2E verification)*  
> **API Contract:** [docs/openapi.yaml](docs/openapi.yaml) | **DynamoDB Schema:** [docs/data-model.md](docs/data-model.md)

---

## Problem

Winter fog routinely delays trains, flights, and highway arrivals during multi-day weddings. When a family's inbound arrival slips by 90 minutes:
- Manual spreadsheet reshuffles break **wheelchair accessibility**, split **nuclear families**, or violate **interpersonal conflict rules**.
- Moving late arrivals into a second dinner wave without checking their **booked return departure** causes missed morning trains or flights.
- Requiring elderly relatives or traveling guests to install an app or create accounts fails at the venue gate.

## Solution

**Baraat Mode** connects arrival/departure timestamps directly to a constraint-safe seating optimizer and atomic booking state, with zero guest app installation:

1. **Zero-App Guest `#fragment` Links:** Guests open a single link (`/g#...`). The browser strips the token from the URL bar, sends an `Authorization: Bearer` header, and the backend stores only a SHA-256 `INVITE#<tokenDigest>` with `Cache-Control: no-store` and `Referrer-Policy: no-referrer`.
2. **Deterministic OR-Tools CP-SAT Solver:** Solves Wave 1 / Wave 2 seating inside a `2.0s` budget while enforcing nuclear family atomicity, wheelchair-accessible and heated zones, conflict edges (`not_same_table`, `not_adjacent_table`), 10% contiguous fog buffer tables, and booked return-departure cutoffs.
3. **Two-Step Stage & Atomic Publish (`409` Guard):** Every solver output is checked by an independent constraint validator (`shared/validator.py`) before staging, then published via DynamoDB `TransactWriteItems` verifying `activePlanId`, `sharedInputRevision`, and `sessionInputRevision`. Any concurrent gate check-in or RSVP bumps the revision and rejects stale publishes with **HTTP `409 Conflict`**.

---

## Whole Project Architecture

Baraat Mode separates the **React SPA (`web/`)**, **stateless API & validation (`api/`)**, **isolated CP-SAT optimizer (`solver/`)**, and **dual-adapter storage (`shared/`)** so identical business logic runs locally on SQLite/DynamoDB Local and in AWS Lambda:

```mermaid
flowchart TB
    subgraph Client["Frontend SPA (web/ · React 19 + TypeScript + Tailwind)"]
        Entry["Entry & Staff Auth (/auth · Cognito PKCE S256)"]
        HostUI["Host Command Center (/host · Floorplan, Proposals, Replay, Ledger)"]
        GateUI["Gate Check-In (/gate · Idempotent Usher Flow)"]
        GuestUI["Guest Dashboard (/g#fragment · 5-Step RSVP & 15s Dinner Pass)"]
    end

    subgraph API["API & Validation Layer (api/ · FastAPI + Mangum)"]
        Auth["RBAC & Token Digest Auth (Host / Usher / Guest)"]
        Services["2-Step Stage & Publish + Fog Replay + Notification Simulator"]
        Validator["Independent Constraint Validator (shared/validator.py)"]
    end

    subgraph Solver["Isolated Optimization Engine (solver/ · OR-Tools CP-SAT)"]
        CPSAT["Tier 1–3 Constraint Model (2.0s Budget · Zero DB Permissions)"]
    end

    subgraph Data["Shared Contracts & Persistence (shared/ + fixtures/)"]
        Models["Pydantic v2 Models + Dual Clocks (Fixture vs. Wall Clock)"]
        Repo["DynamoRepository (AWS) / LocalDynamoRepository (SQLite WAL)"]
        Seed["Synthetic Fixtures (12-HH Demo, Page 12 Fog, 400-Guest Benchmark)"]
    end

    Entry & HostUI & GateUI & GuestUI -->|HTTPS + Bearer / JWT| Auth
    Auth --> Services
    Services -->|Bounded JSON Snapshot| CPSAT
    CPSAT -->|Candidate Plan| Validator
    Validator -->|Verified Plan| Services
    Services -->|TransactWriteItems + OCC| Repo
    Models --- Services
    Models --- CPSAT
    Seed --> Repo
```

### Repository Structure

```text
BaraatMode/
├── web/            # React 19 + TypeScript + Vite + Tailwind SPA (Host, Gate, Guest, Replay)
├── api/            # FastAPI + Mangum handlers, RBAC, 409 OCC publish, Notification Simulator
├── solver/         # Isolated OR-Tools CP-SAT Lambda container (zero database permissions)
├── shared/         # Pydantic v2 schemas, dual clocks, travel rules, Independent Validator, Dynamo/SQLite repo
├── fixtures/       # 12-household demo wedding, Page 12 fog scenario, 400-person benchmark generator
├── infra/          # AWS SAM template.yaml, PowerShell change-set deploy script, Cognito bootstrap
├── tests/          # pytest suites covering solver contracts, API workflows, concurrency, security & deploy checks
├── e2e/            # Playwright specs for Host, Gate, Guest isolation & Cognito PKCE flow
└── docs/           # OpenAPI 3.1 contract (openapi.yaml), DynamoDB schema (data-model.md), screenshots
```

---

## AWS Serverless Architecture (`ap-south-1`)

```mermaid
flowchart LR
    Guest["Guest Browser<br/>(/g#fragment)"] -->|Static SPA Assets| Amplify["AWS Amplify Hosting<br/>Static SPA + 200 Rewrite"]
    Staff["Host / Usher Browser<br/>(/auth PKCE S256)"] -->|Static SPA Assets| Amplify
    Staff -->|OAuth2 Code + PKCE| Cognito["Amazon Cognito<br/>StaffUserPool (Host/Usher)"]
    Staff -->|HTTPS + Cognito JWT| HttpApi["Amazon API Gateway<br/>HTTP API v2 (25 req/s)"]
    Guest -->|HTTPS + Bearer Token| HttpApi
    Cognito -.->|JWT Authorizer| HttpApi
    HttpApi --> ApiFn["AWS Lambda: ApiFunction<br/>Python 3.12 · FastAPI + Mangum"]
    ApiFn -->|Invoke| SolverFn["AWS Lambda: SolverFunction<br/>ECR Container · OR-Tools CP-SAT"]
    ECR["Amazon ECR<br/>Immutable @sha256 Image"] -.->|ImageUri| SolverFn
    ApiFn -->|TransactWriteItems + OCC| DDB[("Amazon DynamoDB<br/>BaraatModeTable (On-Demand)")]
    ApiFn --> CW["Amazon CloudWatch<br/>7-Day Logs + 4 Alarms"]
    HttpApi --> CW
    SolverFn --> CW
```

### AWS Services Used ([infra/template.yaml](infra/template.yaml))
- **AWS Amplify Hosting:** Serves the static React/TypeScript bundle with SPA `200 (Rewrite)` routing.
- **Amazon API Gateway (HTTP API v2):** Enforces `CognitoStaffAuthorizer`, strict CORS origin matching, and `25 req/s` rate limiting (`50` burst).
- **AWS Lambda (`ApiFunction` & `SolverFunction`):** Python 3.12 FastAPI/Mangum API and container-packaged OR-Tools CP-SAT solver (zero DynamoDB IAM permissions on `SolverFunction`).
- **Amazon ECR:** `IMMUTABLE` repository storing the `@sha256:`-pinned solver container image.
- **Amazon DynamoDB:** Single-table `BaraatModeTable` (`PK`/`SK`, `PAY_PER_REQUEST` On-Demand).
- **Amazon Cognito:** Admin-provisioned `StaffUserPool` (`AllowAdminCreateUserOnly: true`), `Host`/`Usher` groups, PKCE `S256` SPA client, and Hosted UI domain.
- **Amazon CloudWatch:** 7-day log retention and 4 alarms (`HttpApi5xxAlarm`, `ApiLambdaErrorsAlarm`, `SolverErrorsAlarm`, `SolverDurationAlarm`).

---

## Key Working Features

- **Host Command Center & Interactive Hall Floorplan:** SVG floorplan with Wave 1 / Wave 2 switching, heated/wheelchair/buffer zones, table readiness toggles, conflict rules, and Before/After proposal comparison.
- **4-Scenario Chaos & Fog Replay Engine:** Deterministic replay of *Winter Fog Delay* (17:10 shift flagging a 10-minute return-deadline conflict), *Stale Rail Telemetry*, *No Feasible Seating*, and *Gate Check-In Collision (`409`)*.
- **Mobile-First Gate Check-In:** Idempotent (`requestId`) check-in and walk-in registration for Ushers; Ushers cannot publish plans, create invites, or view host-only conflict reasons.
- **Zero-App Guest Dashboard:** 5-step round-trip RSVP (asymmetric return subgroups and separate-seating consent), 15-second polled Dinner Pass, and personal travel/alert timeline.
- **Outbound Notification Simulator & Ledger:** 8-category ledger with 90-minute cooldown deduplication and permanent `Simulation mode · No external messages sent` guardrail (`ENABLE_EXTERNAL_MESSAGING=false`).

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
  - **73 passed, 0 skipped** with DynamoDB Local enabled.
  - **67 passed, 6 skipped** in zero-Docker SQLite mode after the final deployment script update (`6` DynamoDB Local cases skipped when `TRACK_A_DDB_PORT` is unset).
- **Playwright E2E (`e2e/`):**
  - Cognito PKCE flow (`e2e/pkce.spec.ts`): **1 passed**.
  - Full Host / Gate / Guest / `409` Replay / Responsive (`e2e/baraat-mode.spec.ts`): **3 passed**.
- **OR-Tools CP-SAT Solver Benchmarks (`n = 10` warm-start runs, `seed=42`, `workers=1`, `2.0s` budget):**
  - **12 Households (48 guests):** median `1.85 ms`, p95 `2.18 ms`, `10/10 OPTIMAL`, `0` validator errors.
  - **100 Households (400 guests):** median `11.00 ms`, p95 `12.29 ms`, `10/10 OPTIMAL`, `400/400` seated, `0` moves, `0` validator errors.

---

## Honest Limitations

- **External Messaging Disabled:** `NOTIFICATION_PROVIDER=simulator` and `ENABLE_EXTERNAL_MESSAGING=false` are enforced; no live SMS or WhatsApp messages are sent.
- **Simulated Travel Telemetry:** Fog disruptions use deterministic allowlisted replay fixtures and guest-entered itineraries rather than paid live rail/flight APIs.
- **Demo Scope:** Seeded demo data is synthetic (`weddingId=demo`); multi-session extensions beyond the core Reception Dinner flow and deterministic P1 Smart Intake Parser enhancements remain on the roadmap.

## Learning & Growth

- Separating **CP-SAT optimization** (zero DB permissions) from **Independent Constraint Validation** and **DynamoDB `TransactWriteItems` (`409` OCC)** prevents race conditions between background solves and live gate check-ins.
- Testing Windows PowerShell `5.1`, AWS SAM CLI `1.175.0`, and Amplify manual `.zip` deployments surfaced cross-platform edge cases (backslash ZIP paths, `2>&1` `NativeCommandError`, `--template-stage Original`, and `--image-repositories`) that are now covered by automated regression tests.
