# Decision Log

Statuses: **Accepted** (locked) · **Accepted default** (recommended default applied; owner may veto before Phase 1) · **Open** (needs owner input). Agents must not reverse an Accepted decision without owner approval.

## Accepted (fixed requirements)
| ID | Decision | Reason |
|---|---|---|
| A-1 | Modular monolith | No need for microservices |
| A-2 | Python 3.12, FastAPI, PostgreSQL 16, SQLAlchemy 2.0, Alembic, Docker Compose, Pytest | Fixed requirement |
| A-3 | Stripe test mode + Stripe CLI | Locked capstone requirement |
| A-4 | APScheduler | Locked capstone requirement |
| A-5 | Quota period: UTC calendar month | Locked capstone requirement |
| A-6 | Money: BIGINT micro-dollars | Fixed requirement |
| A-7 | Free 1,000 calls / 100k tokens; Pro 50,000 / 5M; Pro price configurable | Fixed requirement |

## Accepted defaults: owner decisions D-1 to D-10
| ID | Decision | Why (from the research brief) |
|---|---|---|
| D-1 | Pro hard-stops at 429 at its limits | Overage billing would break the single-statement atomic gate |
| D-2 | Pro invoice = flat monthly fee; metered usage cost recorded for reporting | Avoids billing disputes from per-record rounding drift |
| D-3 | `simulate` takes token counts up front | Keeps the quota check single-pass and atomic |
| D-4 | `/tenants/me` and `/tenants/{tenant_id}` (404 on mismatch) | Clear IDOR negative test |
| D-5 | Public `POST /tenants`, rate-limited | Lets reviewers self-serve |
| D-6 | Canceled Pro falls back to Free (new Free row activated in the same transaction) | Partial unique index allows it because the canceled row is excluded |
| D-7 | Stripe Pro Price ID created in test dashboard, stored in `.env` | Secrets never in repo |
| D-8 | 402/429 rejections are structured-log only | Keeps the ledger clean; no retry-storm bloat |
| D-9 | In-memory per-key rate limiter; exempt `/webhooks/stripe`, `/health`, `/health/ready` | Stripe retries must never be throttled |
| D-10 | Repo `usage-metering-billing-engine`, public | Reviewer access; `.gitignore` blocks `.env` before first commit |

## Accepted defaults: traps found by the research brief
| ID | Decision | Detail |
|---|---|---|
| P-7 | **Idempotency: single transaction, blocking replay** | Insert + counter + ledger + completion in one transaction. A concurrent duplicate blocks on the unique index, then replays or becomes owner. No 409 `idempotency_in_progress` in v1. Test TC011b. Alternative (separate claim transaction for instant 409) rejected: adds stale-lock recovery. |
| P-8 | **Drop unique on `usage_records(tenant_id, idempotency_key)`** | Idempotency rows expire (24 h); a permanent unique would raise IntegrityError on a late retry. Expired key = new request. Documented limitation. |
| P-9 | **Per-record half-up rounding kept** | Drift (up to 20% on 1-token calls) is harmless under D-2; invoice usage total = sum of ledger rows so it reconciles. Document in Limitations. |
| P-10 | **Scheduler hardening** | UTC, `coalesce=True`, `max_instances=1`, `misfire_grace_time=3600`, day 1 00:00:05 closes previous month, idempotent invoice insert. |
| P-11 | **Webhook ordering** | State-based handlers; fetch live Subscription from Stripe (before opening the DB transaction) when ordering is ambiguous; monotonic transitions in SQL; never rely on `event.created` alone. |
| P-12 | **No partitioning in v1** | Partitioning needs composite keys including `requested_at`; listed in Limitations/Future scope. |
| P-13 | **Concurrency tests use one session per task**, pool sized above N | Shared `AsyncSession` across tasks is unsafe. |
| P-14 | **No Stripe/network calls inside quota transactions** | Short transactions limit lock waits and bloat. Stripe calls via `asyncio.to_thread`. |
| P-15 | **Async stack**: SQLAlchemy `AsyncSession` + psycopg 3, async FastAPI | Matches report §4.3 and pytest-asyncio plan. |
| P-1..P-6 | SHA-256 key hashing with 256-bit secrets; counters table + atomic UPDATE; rates as µ$ per 1M tokens; single rounding point; no `users` table; account reads stay open during 402 | From the Planning Pack |

