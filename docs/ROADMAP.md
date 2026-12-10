# Roadmap (Phases 0–15)

Rule: finish a phase, owner verifies, then next phase. Each phase delivers: objective, concepts, files, commands, code, explanation, expected output, tests, common errors, checklist, and a Git commit.

| Phase | Objective | Key concepts | Main outputs | Suggested commit |
|---|---|---|---|---|
| 0 | Understand and plan | metering, quota, idempotency, tenancy | PRD, architecture, schema, decisions | `docs: add PRD, architecture, database design` |
| 1 | Dev environment | venv, Docker, Git, project layout | repo skeleton, Postgres container | `chore: project skeleton and tooling` |
| 2 | FastAPI fundamentals | routers, Pydantic, DI, exceptions | `/health`, config, error handler | `feat: app factory, health endpoints` |
| 3 | Database integration | engine, sessions, models, Alembic, transactions | models + first migration | `feat: db models and migrations` |
| 4 | Tenant management | isolation, repositories | tenant endpoints | `feat: tenant registration and profile` |
| 5 | API key auth | hashing, prefix lookup, constant-time compare | auth dependency, key endpoints | `feat: api key authentication` |
| 6 | Subscriptions | plans seeding, status, periods, billing gate | plans + subscription endpoints, 402 gate | `feat: plans and subscription status` |
| 7 | Metering engine | ledger, token accounting, µ$ pricing (D-16) | simulate endpoint, usage_records, pricing service | `feat: usage metering` |
| 8 | Quota enforcement | atomic UPDATE, row locks, 429 | counters, concurrency test | `feat: atomic quota enforcement` |
| 9 | Idempotency | unique constraint, request hash, in-progress | idempotency service | `feat: idempotency keys` |
| 10 | Pricing + billing | invoices, period close, scheduler — the µ$ math and the single rounding point already ship in Phase 7 (D-16) | invoices, period close job | `feat: pricing and invoicing` |
| 11 | Stripe webhooks | signature verify, event dedupe, state sync | webhook endpoint, Checkout | `feat: stripe webhooks` |
| 12 | Reporting | pagination, aggregation | usage + billing read APIs | `feat: usage and billing reports` |
| 13 | Automated testing | unit/integration/concurrency | full pytest suite + report | `test: full suite` |
| 14 | Dockerization | Dockerfile, Compose, healthchecks | `docker compose up` works | `build: docker compose` |
| 15 | Documentation | README, API docs, limitations | final repo polish | `docs: final documentation` |

Post-project (on request): synopsis, SRS, use case diagram, data dictionary, internship report chapter, PPT, speaking script, 30+ viva questions grounded in the real implementation.

Component numbers in `docs/ARCHITECTURE.md` §3 are **not** phase numbers: component 7 is the pricing engine, while pricing is delivered in Phase 7 and invoicing in Phase 10 (D-16).

## Phase 0 exit checklist
- [ ] Owner has read PRD and architecture
- [x] Open questions D-1…D-10 accepted defaults; D-11…D-16 answered
- [ ] Owner confirms scope
- [x] Repo created on D: drive and PRD committed (owner-pasted `git log --oneline`: `1ef7430 Initial commit` … `1388bfd Merge pull request #1`; working tree clean on `main`)

## Phase 1 exit checklist
Derived from the Phase 1 row above and the Phase 1 preview. Every box needs real owner-pasted output before it is ticked; nothing is ticked on the agent's assumption.

- [x] **1.1** Docker engine reachable — `docker ps` returned the container table and `docker info --format "{{.ServerVersion}}"` returned `29.10.1` (owner-pasted output)
- [x] **1.2** Python 3.12 venv — uv-managed CPython 3.12.16, `.venv` created and active, `python --version` → `Python 3.12.16`; Python 3.14.10 stays installed and unused (D-14)
- [x] **1.3** Git — identity set globally, branch `main`, `core.autocrlf true`, `.gitignore` confirmed to block `.env` and `.venv/` via `git check-ignore -v`, planning pack committed
- [x] **1.4** Dependencies installed from `requirements.txt` and versions pinned from `pip freeze`, never typed from memory — psycopg 3.3.9, fastapi 0.165.1, alembic 1.20.1, APScheduler 3.11.3 (3.x, not 4.x), stripe 17.1.0
- [x] **1.4b** Locked stack respected (A-2, D-15) — `SQLAlchemy[asyncio]>=2.0,<2.1` resolved to SQLAlchemy 2.0.59 **with greenlet 3.5.6 present**; `requirements.txt` re-frozen UTF-8 without BOM
- [x] **1.5** `docker-compose.yml` holds a PostgreSQL 16 service only (named volume, healthcheck, port 5432, credentials from `.env`) — owner-reported: service `db`, container `metering-db`, health `healthy`, restarts `0`, and `docker compose exec db psql -U metering -d metering -c "SELECT version();"` → `PostgreSQL 16.16 on x86_64-pc-linux-musl` / `(1 row)`
- [x] **1.6** `app/`, `tests/`, `scripts/` skeleton from `docs/ARCHITECTURE.md` §12 — 27 files, docstring-only modules, no business logic; `ast.parse` clean on every `app/*.py`; `pricing.py` docstring says "Implemented in Phase 7 (D-16)"; `scripts/seed_plans.py` raises `NotImplementedError` as designed
- [x] **1.6b** 10-package import check — owner-pasted output: `all 10 packages import OK` (evidence closed during Batch A, Phases 2+3)
- [x] Phase 1 committed and pushed — `a7168f2 chore: pin dependencies, add postgres compose service` (first created as `5b41366`, rewritten by the rebase onto `c0d9f7a`) and `144e129 chore: add app module stubs and placeholders`; push was a fast-forward `c0d9f7a..144e129 main -> main`
- [x] `docs/PROGRESS.md` Phase 1 → **Completed** — the owner said "Phase 1 verified"

