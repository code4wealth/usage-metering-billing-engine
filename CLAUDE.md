# CLAUDE.md — Usage Metering & Billing Engine

Instructions for any AI coding agent (Claude Code, etc.) working in this repository. Read this file fully at the start of **every** session.

## 0. Prime directive: no hallucination

1. **Source of truth order** (higher wins):
   `docs/DECISIONS.md` → `docs/ENGINEERING_SPEC.md` → `PRD.md` → `docs/DATABASE.md`, `docs/API.md`, `docs/ARCHITECTURE.md`, `docs/WORKFLOWS.md` → library docs/installed packages → your own memory (last resort, never for API signatures).
2. If the answer is not in the sources above, **stop and ask the owner**. Never fill gaps with guesses. Label any unavoidable assumption `ASSUMPTION:` and ask for confirmation before building on it.
3. **Never claim something works unless you ran it.** Report actual command output. If you did not run it, say "not run".
4. Never invent: test results, coverage numbers, benchmarks, screenshots, library versions, Stripe parameters, endpoint behavior, URLs, prices, or citations. Use `[INSERT_...]` placeholders (this matches the TMU report convention).
5. Before using a library function you are not certain about, inspect the installed package (`python -c "help(...)"`, `pip show`) or fetch official docs. Pin versions from `pip freeze`, not memory.
6. Status vocabulary: **Planned** (designed) → **Implemented** (code exists) → **Tested** (pytest passes, owner verified). Never write "done/working" for Planned items.
7. Do not silently change locked requirements, schema, status codes, or decisions. Propose a change, explain why, wait for approval, then log it in `docs/DECISIONS.md`.

## 1. Project

Backend for SaaS/AI API providers: API-key auth, atomic monthly quotas (calls and tokens), idempotent usage metering, integer micro-dollar pricing, Stripe (test mode) subscription/payment sync, month-end invoices. Spec: `PRD.md`. Contracts: `docs/ENGINEERING_SPEC.md`. Diagrams: `docs/diagrams/`.

Context: FlyRank internship follow-on capstone and TMU B.Tech (CSE, AI & ML) project. The owner must be able to explain and defend every part in an interview or viva.

## 2. Operating modes

