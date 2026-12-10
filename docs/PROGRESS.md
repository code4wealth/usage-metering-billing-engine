# Progress Tracker

Status values: Not Started · In Progress · Completed · Blocked.
A task is marked complete only after the owner verifies it.

| Phase | Name | Status |
|---|---|---|
| 0 | Understanding and planning | In Progress (pack v0.2 with spec and diagrams; D-11..D-16 accepted by owner; owner read-through and scope confirmation still open) |
| 1 | Development environment | **Completed** — owner said "Phase 1 verified". Steps 1.1–1.6 verified from owner-pasted output; commits `a7168f2` (pinned `requirements.txt` + `docker-compose.yml`) and `144e129` (app/tests/scripts skeleton) are on `origin/main`. One gap recorded honestly: the 10-package import check was never pasted, only `ast.parse` syntax validation |
| 2 | FastAPI fundamentals | In Progress — Batch A (D-17) code and tests written; agent-run in the sandbox `.venv`: `62 passed, 8 skipped` (the skips are the Postgres-only integration tests). Owner's Windows re-run pending |
| 3 | Database integration | In Progress — 10 models, async engine/session, hand-written revision `0001_initial_schema`, `scripts/seed_plans.py`; verified offline (DDL render, alembic `--sql` up and down, migration≡models diff). Owner-run items 3.10/3.11 pending |
| 4 | Tenant management | Not Started |
| 5 | API key authentication | Not Started |
| 6 | Subscription management | Not Started |
| 7 | Usage metering | Not Started |
| 8 | Quota enforcement | Not Started |
| 9 | Idempotency | Not Started |
| 10 | Pricing and billing | Not Started |
| 11 | Webhook integration | Not Started |
| 12 | Usage reporting | Not Started |
| 13 | Automated testing | Not Started |
| 14 | Dockerization | Not Started |
| 15 | Documentation | Not Started |

## Completed tasks
- Phase 1, Step 1.1 — Docker engine reachable: `docker ps` returned the container table and `docker info --format "{{.ServerVersion}}"` returned `29.10.1` (owner-pasted output).
- Phase 1, Step 1.2 — Python 3.12.16 uv interpreter; `.venv` created and active (`python --version` → `Python 3.12.16`). Python 3.14.10 remains installed and unused (owner-pasted output).
- Phase 1, Step 1.3 — git identity set globally; repo on `main`; `.gitignore` confirmed to block `.env` and `.venv/` (`git check-ignore -v`); planning pack already committed and merged on `origin/main`, so the new commit was a no-op (owner-pasted output).
- Phase 1, Step 1.4 — dependencies installed into `.venv` and pinned with `pip freeze`. First install resolved SQLAlchemy 2.1.10, psycopg 3.3.9, fastapi 0.165.1, alembic 1.20.1, APScheduler 3.11.3, stripe 17.1.0 (owner-pasted output). **Mismatch found:** SQLAlchemy 2.1.10 vs locked 2.0, and greenlet absent → resolved by D-15.
- Phase 1, Step 1.4b — D-15 applied: `SQLAlchemy[asyncio]>=2.0,<2.1` installed. Real result (owner-reported): SQLAlchemy 2.0.59, greenlet 3.5.6 via cp312 wheels; `requirements.txt` re-frozen inside the project with no BOM, listing alembic 1.20.1, APScheduler 3.11.3, fastapi 0.165.1, greenlet 3.5.6, psycopg 3.3.9, psycopg-binary 3.3.9, SQLAlchemy 2.0.59, stripe 17.1.0.
- Phase 1, Step 1.5 — PostgreSQL 16 in Docker Compose. Owner-reported real output: service `db`, container `metering-db`, health `healthy`, restart count `0`, port `5432`, and `docker compose exec db psql -U metering -d metering -c "SELECT version();"` → `PostgreSQL 16.16 on x86_64-pc-linux-musl` / `(1 row)`. `docker-compose.yml` uses the named volume, healthcheck, `restart: unless-stopped` and credentials from `.env`.
- Phase 1, Step 1.4c — commit `a7168f2 chore: pin dependencies, add postgres compose service` (`requirements.txt`, `docker-compose.yml`; `git diff --cached --check` clean). First created as `5b41366`, rewritten to `a7168f2` by the rebase onto `c0d9f7a`; pushed to `origin/main`.
- Phase 1, Step 1.6 — `app/`, `tests/`, `scripts/` skeleton from `docs/ARCHITECTURE.md` §12: 27 files — 13 docstring-only modules, 10 empty `__init__.py`, 3 `tests/*/.gitkeep`, `scripts/seed_plans.py`. Owner-pasted evidence: `every app/*.py parses`; `app/services/pricing.py` docstring reads "Implemented in Phase 7 (D-16)"; `python scripts\seed_plans.py` raised `NotImplementedError` as designed; no business logic anywhere. Commit `144e129`, pushed (`c0d9f7a..144e129 main -> main`). **Gap, recorded not hidden:** the 10-package import check was not pasted. The `__init__.py` files being empty is inferred from the commit's own `27 files changed, 22 insertions(+)` (13 module docstrings + 9 lines of `seed_plans.py` = 22, leaving 0 for the `__init__.py`/`.gitkeep` files) plus git's `(100%)` rename detection; empty `__init__.py` is valid Python packaging, so no rework is needed.
- Phase 1, Step 1.6b — the 10-package import check that had never been pasted is now evidenced: owner-pasted `all 10 packages import OK`. ROADMAP 1.6b ticked.
- Batch A (Phases 2+3), settings and app factory — `app/core/config.py` (`Settings`, `get_settings`, fail-fast validators, secret-masking `__repr_args__`), `app/core/logging.py` (stdlib JSON lines to stdout), `app/core/errors.py` (spec §12 catalog + `{"error": {...}}` envelope + handler registration), `app/core/security.py` (deliberate stub until Phase 5), `app/middleware/request_id.py`, `app/api/routers/health.py`, `app/main.py` (`create_app()` + module-level `app`; configuration validated in the lifespan so importing the module never needs a `.env`).
- Batch A, database layer — `app/db/base.py` (`Base`, `NAMING_CONVENTION`, `TIMESTAMPTZ`, `MICRO_USD`, `UUID_TYPE`, `utcnow()`, `new_uuid()`), `app/db/engine.py`, `app/db/session.py` (`expire_on_commit=False`, `autoflush=False`, `ping()`), 8 model modules / 10 tables in `app/models/`, `alembic.ini`, `migrations/env.py`, `migrations/versions/0001_initial_schema.py`, `migrations/README`, `scripts/seed_plans.py`.
- Batch A, tests — `pytest.ini` (asyncio auto mode, `integration` marker, `error::DeprecationWarning:app.*`), `tests/conftest.py`, `tests/unit/{test_config,test_health,test_request_id,test_errors,test_models_metadata,test_migration_matches_models}.py` (62 tests), `tests/integration/{conftest,test_migration}.py` (8 tests, skip when Postgres is unreachable). Agent-run real output: `62 passed, 8 skipped, 1 warning in 0.42s`.
- Batch A, bug found by the new migration≡models test — alembic applies `Base.metadata`'s naming convention to hand-written migrations, so `sa.CheckConstraint(..., name="ck_usage_records_status_valid")` rendered as `ck_usage_records_ck_usage_records_status_valid`. Fixed by declaring the short names in the revision (`name="status_valid"`), exactly as the models do; 16 CHECK names corrected.
- Batch A, offline DDL evidence — `alembic upgrade head --sql` emitted all 10 `CREATE TABLE`s, 5 indexes and the partial unique index `uq_subscriptions_one_live_per_tenant ... WHERE status <> 'canceled'`, plus `INSERT INTO alembic_version (version_num) VALUES ('0001_initial_schema')`. `alembic downgrade 0001_initial_schema:base --sql` emitted 10 `DROP TABLE`s in reverse dependency order and `DELETE FROM alembic_version WHERE ... = '0001_initial_schema'`. Note: `alembic downgrade base --sql` fails with `downgrade with --sql requires <fromrev>:<torev>` — that is alembic's own rule, not a bug in the revision.
- Phase 1, docs sync — PR #2 merged as `715152c`: D-14/D-15/D-16 logged, `already_subscribed` (409) added to PRD §9 / API.md / ENGINEERING_SPEC §12, idempotency purge pinned to `03:00 UTC`, Phase 1 exit checklist added to ROADMAP.

