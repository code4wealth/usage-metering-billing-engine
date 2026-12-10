# Repository Status Report

**Review date:** 10 December 2026  
**Repository:** `code4wealth/usage-metering-billing-engine`  
**Reviewed branch:** `arena/e7bbc409-usage-metering-billing-engine`  
**Baseline commit:** `c959683ebe076d99cada30025021ec0c9164b3cf`

## 1. Executive summary

The project is beyond the scaffolding stage: the core metering/billing backend is implemented, with database migrations, automated tests, local Docker startup, extensive documentation, and a React onboarding/dashboard frontend.

**The main remaining capstone work is verification and acceptance, rather than implementing the backend from scratch.** A real Stripe test-mode purchase remains outstanding. The owner must also confirm scope and accept Phases 5–15 and Screens 1–2. This is not yet a production-readiness certification.

Status must be read in three separate ways:

- **Implemented:** source code exists and was inspected during this review.
- **Previously verified:** passing results or owner acceptance are recorded in `docs/PROGRESS.md`; these are historical evidence, not fresh results from this review.
- **Verified in this review:** only the checks listed in section 5 were actually executed here.

No completion percentage is assigned: the repository has no agreed weighting, and implementation is not the same as acceptance. No phase or PRD acceptance checkbox was changed by this report.

## 2. Official phase status

Source: [Progress tracker](PROGRESS.md) and [decision log](DECISIONS.md).

| Phase | Current recorded status | What remains |
|---|---|---|
| 0 — Understanding/planning | In Progress | Owner read-through and scope confirmation. Accepted implementation decisions are already documented. |
| 1 — Development environment | Completed; owner verified | Recreate environment when verifying this checkout. |
| 2 — FastAPI fundamentals | Completed; owner verified | No recorded phase-level blocker. |
| 3 — Database integration | Completed; owner verified | No recorded phase-level blocker; retain migration regression checks. |
| 4 — Tenant management | Completed; owner verified | No recorded phase-level blocker. |
| 5–12 — Auth, subscriptions, metering, quotas, idempotency, billing, webhooks, reporting | In Progress; implementation present | Final owner acceptance, including real Stripe test-mode purchase. |
| 13 — Automated testing | In Progress; suites present and prior passing runs recorded | Reproduce complete checks in a supported environment and accept results. |
| 14 — Dockerization | In Progress; local API/PostgreSQL deployment present | Final owner acceptance. Frontend is not part of Compose. |
| 15 — Documentation | In Progress; substantial documentation present | Final review and acceptance; academic material remains follow-on work. |
| Screen 1 — Onboarding | Implemented; awaiting owner verification | Owner review of flow and remaining nonblocking polish. |
| Screen 2 — Overview/quota usage | Implemented; awaiting owner verification | Owner review, mobile preview-picker overlap, disposition of visual findings. |

The progress tracker's owner-check link points to an older feature branch. It is historical context, not the current working branch named above.

## 3. What is implemented

### 3.1 Backend and HTTP API

| Capability | Implementation/evidence locations | Assessment |
|---|---|---|
| Application/configuration | `app/main.py`, `app/core/config.py`, `app/core/errors.py` | App factory, startup validation, standard error envelopes, test-mode Stripe-key checks. |
| Health and logging | `app/api/routers/health.py`, `app/core/logging.py`, `app/middleware/request_id.py` | Liveness/readiness and request correlation are implemented. |
| Tenant registration/profile | `app/services/tenants.py`, `app/api/routers/tenants.py`, `tests/integration/test_tenants.py` | Signup creates tenant, Free subscription and first key transactionally; own-profile read/update and tenant isolation are covered by test code. |
| API keys | `app/core/security.py`, `app/services/auth.py`, `app/api/routers/keys.py`, `tests/integration/test_keys.py` | Random credentials, hashed storage, constant-time verification, labels, listing and UUID-based revocation. Plaintext returned on issue. |
| Rate limits | `app/middleware/rate_limit.py`, `app/api/deps.py` | In-memory public/per-key minute windows; process-local by design. |
| Plans/subscriptions | `app/services/subscriptions.py`, `app/services/stripe_gateway.py`, `tests/integration/test_subscriptions.py` | Plan listing, current entitlement, hosted Checkout, and metered-only 402 restrictions. Opening Checkout does not grant Pro. |
| Metering/pricing | `app/services/metering.py`, `app/services/pricing.py`, `app/repositories/usage.py` | Token simulation, ledger append and integer micro-dollar pricing. One half-up rounding point. |
| Quotas | `app/services/quota.py`, `app/repositories/usage.py`, `tests/integration/test_metering.py` | One conditional SQL UPDATE reserves calls and tokens; UTC monthly reset semantics and quota Retry-After. |
| Idempotency | `app/services/idempotency.py`, `app/repositories/idempotency.py`, `tests/integration/test_metering.py` | Tenant-scoped unique claims, blocking replay, payload mismatch rejection and expiry. Claim, quota, ledger and response snapshot share a transaction. |
| Statements/receipts | `app/services/billing.py`, `app/repositories/billing.py`, billing/legacy billing tests | Flat monthly statements, informational usage cost, separate Stripe invoices/payments, preservation of historical amounts. |
| Scheduled jobs | `app/services/scheduler.py` | UTC month-close and expiry purge, coalescing, max instances and misfire grace settings. |
| Stripe webhooks | `app/services/webhooks.py`, `app/services/stripe_events.py`, `tests/integration/test_webhooks.py` | Raw-body signature verification, durable inbox/deduplication, reconciliation, failed-delivery retry handling, unknown-event acknowledgement. Provider calls are isolated behind the gateway. |
| Reporting | `app/services/reporting.py`, `app/repositories/reports.py`, `app/api/routers/reports.py` | Usage/overview, paginated history, current subscription, billing summary and statements. |

