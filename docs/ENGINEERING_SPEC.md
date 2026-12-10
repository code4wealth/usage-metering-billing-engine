# Engineering Spec (code-level contracts)

Code-level contracts for the local implementation. Accepted amendments are in `docs/DECISIONS.md`; verification and owner acceptance are tracked in `docs/PROGRESS.md`.

## 1. Technology and versions
- Python 3.12, FastAPI, Pydantic v2 + pydantic-settings, SQLAlchemy 2.0 **async** (`AsyncSession`, `create_async_engine`) with **psycopg 3** (`postgresql+psycopg://`), Alembic (sync runner using the same driver), APScheduler 3.x (`AsyncIOScheduler`), Stripe Python SDK, Pytest + pytest-asyncio + httpx + pytest-cov.
- Versions are **pinned from what is actually installed** (`pip freeze`) in Phase 1. Never type a version from memory.
- The Stripe SDK call style is sync: call it with `asyncio.to_thread(...)`, never directly in the event loop and never while holding a DB lock/transaction.
- Before using any library function you are not 100% sure of, check the installed package (`python -c "import x; help(x.y)"`) or official docs. Do not guess signatures.

## 2. Configuration (env vars, validated at startup by pydantic-settings)

| Var | Meaning | Notes |
|---|---|---|
| APP_ENV | development/test/production | |
| LOG_LEVEL | INFO default | |
| DATABASE_URL | async SQLAlchemy URL | `postgresql+psycopg://...` |
| PRO_PRICE_MICRO_USD | Pro monthly base fee in µ$ | required; no code default |
| INPUT_RATE_MICRO_PER_MILLION | µ$ per 1M input tokens | required |
| OUTPUT_RATE_MICRO_PER_MILLION | µ$ per 1M output tokens | required |
| STRIPE_SECRET_KEY | `sk_test_...` only | app refuses to start if it does not start with `sk_test_` |
| STRIPE_WEBHOOK_SECRET | `whsec_...` | CLI secret differs from dashboard endpoint secret |
| STRIPE_PRO_PRICE_ID | `price_...` | |
| STRIPE_CHECKOUT_SUCCESS_URL / STRIPE_CHECKOUT_CANCEL_URL | Server-configured HTTP(S) redirect URLs | Default `http://localhost:8000/docs`; never supplied by the client |
| RATE_LIMIT_PER_MINUTE | per key (or per IP for unauthenticated) | in-memory |
| IDEMPOTENCY_TTL_HOURS | default 24 | |

Plan rows are seeded by `scripts/seed_plans.py` from these values. Free: 1,000 calls, 100,000 tokens, base fee 0. Pro: 50,000 calls, 5,000,000 tokens, base fee `PRO_PRICE_MICRO_USD`.

## 3. API keys
- Format: `ume_<prefix8>_<secret43>`. `prefix8` = 8 random chars from `[a-z0-9]`; `secret43` = `secrets.token_urlsafe(32)` (43 chars, 256 bits).
- Stored: `key_prefix` (unique) and `key_hash = sha256(full_key).hexdigest()`.
- Verify: look up by prefix → compare `hmac.compare_digest(sha256(presented), stored)`. All failures return the same 401 body.
- The plaintext appears exactly once, in the creation response. Never log it, never store it.

## 4. Periods and Retry-After
- Period = UTC calendar month. `period_start` = first day of month (DATE). Helper in `app/utils/time.py`.
- `Retry-After` = whole seconds from now (UTC) to the first instant of next UTC month.
- Known answers: now `2028-02-29T12:00:00Z` → `43200`; now `2026-12-31T23:59:30Z` → `30`.
- Quota periods are independent of Stripe's billing period (decision D-11). `subscriptions.current_period_*` mirrors Stripe and is informational.

## 5. Quota gate (the core invariant)

Step 1: ensure the counter row exists
```sql
INSERT INTO usage_counters (tenant_id, period_start, api_calls_used, tokens_used)
VALUES (:t, :p, 0, 0) ON CONFLICT (tenant_id, period_start) DO NOTHING;
```
Step 2: one conditional update; limits are **scalar parameters fetched earlier**, never joined here
```sql
UPDATE usage_counters
SET api_calls_used = api_calls_used + 1, tokens_used = tokens_used + :tokens
WHERE tenant_id = :t AND period_start = :p
  AND api_calls_used + 1 <= :call_limit
  AND tokens_used + :tokens <= :token_limit
RETURNING api_calls_used, tokens_used;
```
Zero rows → quota exceeded → rollback → 429. Which code: if `calls_used + 1 > call_limit` then `quota_calls_exceeded`, else `quota_tokens_exceeded` (determine with a follow-up read **after** rollback; the read is only for the error code, never for the decision).
Rules: no Stripe/network calls inside the transaction; no `SELECT` then `UPDATE`; no joins in the UPDATE.

