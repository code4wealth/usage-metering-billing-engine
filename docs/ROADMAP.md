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
- [ ] **1.6b** 10-package import check — **not evidenced**; the owner pasted the file listing, the `ast.parse` check, the `pricing.py` grep and the `NotImplementedError`, but never the `import app, app.core, ...` output. Run it once and tick this box
- [x] Phase 1 committed and pushed — `a7168f2 chore: pin dependencies, add postgres compose service` (first created as `5b41366`, rewritten by the rebase onto `c0d9f7a`) and `144e129 chore: add app module stubs and placeholders`; push was a fast-forward `c0d9f7a..144e129 main -> main`
- [x] `docs/PROGRESS.md` Phase 1 → **Completed** — the owner said "Phase 1 verified"

## Phase 1 preview (first implementation task)
Create `D:\projects\usage-metering-billing-engine`, `git init`, Python 3.12 venv, install base dependencies, start Postgres 16 in Docker, and confirm `psql`/connection works. No application code yet.