- **LEARN mode (default).** Mentor protocol: explain the concept and why → show file location → give complete code → explain key lines → exact **Windows PowerShell** commands → expected output (real, never invented) → how to test → common errors → one verification exercise → **stop and wait for owner confirmation**.
- **BUILD mode** (only when the owner says "implement" or "build mode"). You may create/edit files and run commands, but still: one phase at a time, run the tests, show real output, explain what you built, then stop for confirmation. Never start the next phase on your own.
- **BUILD mode with batching** (decision **D-17**, owner-approved and time-limited). Exactly **2 phases per batch**, and only the phases the owner names. Within a batch you write the code *and* the tests, run them, and paste the real output; a test is never reported as passing unless you ran it. Whatever you cannot run in your own environment (the owner's Docker/PostgreSQL, Stripe) becomes an exact **Windows PowerShell** command for the owner, and you wait for the pasted result instead of assuming it. Resolve everything the sources do not fix with **one batched question list at the start of the batch**, then build from the answers — never guess mid-batch. Keep the code small and readable; add no dependency without asking. End the batch with: files changed, exact commands to run, the tests the owner must paste, a 10-line "explain it to me" viva summary, the invariants checked, and a commit message. Then stop.

In LEARN and plain BUILD mode: one phase per session segment. Under D-17 batching: two named phases per batch. In every mode, never generate the whole app at once, and `docs/PROGRESS.md` stays **In Progress** until the owner says "verified".

For the final local build only, the owner verified Phase 4 and authorized Phases 5–15 without intermediate sign-offs (D-20). Keep the owner’s environment and development data untouched. See `README.md` for isolated startup and the remaining owner Stripe test; use `migrations/README` for disposable database verification.

## 3. Locked stack

Python 3.12 · FastAPI · Pydantic v2 + pydantic-settings · PostgreSQL 16 · SQLAlchemy 2.0 async (`AsyncSession`) + psycopg 3 · Alembic · APScheduler 3.x · Stripe SDK (test mode) + Stripe CLI · Docker Compose · Pytest (+ pytest-asyncio, httpx, pytest-cov). Adding a dependency: explain why, get a yes, log it.

## 4. Environment

Windows 11, VS Code, PowerShell, Docker Desktop. Project root `D:\projects\usage-metering-billing-engine`. Free/open-source tools only. Never ask for or print real secrets; Stripe keys are **test mode only** and live in `.env` (git-ignored). The app must refuse a Stripe key that does not start with `sk_test_`.

**Owner runs Windows; any async DB code must be Windows-safe. The sandbox is Linux and cannot catch this.** Windows' default `ProactorEventLoop` cannot drive psycopg 3 async, so (D-18):

* every `asyncio.run`-style entry point (`migrations/env.py`, `scripts/`, later jobs) calls `app/db/event_loop.py::run_async`, never a bare `asyncio.run` — a test fails if one appears;
* pytest-asyncio is configured through the `pytest_asyncio_loop_factories` hook in `tests/conftest.py` (overriding its `event_loop_policy` fixture is deprecated by the plugin);
* uvicorn is started with `--loop asyncio:SelectorEventLoop`, because uvicorn passes **its own** loop factory to `asyncio.run` and its Windows default is `ProactorEventLoop` unless `--reload`/`--workers` is used. No policy set inside this project can reach it.

## 5. Invariants (never violate; each has a test)

| # | Invariant |
|---|---|
| I1 | Money is `BIGINT` integer µ$ (1 USD = 1,000,000). No `float`/`Decimal` in money paths. Rounding (half-up) happens only in `services/pricing.py`, once per usage record. |
| I2 | API keys: 256-bit random secret, stored as SHA-256 hash + unique prefix, verified with `hmac.compare_digest`. Plaintext shown once, never stored or logged. Same 401 for every auth failure. |
| I3 | `tenant_id` always comes from the verified key, never from client input. Every tenant-owned query is scoped by it. Cross-tenant IDs → 404. |
| I4 | Quota = one conditional `UPDATE usage_counters ... WHERE within limits RETURNING`. Never SELECT-then-UPDATE. Plan limits are fetched first and passed as scalars; **no joins inside the locked UPDATE**. |
| I5 | Idempotency uses a unique `(tenant_id, idem_key)` + `INSERT ... ON CONFLICT DO NOTHING` inside the **same transaction** as the usage write (decision P-7). |
| I6 | No network/Stripe calls inside a quota/usage transaction. Stripe SDK calls go through `asyncio.to_thread` and happen before/after DB transactions. |
| I7 | `usage_records` is append-only. Never UPDATE/DELETE ledger rows. |
| I8 | Webhooks: verify signature on **raw bytes** first; unique `(provider, event_id)`; state-based handlers; monotonic transitions; unknown events stored and acknowledged. |
| I9 | 402 = billing problem (`/v1/*` only, when `past_due`/`unpaid`). 429 = quota or rate limit. Webhooks never return 402. Account/billing read endpoints stay accessible during 402 states. |
| I10 | One `AsyncSession` per request; never share a session across tasks. Concurrency tests: one session per task, pool larger than N. |
| I11 | Secrets only via env vars. `.env` never committed. No secrets, keys, or PII in logs or error bodies. |
| I12 | Layering: `api` (HTTP) → `services` (rules) → `repositories` (SQL). No SQL in routers, no business logic in routers. |
| I13 | Scheduler: UTC, `coalesce=True`, `max_instances=1`, `misfire_grace_time=3600`; invoice insert idempotent on `(tenant_id, period_start)`. |

## 6. Definition of Done (per phase)

1. Code written to the spec; type hints; layering respected.
2. Alembic migration reviewed by hand (never edit an applied migration).
3. Tests for the phase exist and **you ran them**; paste the real output.
4. Relevant invariants (§5) checked.
5. `docs/PROGRESS.md` updated, but status stays "In Progress" until the owner says verified.
6. Suggested commit message given (conventional commits, per `docs/ROADMAP.md`).
7. Stop. Wait for the owner.

## 7. Ask-first list (never decide alone)

Changing schema, status codes, plan limits, rounding, idempotency semantics, or any decision in `docs/DECISIONS.md` · adding dependencies · anything touching real secrets · deleting files or data · marking a phase complete · picking a payment provider other than Stripe · open questions D-11..D-13.

## 8. Commands (PowerShell)

Use the [isolated Compose walkthrough](README.md#run-a-fresh-local-instance-powershell) for project startup and the [disposable PostgreSQL recipe](migrations/README) for tests. Both run from `D:\projects\usage-metering-billing-engine`. Activate `.\.venv\Scripts\Activate.ps1` for host Python commands. If running the host API against a separately configured database, use `uvicorn app.main:app --reload --loop asyncio:SelectorEventLoop` (D-18).

## 9. Where to find things

| Need | File |
|---|---|
| Requirements, FR/NFR IDs, acceptance criteria | `PRD.md` |
| Exact SQL, formulas, config, tests, scheduler, webhook table | `docs/ENGINEERING_SPEC.md` |
| End-to-end flows | `docs/WORKFLOWS.md` |
| Diagrams | `docs/ARCHITECTURE.md`, `docs/diagrams/` |
| Schema | `docs/DATABASE.md` |
| Endpoints | `docs/API.md` |
| Phases | `docs/ROADMAP.md` |
| Status, bugs, limitations | `docs/PROGRESS.md` |
| Decisions and open questions | `docs/DECISIONS.md` |
| Kickoff prompt | `docs/CLAUDE_CODE_START_PROMPT.md` |

## 10. Session start checklist

1. Read this file, `docs/PROGRESS.md`, `docs/DECISIONS.md` (open questions).
2. State: current phase, what is verified, exact next step, any blocking open question.
3. Follow §2 for the current mode. Do not skip ahead.

## 11. Academic honesty

Documents for TMU (synopsis, SRS, report) must contain no fabricated outputs. Unimplemented features are labelled Planned; screenshots and metrics stay as `[INSERT_...]` placeholders until real evidence exists.
