# Database Design

PostgreSQL 16, SQLAlchemy 2.0, Alembic. All timestamps `TIMESTAMPTZ` stored in UTC. All money `BIGINT` micro-dollars (µ$). Primary keys are UUIDs (v4) unless noted.

## ER diagram

![ER diagram](diagrams/11_er_diagram.png)

Source: `docs/diagrams/src/11_er_diagram.dot` (Graphviz). Eleven application tables. A tenant owns its keys, subscriptions, counters, ledger, idempotency claims and monthly statements. Provider invoices and payments belong to the statement. `webhook_events` is a provider-wide inbox without a tenant foreign key.

## Tables

### tenants
**Purpose:** the customer account (also the isolation boundary). **Constraints:** `email` unique; `stripe_customer_id` unique, nullable. **Index:** unique on email.
**Why no `users` table:** v1 has no human logins; tenant + API keys is enough.

**Email privacy (I11):** PostgreSQL normally includes the conflicting email in its own duplicate-key error detail. The Compose `db` service uses `log_error_verbosity=terse`, `log_parameter_max_length=0` and `log_parameter_max_length_on_error=0` to keep the error and constraint name but omit the values. Set the same parameters on PostgreSQL installations outside Compose. The API maps the email constraint to 409 `email_taken`.

### api_keys
**Purpose:** credentials. **Key format:** `ume_<prefix8>_<secret43>` where the secret is 32 random bytes, URL-safe base64.
**Columns:** `key_prefix` (unique, lookup), `key_hash` (SHA-256 hex of the full key), `revoked_at` (soft revoke), `last_used_at`.
**FK:** `tenant_id → tenants.id ON DELETE CASCADE`. **Index:** unique `key_prefix`; index `tenant_id`.
**Rule:** plaintext never persisted. Management uses the public UUID; an optional label is stored alongside the prefix. An empty label is also valid for pre-existing keys.
New keys record `created_at`; `last_used_at` and `revoked_at` describe use and revocation independently. Unknown times remain null.

### plans
**Purpose:** Free and Pro definitions. Limits live here, not in code. Seeded by `scripts/seed_plans.py`.
**CHECK:** limits ≥ 0, prices ≥ 0. Free `base_price_micro_usd = 0`. Pro price is read from config at seed time (no invented default).

### subscriptions
**Purpose:** a tenant's plan + billing status. `current_period_*` mirrors Stripe's billing period and is informational; **quota periods are always UTC calendar months** in `usage_counters` (D-11).
**CHECKs:** `status IN ('active','past_due','unpaid','canceled')`.
**Constraint:** partial unique index on `(tenant_id) WHERE status <> 'canceled'` so a tenant has one live subscription.
**FKs:** `tenant_id`, `plan_id`.
`started_at` / `ended_at` are the inclusive start and exclusive end of the entitlement, separate from renewal bounds. Upgrading ends the old Free row; cancellation ends Pro and creates a new Free row atomically. Renewal cannot erase a prior month's Pro eligibility. Revision 0001 did not retain full entitlement lifetimes: migration uses the signup time for a lone unlinked signup row and otherwise the period bounds available in the old data. No unknown historical dates are reconstructed.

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
New rows snapshot `input_rate_micro_per_million` and `output_rate_micro_per_million` in the same transaction as the rounded cost. The audit drawer can therefore reproduce a charge after rates change. Earlier rows retain their charge without inventing missing rates.
**Constraints:** `request_id` unique; `total_tokens = input_tokens + output_tokens` (CHECK); tokens and cost ≥ 0; `status IN ('succeeded','failed')`.
**No unique constraint on `(tenant_id, idempotency_key)`** (decision P-8). Exactly-once is enforced by `idempotency_records` within its TTL; the column here is informational. A unique here would raise IntegrityError for a late retry after the idempotency row expires.
**Indexes:** `(tenant_id, requested_at DESC)` for history; `(tenant_id, requested_at)` for period sums.
**Scale note:** v1 is **not** partitioned. PostgreSQL requires every PRIMARY KEY / UNIQUE constraint on a partitioned table to include the partition key, so future monthly partitioning by `requested_at` needs `id` and `request_id` to become composite keys with `requested_at`. List this under Limitations.

### idempotency_records
**Purpose:** dedupe retries. **Unique:** `(tenant_id, idem_key)`. `request_hash` = SHA-256 of `method\npath\ncanonical_json(body)`. `state IN ('in_progress','completed')`; in v1 `in_progress` exists only inside the owning uncommitted transaction. `expires_at` (default 24 h) drives a daily purge job.

### invoices (monthly statements)
Unique `(tenant_id, period_start)`; `period_end` is exclusive. For a new statement, `total_micro_usd = base_fee_micro_usd`. Any Pro overlap selects the configured Pro fee once; otherwise it is zero. The usage subtotal sums succeeded ledger rows for the month. Close and webhook writers lock the tenant exclusively; metering takes a shared tenant lock and adds to an already-created statement in the same transaction as the ledger insert. Repeated closes preserve the assessed Pro fee. `status` is `draft` before a receipt, `past_due` while a receipt is outstanding, otherwise `paid` for a settled receipt set (legacy `open`/`void` values remain representable).

### provider_invoices / payments
`provider_invoices.stripe_invoice_id` uniquely identifies each Stripe invoice. Its `invoice_id` references the monthly statement; Stripe's actual USD amounts due and paid are stored in micro-dollars (one cent = 10,000 µ$). `payments.invoice_id` references the same statement, and `provider_invoice_id` identifies its receipt. Each `(provider_invoice_id, provider_payment_ref)` allocation is recorded once, including a partial payment. Stripe can allocate the same PaymentIntent to multiple invoices. A credit-settled invoice with no actual payment does not create a synthetic cash payment.

Payment rows use Stripe's per-invoice `amount_paid` for each paid allocation. If an older or paginated event omits the complete list, the service fetches it before opening the write transaction. A later paid event can add a newly reported allocation to the same receipt. The original paid receipt imported from revision 0001 retains its recorded amounts.

### Forward migration and compatibility
`0001_initial_schema` is unchanged. `0002_flat_statements` flags all existing statements with `legacy_total=true`: for those rows only the old usage-plus-base CHECK still applies. It copies the old Stripe invoice association to a receipt, links existing payments when possible and leaves original IDs, monetary amounts and plan prices intact. `0003_receipt_payments` preserves legacy intent IDs and makes payment deduplication per receipt. Downgrades of those revisions refuse accounting data the older schema cannot represent. The populated-upgrade test starts from revision 0001 with a USD 20 plan, a nonzero usage subtotal and an existing paid invoice.

`0004_audit_metadata` adds the nullable key issuance timestamp and the two nullable ledger rates. It does not backfill rows or update plan prices. Its downgrade drops just these three columns.

### webhook_events
**Purpose:** dedupe + audit of provider events. **Unique:** `(provider, event_id)`. `status IN ('received','processed','failed','ignored')`.

## Multi-tenant isolation
Shared database and schema. Customer-facing queries filter on the tenant derived from a verified API key, directly or through the owning statement. The auth prefix lookup, provider subscription binding, and scheduled tenant enumeration are internal cross-tenant lookups. Foreign IDs are indistinguishable from missing IDs. PostgreSQL row-level security is not used in v1.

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

## Initialization
Compose migrates its own database and seeds missing plans. See the [isolated startup](../README.md#run-a-fresh-local-instance-powershell) and [disposable migration test recipe](../migrations/README). Standalone migration/seed commands use `DATABASE_URL`; pytest's `TEST_DATABASE_URL` does not redirect those commands.