## 6. Idempotency (decision P-7: single transaction)
Canonical request hash = `sha256(method + "\n" + path + "\n" + canonical_json(body))` where `canonical_json` = `json.dumps(obj, sort_keys=True, separators=(",", ":"))`. The key header is not part of the hash.

Inside the request transaction:
```sql
INSERT INTO idempotency_records (id, tenant_id, idem_key, request_hash, state, expires_at)
VALUES (:id, :t, :k, :h, 'in_progress', now() + interval '24 hours')
ON CONFLICT (tenant_id, idem_key) DO NOTHING RETURNING id;
```
- Returned a row → this request owns the key; continue to the quota gate.
- No row → another committed request owns it. Read it: same `request_hash` and `state='completed'` → replay stored status/body with `Idempotency-Replayed: true`; different hash → 422 `idempotency_key_reuse`.
- Because the insert is uncommitted until the owner commits, a truly concurrent duplicate **blocks** on the unique index, then either replays (owner committed) or becomes the owner (owner rolled back). Consequence: v1 never returns 409 `idempotency_in_progress`; two concurrent identical requests both get 200 and exactly one usage record exists.
- A key whose record expired (TTL) is treated as a new request. `usage_records` has **no** unique constraint on `(tenant_id, idempotency_key)` (decision P-8); the column is informational.
- Rejected requests (429) roll back the whole transaction, including the idempotency row, so a retry after the quota resets is processed normally.
- A purge job deletes expired idempotency rows.

## 7. Pricing
```
cost_micro_usd = (input_tokens * input_rate + output_tokens * output_rate + 500_000) // 1_000_000
```
Rates are µ$ per 1M tokens (ints). Only `app/services/pricing.py` rounds. No `float` anywhere in money paths (a test greps for it).

Known-answer tests (use injected rates, not `.env`):

| Rates (in / out µ$ per 1M) | Tokens (in, out) | Expected µ$ |
|---|---|---|
| 2,500,000 / 10,000,000 | 120, 380 | 4,100 |
| 2,500,000 / 10,000,000 | 1, 0 | 3 |
| 500,000 / 0 | 1, 0 | 1 (0.5 rounds up) |
| 499,999 / 0 | 1, 0 | 0 |
| 2,500,000 / 10,000,000 | 0, 5,000,000 | 50,000,000 |

Rounding drift: per-record half-up rounding can exceed the exact aggregate (50,000 one-token calls at 2.5 µ$ = 150,000 µ$ vs exact 125,000 µ$). Accepted under D-2 (flat fee). The invoice usage total is the **sum of ledger rows**, so invoice and ledger always reconcile. Document this in Limitations.

## 8. Billing gate
Evaluated before the metering transaction, read-only, no lock. Recheck the current plan under the shared tenant lock before reserving quota so a concurrent webhook cannot invalidate the initial check. Free subscriptions are active. Mapping: `past_due` → 402 `billing_past_due`; `unpaid` → 402 `billing_unpaid`; cancellation activates a new Free row (D-6). Only `/v1/*` is gated.

## 9. Stripe webhook handling

| Event | Action |
|---|---|
| checkout.session.completed | Reconcile the matching enrollment and configured Pro price; link customer/subscription on a qualifying provider state |
| invoice.paid | Mark the provider receipt paid, record actual payment allocations, and sync the subscription from Stripe |
| invoice.payment_failed | Mark an outstanding receipt past due, retain any partial payments, and sync the subscription from Stripe; a settled receipt stays paid |
| customer.subscription.updated | Sync status (`active`/`past_due`/`unpaid`) and period fields |
| customer.subscription.deleted | Subscription `canceled`; activate Free row (same transaction) |
| anything else | store, mark `ignored`, return 200 |

