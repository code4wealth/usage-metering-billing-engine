# Database Design (Planned)

PostgreSQL 16, SQLAlchemy 2.0, Alembic. All timestamps `TIMESTAMPTZ` stored in UTC. All money `BIGINT` micro-dollars (µ$). Primary keys are UUIDs (v4) unless noted.

## ER diagram

![ER diagram](diagrams/11_er_diagram.png)

Source: `docs/diagrams/src/11_er_diagram.dot` (Graphviz). Relationships: tenant owns api_keys, subscriptions, usage_counters, usage_records, idempotency_records and invoices; plans define subscriptions; api_keys are referenced by usage_records; subscriptions are invoiced; invoices have payments; webhook_events optionally relate to a tenant (not an FK).

## Tables

### tenants
**Purpose:** the customer account (also the isolation boundary). **Constraints:** `email` unique; `stripe_customer_id` unique, nullable. **Index:** unique on email.
**Why no `users` table:** v1 has no human logins; tenant + API keys is enough.

### api_keys
**Purpose:** credentials. **Key format (proposed):** `ume_<prefix8>_<secret43>` where the secret is 32 random bytes, URL-safe base64.
**Columns:** `key_prefix` (unique, lookup), `key_hash` (SHA-256 hex of the full key), `revoked_at` (soft revoke), `last_used_at`.
**FK:** `tenant_id → tenants.id ON DELETE CASCADE`. **Index:** unique `key_prefix`; index `tenant_id`.
**Rule:** plaintext never persisted.

### plans
**Purpose:** Free and Pro definitions. Limits live here, not in code. Seeded by `scripts/seed_plans.py`.
**CHECK:** limits ≥ 0, prices ≥ 0. Free `base_price_micro_usd = 0`. Pro price is read from config at seed time (no invented default).

### subscriptions
**Purpose:** a tenant's plan + billing status. `current_period_*` mirrors Stripe's billing period and is informational; **quota periods are always UTC calendar months** in `usage_counters` (D-11).
**CHECKs:** `status IN ('active','past_due','unpaid','canceled')`.
**Constraint:** partial unique index on `(tenant_id) WHERE status <> 'canceled'` so a tenant has one live subscription.
**FKs:** `tenant_id`, `plan_id`.

### usage_counters
**Purpose:** fast, atomic monthly totals (the thing quota updates hit). **PK:** `(tenant_id, period_start)`.
**CHECK:** `api_calls_used >= 0`, `tokens_used >= 0`. Row is created with `INSERT ... ON CONFLICT DO NOTHING` on first use in a period.
**Atomic update:**
```sql
UPDATE usage_counters
SET api_calls_used = api_calls_used + 1,
    tokens_used    = tokens_used + :tokens
WHERE tenant_id = :t AND period_start = :p
  AND api_calls_used + 1 <= :call_limit
  AND tokens_used + :tokens <= :token_limit
RETURNING api_calls_used, tokens_used;   -- 0 rows => quota exceeded => 429
```
Postgres row-level locking serializes concurrent updates on the same row, which is why this cannot be bypassed.

### usage_records (append-only ledger)
**Purpose:** audit trail and billing source.
**Constraints:** `request_id` unique; `total_tokens = input_tokens + output_tokens` (CHECK); tokens and cost ≥ 0; `status IN ('succeeded','failed')`.
**No unique constraint on `(tenant_id, idempotency_key)`** (decision P-8). Exactly-once is enforced by `idempotency_records` within its TTL; the column here is informational. A unique here would raise IntegrityError for a late retry after the idempotency row expires.
**Indexes:** `(tenant_id, requested_at DESC)` for history; `(tenant_id, requested_at)` for period sums.
**Scale note:** v1 is **not** partitioned. PostgreSQL requires every PRIMARY KEY / UNIQUE constraint on a partitioned table to include the partition key, so future monthly partitioning by `requested_at` needs `id` and `request_id` to become composite keys with `requested_at`. List this under Limitations.

### idempotency_records
**Purpose:** dedupe retries. **Unique:** `(tenant_id, idem_key)`. `request_hash` = SHA-256 of `method\npath\ncanonical_json(body)`. `state IN ('in_progress','completed')`; in v1 `in_progress` exists only inside the owning uncommitted transaction. `expires_at` (default 24 h) drives a daily purge job.

### invoices / payments
**Purpose:** internal billing history mirrored from Stripe. `invoices` unique `(tenant_id, period_start)`; `status IN ('draft','open','paid','past_due','void')`. `payments` references invoice.
`total_micro_usd = usage_cost_micro_usd + base_fee_micro_usd` (CHECK).

### webhook_events
**Purpose:** dedupe + audit of provider events. **Unique:** `(provider, event_id)`. `status IN ('received','processed','failed','ignored')`.

## Multi-tenant isolation
Shared database, shared schema, `tenant_id` on every tenant-owned table. Every repository method requires `tenant_id` as a parameter. Tests prove tenant A gets 404 for tenant B's IDs. (Optional hardening later: Postgres row-level security.)

## Money
1 USD = 1,000,000 µ$. Display: `usd = micro // 1_000_000`, remainder shown as 6-decimal string built from integers (never float).
Cost formula:
```
cost_µ$ = (input_tokens * input_rate + output_tokens * output_rate + 500_000) // 1_000_000
```
where rates are µ$ per 1M tokens. The `+500_000` implements half-up rounding. Rates are configuration; no real-world prices are assumed.

## Sample records (illustrative placeholders)

| table | row |
|---|---|
| plans | free, 1000, 100000, 0 · pro, 50000, 5000000, `$PRO_PRICE_MICRO_USD` |
| tenants | Acme Labs, dev@acme.example |
| subscriptions | Acme → free, active, 2026-11-01 → 2026-12-01 |
| usage_records | request 0b1…, /v1/usage/simulate, 1 call, 120 in, 380 out, 500 total, cost per configured rates, succeeded |

## Initialization (will be finalized in Phase 3)
```powershell
docker compose up -d db
alembic upgrade head
python scripts/seed_plans.py
```