## Remaining tasks
- Owner review of PRD and open questions
- Owner-run, ROADMAP 2.10: `pytest tests/unit -q` in the Windows `.venv`; paste the output
- Owner-run, ROADMAP 3.10: create `metering_test`, `alembic upgrade head`, `pytest tests/integration -q`, then `alembic downgrade base`; paste the output (exact commands in the Batch A report)
- Owner-run, ROADMAP 3.11: `python scripts\seed_plans.py` against `metering`; paste the two plan rows
- Owner decision (Q20): `.env` holds four keys that appear in neither spec §2 nor `.env.example` — `API_KEY_PREFIX_LABEL`, `IDEMPOTENCY_CLAIM_TTL_SECONDS`, `IDEMPOTENCY_RETENTION_HOURS`, `SIGNUP_RATE_LIMIT_PER_HOUR_PER_IP`. `extra="ignore"` currently discards them; they become real settings in Phases 5, 6 and 9
- Phases 4–15

## Bugs
- (none)

## Technical decisions
See `DECISIONS.md`.

## Known limitations
- The agent cannot reach the owner's Docker (`docker: command not found` in the sandbox), so every Postgres-dependent check is handed over as a PowerShell command and stays unticked until the output is pasted (decision Q18-a: no `aiosqlite`, no faked passes).
- Sandbox Python is 3.11.2, the owner's `.venv` is 3.12.16. All pinned package versions match the owner's `pip freeze` exactly (`drift: none`).
- Assumptions recorded in code, all reversible: pool `5 + 10` (spec §11 fixes no numbers); `whsec_`/`price_` prefixes rejected like `sk_test_`; `/health/ready` answers 503 `database: not_configured` when no engine exists (Q9).
- Schema gaps flagged rather than guessed: `webhook_events` has no `tenant_id` column (the ER diagram lists none; DATABASE.md mentions an optional non-FK link) and `payments.status` has no CHECK constraint (no documented value list). Both need an owner decision before Phases 10/11.
- Rate limiting (D-9) is configured but not enforced until Phase 5.

## Pending questions
See open questions in `DECISIONS.md`.