**Important billing distinction:** the approved new Pro price is USD 49/month; token audit rates are 2,500,000/10,000,000 micro-dollars per million input/output tokens. Usage cost is not an additional usage charge. D-21 explicitly preserves an existing differently priced development row; it must not be silently rewritten.

### 3.2 Database

- SQLAlchemy models and tenant-scoped repositories exist for tenants, keys, plans, subscriptions, usage counters/ledger, idempotency, statements/payments and webhook events.
- Three versioned migrations exist: `0001_initial_schema.py`, `0002_flat_statements.py`, `0003_receipt_payments.py`.
- Constraints, indexes, migration/model consistency, migration targets and legacy billing transitions have test coverage in source.
- Plan seeding and startup logic distinguish inserting missing plans from explicitly updating configuration; Compose startup preserves existing plan values.
- Windows-safe async helpers and tests address the owner's psycopg/event-loop issues.

### 3.3 Frontend

React/TypeScript, Vite, Tailwind, Lucide and Framer Motion are present with a committed package lockfile.

Implemented experiences:

- Tenant signup, validation/error feedback and one-time API-key reveal.
- Backup acknowledgement, masking/copy handling and key erasure on leaving the reveal.
- Mock/live API selection, sample curl/Python requests and workspace launchpad.
- Connected dashboard with quota gauges, token splits, seven-day usage and recent activity.
- Healthy, warning, exhausted and past-due mock preview states.
- Preset 120-input/380-output simulator, paginated usage ledger, key-prefix list, subscription/billing summary and Checkout handoff.
- Responsive layout and browser regression tests.

The frontend is **not a complete account-management console**. `WorkspaceViews.tsx` currently provides read-only key listing and a billing summary; it does not expose backend key creation/revocation or a full invoice/payment-history UI. The simulator is a preset, not a configurable token editor. Profile editing is an API capability without a corresponding workspace editor. These are potential UI extensions, not automatically unmet backend PRD requirements.

### 3.4 Delivery and documentation

- API Dockerfile uses Python 3.12 and a non-root runtime user.
- Compose provides health-checked PostgreSQL and API services; startup migrates and inserts missing plans.
- Frontend build/preview is separate; there is no frontend service in Compose.
- README includes isolated PowerShell startup, metering replay and owner Stripe walkthroughs.
- API, database, engineering specification, architecture, workflows, roadmap, decisions and progress documents exist.
- Eleven PNG architecture/flow/ER diagrams are present in `docs/diagrams/`.
- No `.github` CI workflow directory was found in the checkout. Automated suites exist, but repository-managed CI is not configured here.

## 4. Previously recorded verification — not rerun here

The progress tracker records:

- Owner-accepted Phase 4 result: **120 passed, 2 skipped** on Windows, including 14 live PostgreSQL tests at that milestone.
- A later full-suite result under “Local verification”: **157 passed, 2 skipped, 1 warning**, **96.33% services coverage**.
- The newer Screen 2 entry: **158 passed, 2 skipped, 1 warning**, **96.41% services coverage**.
- Screen 2 browser verification with disposable backend: **17 passed**; subsequent browser-only production-build regression: **14 passed**.
- Contention evidence admitting exactly three requests when three call slots remained, same-key replay, rollback, UTC rollover, signed webhook tests, and isolated Compose HTTP checks.

These are different recorded milestones, not one newly executed run. Stripe automation uses signed payloads and simulated provider transport; it does not replace the outstanding real Stripe test-mode purchase.

## 5. Checks executed in this review

| Check | Actual result | Interpretation |
|---|---|---|
| Initial `git status --short` | Clean | No pre-existing tracked modifications were observed. |
| AST parse across app/tests/scripts/migrations | **98 Python files parsed successfully** | Syntax-level check only; does not prove imports or runtime correctness. |
| Test-function inventory | **125 Python test functions** before parametrization | Inventory, not a pass count. |
| `python -m pytest tests/unit -q` | Exit 1: `No module named pytest` | Backend tests did not execute. |
| `npm ci --ignore-scripts --no-audit --no-fund` | Passed; 54 packages added | Lockfile dependency installation succeeded. No vulnerability audit was performed. |
| `npm run build` in `frontend` | Passed: `tsc --noEmit` and Vite production build | Frontend type checking and bundling verified here. |
| `npm test -- --workers=1 --reporter=list` in `frontend` | 14 reported failures, all at browser launch: Chromium executable missing | Browser assertions did not execute. This is an environment failure, not evidence of 14 application defects. |

