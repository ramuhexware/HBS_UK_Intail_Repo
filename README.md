# HBSUK NHS Platform & Model A ADHD Pathway

Implementation of the **HBSUK NHS Platform & ADHD Pathway (Model A - MVP)** built with the HBSUK legacy-aligned stack:
- **Presentation Layer:** TypeScript + React + Vite (Patient Portal, Clinician Workspace, SPAR Admin Dashboard, SQS/Oracle Telemetry Inspector)
- **Middle Layer:** TypeScript AWS Lambda handlers, Express local API bridge, Oracle ORDS REST client, and **AWS SQS** (`@aws-sdk/client-sqs`) producers/consumers + transactional outbox relay
- **Data Layer:** **Oracle 19c PL/SQL scripts** (tables, sequences, GTTs, manually maintained materialized view stats, REF CURSOR packages, ORDS modules, MD2 tamper-evident SHA-256 hash-chained audit logs, and `SQS_OUTBOX_EVENTS`)
- **Infrastructure:** AWS SAM/CloudFormation and Terraform definitions for SQS standard & FIFO queues with Dead-Letter Queues (DLQs)

## Repository Structure

```
├── oracle/                           # Oracle 19c PL/SQL Application Layer
│   ├── 01_schema_tables.sql          # Tables, sequences, GTTs, MV snapshot, MD2 audit, SQS outbox
│   ├── 02_pkg_audit_md2.sql          # PKG_AUDIT_MD2 (tamper-evident hash chain + outbox enqueue)
│   ├── 03_pkg_patient_referral.sql   # Phase 1: Referral ingest, GP catchment gate, SPAR triage
│   ├── 04_pkg_onboarding_vitals.sql  # Phase 2: BAARS-IV, Observer token flow, NICE NG87 & Vitals Gate
│   ├── 05_pkg_clinical_assessment.sql# Phases 3-4: Clinical triage, Option A/B booking, DIVA-2/5
│   ├── 06_pkg_titration_sca.sql      # Phases 5-6: EMPA wet signature, SCA -> Docman, Annual Review
│   ├── 07_pkg_reporting_mviews.sql   # Manually maintained MVs, GTT worklist & SQS outbox pollers
│   ├── 08_ords_modules.sql           # Oracle ORDS REST handlers for TypeScript Lambdas
│   └── 09_seed_data.sql              # Representative SWL Trust ADHD pilot seed data
├── infrastructure/
│   ├── aws-sqs-topology.yaml         # AWS SAM / CloudFormation SQS queues, DLQs & Lambda triggers
│   └── terraform/sqs.tf              # Terraform SQS & DLQ definitions
├── backend/                          # TypeScript Lambdas, ORDS Client & AWS SQS Workers
└── frontend/                         # TypeScript + React + Vite Portal
```

## Functionalities Covered (Model A - MVP)

1. **Phase 1 — Referral & Intake Triage:** SPAR/e-RS & SWL RIO referral ingestion, 18+ adult validation, GP ICB catchment validation, administrative validation, and opt-out gate.
2. **Phase 2 — Onboarding & Vitals Gate:** BAARS-IV scoring engine, Observer nomination & tokenized link completion, physical vitals upload (BP, HR, weight) with NICE NG87 alerting, AWS SMS/SES reminders via SQS, and 30-day Vitals Gate interlock.
3. **Phase 3 — Clinical Triage:** GP Connect (FHIR STU3) clinical/medication history pull, risk assessment, and Diagnostic Assessment vs. Supported Self-Management gateway.
4. **Phase 4 — Assessment & Consultation:** Configurable **Option A (SWL RIO Mastered)** vs **Option B (HBSUK Mastered)** appointment scheduling, In-Person / Online (Twilio) modality, Vitals Gate enforcement, configurable **DIVA-2 / DIVA-5** assessment with ICD-11 codes, and **HL7 v2.5 write-back to SWL RIO** via AWS SQS FIFO queue.
5. **Phase 5 — Medical Titration:** EMPA prescribing with Trust AOVPN + wet signature verification, Shared Care Agreement (SCA) generation, **Docman** dispatch via SQS, and GP acceptance/rejection tracking (with ICB escalated retention contingency).
6. **Phase 6 — Annual Review & GP Handover:** Annual clinical review synced to SWL RIO + Docman.
7. **Security & MD2 Compliance:** RBAC/ABAC role checks (`NHS_PATIENT`, `OBSERVER`, `CLINICIAN`, `SPAR_ADMIN`, `CLINICAL_GOVERNANCE`, `SYSTEM_ADMIN`) and SHA-256 hash-chained `MD2_AUDIT_LOG`.

## Prerequisites

- **Node.js** v20+ (verified on v22.17.1) and **npm** v10+
- *(Optional for production Oracle/AWS mode)* **Oracle 19c + ORDS** and an **AWS Account** with SQS queues provisioned via `infrastructure/aws-sqs-topology.yaml` or `infrastructure/terraform/sqs.tf`

> **Default Local Mode:** By default (`ORDS_MODE=local`, `SQS_MODE=local`), the backend runs a deterministic in-memory Oracle PL/SQL engine and local AWS SQS broker (with DLQs and deduplication) pre-seeded with 3 SWL Trust ADHD Model A patients—no external Oracle DB or AWS credentials required.

---