## Phase 1 preview (first implementation task)
Create `D:\projects\usage-metering-billing-engine`, `git init`, Python 3.12 venv, install base dependencies, start Postgres 16 in Docker, and confirm `psql`/connection works. No application code yet.

## Phase 2 exit checklist (FastAPI fundamentals)
Batch A of build mode (D-17). Ticked boxes were run by the agent in the sandbox `.venv`
(SQLAlchemy 2.0.59, fastapi 0.165.1, pydantic 2.14.4, Python 3.11.2 there vs the owner's
3.12.16 — disclosed); the owner's Windows re-run is the last box and is the one that
moves `docs/PROGRESS.md` towards "verified".

- [x] **2.1** `Settings` (pydantic-settings) loads `.env`, `extra="ignore"`, `frozen=True`; every required key missing → `ValidationError` naming all 8 absent fields — `tests/unit/test_config.py`, agent-run `44 passed`
- [x] **2.2** Fail-fast validators: `DATABASE_URL` must start `postgresql+psycopg://`; `STRIPE_SECRET_KEY` must start `sk_test_` (CLAUDE.md §4); **assumption, flagged** — `whsec_` and `price_` prefixes enforced the same way; rates and `PRO_PRICE_MICRO_USD` must be ≥ 0
- [x] **2.3** Invariant I11: `repr(settings)` / `str(settings)` mask `database_url`, `stripe_secret_key`, `stripe_webhook_secret`
- [x] **2.4** `create_app(settings=None) -> FastAPI` + module-level `app`, so `uvicorn app.main:app` works; configuration is validated in the **lifespan**, not at import (spec §2 "validated at startup")
- [x] **2.5** `GET /health` → 200 `{"status":"ok"}`; `GET /health/ready` → 200 `{"status":"ready","database":"ok"}` / 503 with `database` = `unreachable` or `not_configured` (Q9) — `tests/unit/test_health.py`
- [x] **2.6** Error envelope `{"error": {"code", "message", "request_id"}}` — exactly the shape in spec §12 and API.md — for the whole catalog (12 codes, statuses 400/401/402/404/409/422/429/500), FastAPI's 422 validation errors re-shaped into it, and an unhandled exception returns 500 leaking neither traceback nor secrets — `tests/unit/test_errors.py`
- [x] **2.7** `X-Request-ID`: an incoming UUID-shaped value is reused, anything else is replaced by `uuid4()`, the value is always echoed and appears in the envelope and in every log line — `tests/unit/test_request_id.py`
- [x] **2.8** Stdlib JSON-lines logging to stdout at `LOG_LEVEL`; no new dependency
- [x] **2.9** Deferred on purpose (Q6): the per-API-key in-memory rate limiter (D-9) ships in Phase 5, so `RATE_LIMIT_PER_MINUTE` is validated but not yet enforced
- [x] **2.10** Owner ran `pytest tests\unit -q` in the Windows `.venv`: `75 passed, 1 warning in 1.39s` (owner-pasted). Re-run after the D-18 fixes is item 3.13
- [x] **2.11** `configure_logging` replaces only its own JSON handler (so pytest's `caplog` keeps working and the handler always writes to the current `sys.stdout`), drops uvicorn's ANSI `color_message`, and makes `uvicorn`, `uvicorn.error` and `uvicorn.access` propagate so **every** line — app, startup and access — comes out as JSON on stdout (B-4/B-5, found by running the real server)
- [x] **2.12** Real server check, agent-run: `uvicorn app.main:app --loop asyncio:SelectorEventLoop` + `curl` — `/health` 200; `/health/ready` 503 `unreachable` with no database; a valid `X-Request-ID` echoed unchanged; `../../etc/passwd` as a request id replaced by a uuid4; unknown route 404 inside the envelope; engine disposed on shutdown

## Phase 3 exit checklist (Database integration)
- [x] **3.1** Async engine from `build_engine(settings)`: `pool_pre_ping=True`, `pool_size=5` + `max_overflow=10` (**assumption**, spec §11 fixes no numbers), created in the lifespan and disposed on shutdown — never at import time
- [x] **3.2** `async_sessionmaker(expire_on_commit=False, autoflush=False)` and one `AsyncSession` per request through a FastAPI dependency (invariant I10); readiness `ping()` runs `SELECT 1` and never raises into a 500
- [x] **3.3** All 10 models mapped; columns match `docs/diagrams/src/11_er_diagram.dot` exactly (a test parses the DOT and diffs it), every timestamp is `TIMESTAMPTZ`, every money column is `BIGINT` and **no** column is `Float`/`Numeric` (invariant I1), UUID v4 PKs except `plans.id SMALLINT` and the `usage_counters` composite PK, `JSONB` payloads, `Text` + `CHECK` instead of a PostgreSQL ENUM — `tests/unit/test_models_metadata.py`, agent-run
- [x] **3.4** Invariant I7: `usage_records` stays append-only — no `UPDATE`/`DELETE` path, unique `request_id`, and **no** unique constraint on `(tenant_id, idempotency_key)` (decision P-8)
- [x] **3.5** Invariant I10: no ORM `relationship()` yet — a lazy load under asyncio raises `MissingGreenlet`; relationships arrive with the service that needs them plus an explicit eager-load option (test asserts `inspect(model).relationships` is empty)
- [x] **3.6** `migrations/env.py` async, URL from `DATABASE_URL` else `Settings().database_url`, `compare_type=True`, `compare_server_default=True`, **no credentials in `alembic.ini`** (Q19); `migrations/README` documents both offline invocations
- [x] **3.7** Revision `0001_initial_schema` hand-written and hand-reviewed; offline `alembic upgrade head --sql` emits all 10 `CREATE TABLE`s + the version stamp, and `alembic downgrade 0001_initial_schema:base --sql` emits 10 `DROP TABLE`s in reverse dependency order (agent-run; note that offline downgrade needs the explicit `<fromrev>:<torev>` form)
- [x] **3.8** Migration DDL ≡ model DDL: `tests/unit/test_migration_matches_models.py` renders both through the PostgreSQL dialect (Alembic offline mode vs `create_mock_engine`) and diffs tables, columns, constraints and indexes — agent-run. It caught a real bug: alembic applies the metadata naming convention, so fully-expanded `ck_*` names in the migration came out double-prefixed
- [x] **3.9** `scripts/seed_plans.py` upserts `free` and `pro` from `PRO_PRICE_MICRO_USD`, `INPUT_RATE_MICRO_PER_MILLION`, `OUTPUT_RATE_MICRO_PER_MILLION` (D-12, D-13); pure `_rows()` unit-checked, database write is the owner's run
- [x] **3.12** Windows-safe async entry points (D-18): `app/db/event_loop.py` (`selector_loop_factory`, `run_async`) used by `migrations/env.py`, `scripts/seed_plans.py` and — through pytest-asyncio's `pytest_asyncio_loop_factories` hook — by every async test. `scripts/seed_plans.py` also puts the project root on `sys.path`, so it runs from any CWD. `tests/unit/test_windows_event_loop.py` fakes `sys.platform` to exercise the win32 branch on Linux, guards against a bare `asyncio.run` coming back, and pins uvicorn 0.55.0's Windows loop choice from its installed source. Run command pinned in CLAUDE.md §8: `uvicorn app.main:app --reload --loop asyncio:SelectorEventLoop`
- [ ] **3.10** Owner creates `metering_test`, runs `alembic upgrade head`, `pytest tests/integration -q` (8 tests: tables exist, revision stamped, `compare_metadata` shows no drift, indexes present, partial unique index enforced, CHECK constraints reject bad rows, duplicate `(provider, event_id)` rejected, `downgrade base` drops everything) and pastes the output
- [ ] **3.11** Owner runs `python scripts\seed_plans.py` against `metering` and pastes the two plan rows
- [ ] **3.13** Owner re-runs on Windows after the D-18 fixes and pastes: `pytest tests\unit -q`, `alembic upgrade head`, `pytest tests\integration -q -rs`, `alembic downgrade base`, `python scripts\seed_plans.py`