Rules: verify signature on raw bytes first; unique `(provider, event_id)`; handlers are **state-based** (set the state the event implies, never "+1"); `event.created` has 1-second resolution, so when two events could be ordered ambiguously, **fetch the live Subscription from Stripe before opening the DB transaction** and apply its state; enforce monotonic transitions in SQL (never move `canceled` back to `active`). Handler error → rollback, `failed`, HTTP 500 so Stripe retries.

## 10. Scheduler (month-end invoicing, FR-20)
```python
scheduler = AsyncIOScheduler(timezone="UTC")
scheduler.add_job(close_previous_period, CronTrigger(day=1, hour=0, minute=0, second=5, timezone="UTC"),
                  id="close_period", coalesce=True, max_instances=1, misfire_grace_time=3600, replace_existing=True)
```
The job closes the **previous** month. A tenant lock, the unique `(tenant_id, period_start)` insert, and a fresh ledger sum make reruns safe. A webhook can create the statement before month close. The UTC `CronTrigger` is constructed with named fields.

D-22: test overlap against `started_at`/`ended_at`, not the latest provider renewal window. For a new statement `total_micro_usd = base_fee_micro_usd`; the usage subtotal is the informational ledger sum. Stripe receipts and payment allocations have their own amounts in µ$. Historical statements retain their original formula. See `DATABASE.md` for the migration and accounting examples in `README.md`.

## 10b. Idempotency purge job
Daily job at `03:00 UTC` deletes `idempotency_records WHERE expires_at < now()`.

## 11. Sessions and transactions
- One `AsyncSession` per request via a dependency. Billable path: `async with session.begin():` around steps from idempotency insert to completion.
- Never share a session between tasks. Concurrency tests create one session per task, and size `pool_size + max_overflow` above N so all N contend on the row lock.
- Customer-facing repository reads derive `tenant_id` from the authenticated key and scope directly or through the statement. Internal key verification, signed Stripe binding, scheduler enumeration and TTL cleanup have their own scopes.

## 12. Error catalog
`invalid_api_key` (401) · `billing_past_due`, `billing_unpaid` (402) · `not_found` (404) · `email_taken`, `already_subscribed` (409) · `validation_error`, `idempotency_key_reuse` (422) · `quota_calls_exceeded`, `quota_tokens_exceeded` (429) · `rate_limited` (429) · `invalid_signature` (400, webhook) · `internal_error` (500). Body shape: `{"error": {"code", "message", "request_id"}}`. Never leak stack traces or SQL.

## 13. Test matrix (local results in PROGRESS.md; owner acceptance tracked separately)

| ID | Scenario | Expected |
|---|---|---|
| TC001 | Register tenant | 201, Free subscription, key returned once |
| TC002 | Key storage | Plaintext not in DB or logs; only hash and prefix |
| TC003 | Valid key / revoked key | 200 / 401 |
| TC004 | Free on signup | plan free, status active |
| TC005 | Simulate creates record | one `usage_records` row |
| TC006 | Call counting | `api_calls_used` +1 per accepted call |
| TC007 | Token counting | `tokens_used` += input+output |
| TC008 | Pricing known answers | table in §7 |
| TC009 | Free call limit | 1,001st call → 429 + Retry-After |
| TC009b | Free token limit | call that would pass 100,000 tokens → 429 `quota_tokens_exceeded` |
| TC010 | Duplicate key, same body | replay, one record, `Idempotency-Replayed: true` |
| TC011 | N concurrent requests near limit | usage never exceeds limit; accepted count = remaining |
| TC011b | 2 concurrent identical idempotent requests | both 200, exactly one usage record |
| TC012 | past_due / unpaid | 402 with correct code; `/usage` still 200 |
| TC013 | Webhooks | bad signature 400; duplicate event no-op; state synced |
| TC013b | Out-of-order subscription events | final state correct (live fetch / monotonic rule) |
| TC014 | Usage reports | `/usage`, `/usage/history` correct, tenant-scoped |
| TC015 | Tenant isolation | other tenant's ID → 404 |
| TC016 | Same key, different body | 422 `idempotency_key_reuse` |
| TC017 | `docker compose up` | API + Postgres healthy |
| TC018 | Month rollover | new `period_start` row; counters start at 0; Retry-After values per §4 |
| TC019 | Scheduler idempotency | running the close job twice yields one invoice per tenant-period |
| TC020 | Late retry after TTL | treated as new request; no IntegrityError |

Results are reported only from real pytest runs. Never invent counts, coverage, or screenshots.