## Step-by-Step: How to Run Backend and Frontend

### 1. Install Dependencies (from repository root)

```powershell
# On Windows PowerShell, ensure ComSpec is set if your shell clears it:
$env:ComSpec = "C:\Windows\System32\cmd.exe"

npm install
```

### 2. Configure Environment (Optional)

Copy `.env.example` to `.env` if you want to customize ports or switch between `local` and live `ords` / `aws` modes:

```powershell
Copy-Item .env.example .env
```

Key environment variables in [`.env.example`](.env.example):
- `PORT=4000` — Backend Express/Lambda API port
- `ORDS_MODE=local` (`local` | `ords`)
- `SQS_MODE=local` (`local` | `aws`)
- `SCHEDULING_MASTER=OPTION_B` (`OPTION_A` = SWL RIO mastered | `OPTION_B` = HBSUK mastered)
- `DEFAULT_DIVA_VERSION=DIVA-5` (`DIVA-2` | `DIVA-5`)

### 3. Run Backend & Frontend Together (Recommended)

From the repository root:

```powershell
npm run dev
```

This uses `concurrently` to start:
- **Backend API & SQS Outbox Worker:** `http://localhost:4000` (health check: `GET http://localhost:4000/api/health`)
- **Frontend React + Vite Portal:** `http://localhost:5173` (proxies `/api/*` requests to port `4000`)

### 4. Run Backend and Frontend Separately (Two Terminals)

**Terminal 1 — Backend (TypeScript Lambdas + ORDS Client + SQS Workers):**

```powershell
npm --workspace=backend run dev
```

Or build and run compiled JavaScript:

```powershell
npm --workspace=backend run build
npm --workspace=backend start
```

**Terminal 2 — Frontend (TypeScript + React + Vite):**

```powershell
npm --workspace=frontend run dev
```

Open **`http://localhost:5173`** in your browser.

### 5. Run Tests, Typechecks, and Production Build

```powershell
npm test        # Runs Vitest unit + API + SQS integration tests
npm run typecheck
npm run build   # Compiles backend TypeScript and bundles frontend Vite assets
```

### 6. Deploying Oracle 19c PL/SQL & AWS SQS Infrastructure (Optional Live Mode)

1. **Oracle 19c Database & ORDS:** Execute scripts in order:
   `oracle/01_schema_tables.sql` → `02_pkg_audit_md2.sql` → `03_pkg_patient_referral.sql` → `04_pkg_onboarding_vitals.sql` → `05_pkg_clinical_assessment.sql` → `06_pkg_titration_sca.sql` → `07_pkg_reporting_mviews.sql` → `08_ords_modules.sql` → `09_seed_data.sql`.
2. **AWS SQS Queues & Lambdas:** Deploy `infrastructure/aws-sqs-topology.yaml` (AWS SAM) or `infrastructure/terraform/sqs.tf` (Terraform).
3. Update `.env` with `ORDS_MODE=ords`, `ORDS_BASE_URL`, `SQS_MODE=aws`, and the deployed SQS queue URLs.

---

## How the Application Works (UI Walkthrough)

Once open at `http://localhost:5173`, the top bar provides an **Active Patient** selector (pre-seeded with Oliver Bennett, Amelia Patel, and Liam O'Connor), an **Auth Role** switcher (simulating **NHS Logon**, **Trust AD**, and **Trust AOVPN**), and the 6-phase **Model A Lifecycle Stepper**:

1. **SPAR Admin & Decision Controls (Phase 1)**
   - Toggle open architecture decisions **C-001** (`Option A: SWL RIO` vs `Option B: HBSUK`) and **C-002** (`DIVA-2` vs `DIVA-5`).
   - Ingest new referrals from **SPAR/e-RS** or **SWL RIO** (automatically validates 18+ age and SWL ICB catchment) and **Accept / Exclude** referrals in the SPAR triage queue.
2. **NHS Patient Portal (Phase 2 & Vitals Gate)**
   - Select **Oliver Bennett** to see a **VITALS GATE LOCKED** alert (`Nominated Observer questionnaire incomplete • Vitals not recorded within last 30 days`).
   - Submit **BAARS-IV** self-report scores, nominate an observer (generates a tokenized observer link & AWS SES SQS event), complete the observer form using the displayed token, and upload BP/HR/Weight vitals (evaluated against **NICE NG87** thresholds) to unlock the gate.
3. **Clinician Workspace (Phases 3–6)**
   - Select **Amelia Patel** (Vitals Gate cleared) to pull **GP Connect (FHIR STU3)** history, submit **Clinical Triage**, schedule **Online (Twilio)** or **In-Person** appointments, run **DIVA-2 / DIVA-5** assessments (writes HL7 `ORU^R01` back to SWL RIO via SQS), issue **EMPA** prescriptions (enforces Trust AOVPN + wet signature), dispatch **Shared Care Agreements** to **Docman**, record GP accept/reject responses, and complete **Annual Reviews**.
4. **AWS SQS, Oracle Outbox & MD2 Audit**
   - Inspect live **AWS SQS queue depths & DLQs**, Oracle `MV_PATHWAY_DASHBOARD_STATS`, **SWL RIO HL7 v2.5 payloads**, **Docman** & **AWS SMS/SES** delivery logs, and the tamper-evident **SHA-256 MD2 Audit Log**.