## Accepted (owner-confirmed D-11 to D-19)
| ID | Decision | Reason |
|---|---|---|
| D-11 | Keep quota (UTC calendar month) decoupled from Stripe's billing period | Stripe period is informational; quota resets on UTC calendar month |
| D-12 | Pro price is USD 49/month (`PRO_PRICE_MICRO_USD=49000000`) | Confirmed by owner |
| D-13 | Owner creates Stripe test product/price in dashboard and supplies only `STRIPE_PRO_PRICE_ID` | Agent never sees secret keys |
| D-14 | The project uses a uv-managed Python 3.12.16 virtual environment at `.venv`. Python 3.14 stays installed on the machine but is not used. Always activate `.venv` (`.\.venv\Scripts\Activate.ps1`) before running any project command. | Matches locked stack A-2 |
| D-15 | Pin `SQLAlchemy[asyncio]>=2.0,<2.1`. Revisit the 2.1 upgrade after Phase 13, when a real test suite exists. | greenlet is not installed by default on 2.1 (it moved behind the `[asyncio]` extra) and the spec is locked to 2.0 (A-2). Owner chose Option A. Real result on the owner machine: SQLAlchemy 2.0.59 + greenlet 3.5.6, cp312 wheels |
| D-16 | `app/services/pricing.py` (the pure token→µ$ functions and the single rounding point) is implemented in **Phase 7**, not Phase 10. Phase 10 keeps invoices, period close and the scheduler. | Phase 7 delivers the `/v1/usage/simulate` endpoint and `usage_records` rows, and both carry `cost_micro_usd` (`docs/API.md` §13, invariant I1). The ledger cannot be written without pricing, so pricing must exist by Phase 7 |
| D-17 | **BUILD mode with batching** (owner-approved, time-limited). The agent may work on **2 phases per batch**, named by the owner; writes the code *and* the tests itself, runs them, and shows real output — never claiming a test passed unless it ran it. Anything the agent cannot run (the owner's Docker/PostgreSQL, Stripe) is handed to the owner as an exact PowerShell command, and the agent waits for the pasted output. Invariants I1–I13 and `docs/ENGINEERING_SPEC.md` still bind in full. Anything not fixed by the sources is resolved with **one batched question list at the start of the batch**, after which the batch proceeds on the answers — no guessing. Code stays small and readable; no new dependency without asking. Each batch ends with: files changed, exact commands to run, the tests the owner must paste, a 10-line "explain it to me" viva summary, the invariants checked, and a commit message — then stop. `docs/PROGRESS.md` stays **In Progress** until the owner says "verified". | Owner has limited time and asked for batched delivery; CLAUDE.md §2 updated to match |
| D-18 | **Windows-safe async entry points.** The owner runs Windows 11 / Python 3.12.16; the agent's sandbox is Linux and cannot reproduce Windows event-loop behaviour. Windows' default `ProactorEventLoop` does not support the socket reader/writer hooks psycopg 3 async needs, so it fails with `psycopg.InterfaceError: Psycopg cannot use the 'ProactorEventLoop' to run in async mode`. Fix, in one place: `app/db/event_loop.py` provides `selector_loop_factory()` (`asyncio.SelectorEventLoop` on win32, `None` = platform default elsewhere) and `run_async(coro)`, which runs a coroutine on `asyncio.Runner(loop_factory=...)`. Every entry point uses it: `migrations/env.py`, `scripts/seed_plans.py`, and `tests/conftest.py` via pytest-asyncio's `pytest_asyncio_loop_factories` hook. **uvicorn is not reachable this way** — it passes its own loop factory to `asyncio.run` (`uvicorn/_compat.py`), and `uvicorn/loops/asyncio.py` returns `ProactorEventLoop` on win32 unless `use_subprocess` (i.e. `--reload` or `--workers > 1`), so the run command pins `--loop asyncio:SelectorEventLoop` (accepted by `Config.get_loop_factory` as a free import string). Also fixed in the same batch: `python scripts\seed_plans.py` failed with `ModuleNotFoundError: No module named 'app'` because Python puts `scripts/` on `sys.path[0]`; the script now inserts `Path(__file__).resolve().parents[1]`. | Owner-pasted real output (two failures) plus a hand-proved workaround: `asyncio.set_event_loop_policy(asyncio.WindowsSelectorEventLoopPolicy())` made `alembic upgrade head` succeed. `loop_factory` was chosen over the policy because CPython deprecates the whole policy system in 3.14 (removal in 3.16) and recommends exactly `asyncio.run(main(), loop_factory=asyncio.SelectorEventLoop)`; `loop_factory` on `asyncio.run` is new in 3.12 (What's New 3.12, gh-99388) and `asyncio.Runner(loop_factory=...)` exists since 3.11, so `run_async` works on 3.11 and 3.12+. pytest-asyncio 1.5.0 still needs a policy object *or* its hook; the hook is used because overriding its `event_loop_policy` fixture emits `PytestDeprecationWarning`.
| D-19 | **Phase 4 tenant contract.** Use Pydantic `EmailStr` with the owner-approved `email-validator` dependency for normalized addresses and offline syntax checks. Enforce uniqueness in PostgreSQL. Profiles expose `tenant_id`, `name`, `email`, `created_at`. PATCH accepts at least one non-null name/email field. Public signup uses `RATE_LIMIT_PER_MINUTE` per IP. Implement the first key and profile authentication now; additional-key management and per-key rate limiting remain Phase 5. | Owner verified Phases 2–3 and chose Phase 4 alone. `pip freeze` in the project venv reported `email-validator==2.4.0` and its new dependency `dnspython==2.9.2`. |