Environment limits: available Python is **3.11.2**, not the locked Python 3.12 environment. No `docker` or `psql` executable was found, and no disposable PostgreSQL target was provisioned. Consequently the full backend suite, migration runtime checks, Compose startup, live API flows, Stripe purchase and browser behavior were not verified here. The browser download host is outside this sandbox's permitted outbound hosts, so browser installation was not attempted.

No application source, dependency manifest, lockfile, environment secret or development database was changed as part of this analysis. Generated frontend dependencies/build/test outputs remain ignored. The deliverable is this report.

## 6. What is left — prioritized

### P0 — Required for final capstone acceptance

1. **Complete the real Stripe test-mode purchase.** Follow [README owner check](../README.md#owner-check-stripe-test-purchase) using a disposable review instance and private test credentials. Verify Free before webhook confirmation, Pro/active afterward, and provider invoice/payment amounts against Stripe. Keep credentials and Checkout URLs private.
2. **Reproduce the complete backend suite on Python 3.12 + disposable PostgreSQL 16.** Use [migrations/README](../migrations/README), enforce the services coverage gate, inspect unexpected skips, and retain actual output.
3. **Run browser verification with Chromium/Chrome installed.** Run the default suite, then opt-in live tests against an explicitly disposable backend. Default “live contract” tests use intercepted HTTP and must not be confused with true backend integration.
4. **Owner confirms Phase 0 scope and final delivery.** Review both screens and Phases 5–15. Only after explicit acceptance should official statuses and the PRD's unchecked final acceptance list be updated.

### P1 — Resolve known polish/documentation issues

5. Fix or formally accept the Screen 2 **fixed mock-state picker overlapping ledger timestamps on mobile**. It is documented in `PROGRESS.md`; it was not visually reproduced in this review.
6. Review the recorded Screen 2 visual gate, which remains open with 36 findings. Many checker expectations concern marketing-page design rather than a workspace; classify applicable defects versus justified exceptions instead of treating all 36 as functional failures.
7. Review Screen 1's recorded nonblocking issues: first tab stop, button arrow, metadata/autocomplete and mobile terminal continuation.
8. Consolidate acceptance evidence so the latest 158-test result and older 157-test milestone are clearly distinguished. Refresh the historical branch link in remaining owner checks when documenting acceptance.
9. Complete academic report/synopsis/viva follow-up, if required for submission. `DECISIONS.md` lists material to synchronize; do not fabricate screenshots, results or fill evidence placeholders without actual evidence.

### P2 — Recommended before production or wider deployment

These are recommendations beyond the currently documented single-process, test-mode capstone scope, not silently added requirements:

- Add CI for dependency installation, frontend type/build checks, unit tests and disposable PostgreSQL integration/coverage; add browser tests where feasible.
- Define deployment for frontend static assets and same-origin `/api` routing. The frontend uses relative `/api` requests; Vite currently supplies the development/preview proxy. Backend-only Compose does not publish the UI.
- Define shared rate limiting and scheduler coordination before adding API workers/replicas. The limiter and scheduler are currently process-local.
- Add operational monitoring/alerts and a documented recovery command/runbook for missed month closes. Scheduler configuration alone does not backfill all downtime.
- Establish database backup/restore drills, retention, migration deployment procedure, TLS/reverse proxy and secret-management practices for a real environment. No such operational verification was performed here.
- Run dependency/security auditing and capacity/load testing before making production security or throughput claims. Contention regression tests are not load benchmarks.
- If stronger ledger tamper resistance is required, enforce append-only access with database roles/permissions or guards. Current application paths append records, but the schema allows cascading deletion with parent rows; this is not a database-immutable audit archive.

### Optional product extensions — obtain scope approval first

- Key creation/revocation UI, profile editor and detailed statement/receipt browser.
- Custom-token simulator and richer ledger filters/export.
- Usage overage invoicing, multiple currencies, refunds/live payments, admin UI, Redis rate limiting and partitioned usage tables.

The latter features are explicitly outside the current scope or natural extensions. Their absence should not block acceptance of the agreed v1 unless the owner expands the requirements.

## 7. Suggested completion sequence

1. Prepare the documented isolated review environment without touching the existing development database or plan row.
2. Run backend/migration/coverage and browser suites; save exact results.
3. Perform the owner Stripe test purchase and compare state/receipts/payments.
4. Resolve applicable UI findings or record owner-approved exceptions.
5. Obtain scope/screen/final-delivery acceptance and update the official trackers.
6. Decide separately whether to invest in production hardening or additional UI features.

**Bottom line:** the core backend and two frontend experiences are implemented. Final payment-provider verification, reproducible acceptance evidence, owner sign-off and limited UI polish remain. Production operations and a fuller management console are separate follow-on work.