## Accepted for the final local build

| ID | Owner decision |
|---|---|
| D-20 | Phase 4 is verified. Proceed through Phases 5–15 in order without intermediate sign-offs. Keep work local; final acceptance stays with the owner. Database verification uses fresh disposable PostgreSQL 16, removed afterwards. Leave the owner's `.env`, `metering-db` and development databases untouched. |
| D-21 (Q21 resolved) | Use USD 49/month (`49000000` µ$) for Pro, and `2500000` / `10000000` µ$ per million input/output tokens. The existing development Pro row is USD 20 with rates `1500000` / `3500000`; do not rewrite it. |
| D-22 | One statement per tenant per UTC calendar month: USD 49 if Pro overlapped the month, otherwise USD 0. Usage cost is informational. Track entitlement start/end independently of Stripe's current renewal period. Keep each Stripe invoice and its actual payments under the statement, including multiple receipts after cancellation and rejoining. Use forward migrations and preserve historical amounts. |
| D-23 | A new API key may have a label; lists return public UUID, prefix, label and status. Revoke by UUID. Keep `ume_` and disclose plaintext only at creation. |
| D-24 | Use the owner's configured recurring test price and server-side Checkout success/cancel URLs. Opening Checkout alone never grants Pro. Automated verification uses signed test events and a simulated Stripe API; the owner verifies the real test purchase. |

**Q20:** the documented settings control behavior. Signup uses `RATE_LIMIT_PER_MINUTE` per IP; key labels are optional request data; `IDEMPOTENCY_TTL_HOURS` controls claim expiry (default 24). The previous misspelling is accepted for compatibility. Other local `.env` fields are ignored. No implementation question remains. Phase 0 scope confirmation and final acceptance are still owner decisions.

## Report/synopsis sync (items to update in the TMU report)
- §3.3 outputs list and status codes: 409 is `email_taken` (`POST /tenants`) and `already_subscribed` (`POST /subscriptions`) in v1. The idempotency 409 `idempotency_in_progress` stays reserved and is not emitted (P-7).
- §4.1B: record decision P-7 as chosen (single transaction, blocking replay).
- §4.1F: mark D-1..D-10 accepted defaults; add P-8 (unique dropped) and D-11.
- §4.3: link TC009b, TC011b, TC013b, TC018, TC019 and TC020 to the live test evidence in `PROGRESS.md`.
- Replace Mermaid-free diagrams with the rendered figures in `docs/diagrams/` if you want updated visuals.
- Keep all `[INSERT_...]` placeholders until real evidence exists.
