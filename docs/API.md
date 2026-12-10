# API Contract

All 19 operations below are implemented. `/docs` serves the interactive OpenAPI reference. See [verification](PROGRESS.md#local-verification) for the distinction between local tests and owner acceptance.

Base URL (local): `http://localhost:8000`. JSON only. Auth header: `X-API-Key`. Error shape:
```json
{"error": {"code": "quota_calls_exceeded", "message": "Monthly API call limit reached", "request_id": "..."}}
```

| # | Method + URL | Auth | Purpose | Success | Errors |
|---|---|---|---|---|---|
| 1 | GET /health | None | Liveness | 200 | n/a |
| 2 | GET /health/ready | None | DB connectivity | 200 | 503 |
| 3 | POST /tenants | None (rate-limited) | Register tenant, create Free subscription, return first key once | 201 | 409 `email_taken`, 422, 429 `rate_limited` |
| 4 | GET /tenants/me | Key | Own profile | 200 | 401 |
| 5 | GET /tenants/{tenant_id} | Key | Own profile by ID | 200 | 401, 404 if not caller's ID |
| 6 | PATCH /tenants/me | Key | Update name/email | 200 | 401, 409, 422 |
| 7 | POST /api-keys | Key | Create extra key (plaintext shown once) | 201 | 401, 422 |
| 8 | GET /api-keys | Key | List keys (public UUID, prefix, label and status) | 200 | 401 |
| 9 | DELETE /api-keys/{id} | Key | Revoke key | 204 | 401, 404 |
| 10 | GET /plans | None | List plans, limits and integer prices | 200 | 429 |
| 11 | POST /subscriptions | Key | Start Stripe Checkout for Pro; returns checkout URL | 201 | 401, 409 `already_subscribed`, 422 |
| 12 | GET /subscriptions/current | Key | Plan, status, period | 200 | 401 |
| 13 | POST /v1/usage/simulate | Key + `Idempotency-Key` | One billable call | 200 | 401, 402, 422, 429 |
| 14 | GET /usage | Key | Current-period used vs limit | 200 | 401 |
| 15 | GET /usage/history | Key | Paginated usage records | 200 | 401, 422 |
| 16 | GET /billing/invoices | Key | Monthly statements with provider receipts and actual payments | 200 | 401 |
| 17 | GET /billing/summary | Key | Current period cost so far + status | 200 | 401 |
| 18 | POST /webhooks/stripe | `Stripe-Signature` | Provider events | 200 | 400 bad signature, 500 handler failure (Stripe retries) |
| 19 | POST /billing/portal | Key | Open the authenticated tenant’s Stripe customer portal | 201 | 401, 404 if no provider customer |

## Key endpoints in detail

`X-Request-ID` accepts a UUID and is echoed (or generated). Every authenticated route also counts toward that key's `RATE_LIMIT_PER_MINUTE`; the public signup and plans routes share a per-IP limit. Both use a rolling minute per process and return 429 `rate_limited`. Health and webhooks are exempt. The separate monthly quota has its own codes and `Retry-After`.

### POST /tenants
Request: `{"name": "Acme Labs", "email": "dev@acme.example"}`
Validation: trimmed name 1–100 chars; normalized, unique email (syntax checked without DNS). `RATE_LIMIT_PER_MINUTE` counts signup attempts per client IP, in memory per application process.
Response 201: `{"tenant_id": "...", "api_key": "ume_xxxxxxxx_...", "plan": "free", "note": "Store this key now; it will not be shown again."}`
DB: insert tenant, subscription (Free, active, current UTC month), api_key (hash) in one transaction.

### GET /tenants/me, GET /tenants/{tenant_id}, PATCH /tenants/me
Send the issued key in `X-API-Key`. All three return `tenant_id`, `name`, `email`, and `created_at`. Looking up any UUID other than your own gives the same 404 `not_found`, whether that tenant exists or not.

PATCH accepts `name`, `email`, or both. Omitted fields are preserved. An empty object, explicit nulls or extra fields give 422; an email already registered to another tenant gives 409 `email_taken` and neither field is changed.

### POST /api-keys, GET /api-keys, DELETE /api-keys/{id}
Send `{ "label": "worker" }`, `{}`, or no body to create a key. An omitted label is the empty string. The 201 response has `id`, `prefix`, `label`, `status`, and `api_key` with `Cache-Control: no-store`. Lists omit the plaintext and hash. Revoking an already-revoked key owned by the caller returns 204; a foreign or unknown UUID returns the same 404. A revoked credential fails authentication with 401.

`GET /api-keys?details=true` adds `created_at`, `last_used_at`, and `revoked_at` (UTC timestamps or null). A key issued before migration 0004 has no recorded creation time. Omitting `details` keeps the original four-field list.

### GET /plans, POST /subscriptions, GET /subscriptions/current
`/plans` returns an array with `code`, monthly call/token limits, base price, and input/output rates. To open Pro Checkout, send `{ "plan": "pro" }` or omit the body. The 201 response is `{ "checkout_url": "…" }`. The server chooses the test price and redirect URLs; repeated opens for the same Free enrollment reuse the Stripe idempotency key. A tenant already on Pro gets 409. The current subscription has `id`, `plan`, `status`, `current_period_start`, and `current_period_end`: the UTC calendar month for Free, Stripe's current billing period for Pro. A verified webhook changes the entitlement.

`POST /billing/portal` takes no customer or tenant parameter. It returns `201 {"portal_url":"…"}` using the caller's recorded Stripe customer, or `404 not_found` if there is none. It remains accessible during a payment block. Cancellation and payment recovery use the hosted portal and signed webhooks.

### POST /v1/usage/simulate
Headers: `X-API-Key`, `Idempotency-Key` (required, 8–128 chars).
Request: `{"input_tokens": 120, "output_tokens": 380}` (each 0–1,000,000; at least one > 0)
Response 200:
```json
{"request_id": "...", "total_tokens": 500, "cost_micro_usd": 4100,
 "usage": {"api_calls_used": 1, "api_calls_limit": 1000, "tokens_used": 500, "tokens_limit": 100000}}
```
(At the approved input/output rates.)
Status: 401 bad key · 402 `billing_past_due`/`billing_unpaid` · 422 validation or key reuse with different body · 429 `quota_calls_exceeded`/`quota_tokens_exceeded` with `Retry-After` (seconds until the next UTC month, rounded up). A concurrent duplicate waits and then replays (P-7); no 409 in v1.
Replay: same key + same body returns the stored response with `Idempotency-Replayed: true`.
Replay returns the original request's body, including its `request_id` and counters; the HTTP `X-Request-ID` identifies the current attempt. Scope is per tenant, default TTL 24 hours. After expiry the same key can create a new record. See the request lifecycle in `ARCHITECTURE.md` §4.

### GET /usage/history
Query: `limit` (1–100, default 20), opaque `cursor`, optional timezone-aware ISO timestamps `from` (inclusive) and `to` (exclusive). Results sort by `requested_at DESC, id DESC`; pass the same filters and the returned cursor for the next page. `next_cursor: null` means end of history. Bad cursors, reversed bounds or a missing timezone return 422. Each entry includes ledger ID, request ID, timestamp, endpoint, token counts, cost and status; all belong to the caller.

`prefix` matches the literal start of a request UUID or idempotency key, and `status` accepts `succeeded` or `failed`. With `audit=true`, rows also include `tenant_id`, `api_key_prefix`, `idempotency_key`, and the stored `input_rate_micro_per_million` / `output_rate_micro_per_million`. Rates are null for pre-0004 records. `counts` groups matching rows by status for the entire range and prefix, before applying the selected status or cursor. Rows and counts share a database snapshot for that request. A rejected or replayed attempt creates no row to find here.

### GET /usage, GET /billing/summary, GET /billing/invoices
- `/usage` returns `period_start`, `period_end` (exclusive), `api_calls_used`, `api_calls_limit`, `tokens_used`, `tokens_limit`. An unused month has zero counts.
- `/usage?overview=true` additionally returns monthly `input_tokens`, `output_tokens`, the configured `rate_limit_per_minute`, `month_days` (populated current-month UTC dates) and `last_seven_days`. The seven ascending buckets end today, include zero days, and can cross a month boundary. Each has `day`, `calls`, `input_tokens`, `output_tokens` and `cost_micro_usd`. The split and trends aggregate only this tenant’s successful ledger entries; the counters, limits and aggregate share one database snapshot. Omitting `overview` keeps the original response and avoids this query.
- `/billing/summary` returns the current `plan` and `status`, UTC month bounds, `statement_plan`, the month’s `base_fee_micro_usd` and `usage_cost_micro_usd`. After a mid-month cancellation the current plan can be Free and the month's statement plan Pro.
- `/billing/invoices` lists statements newest month first. New `total_micro_usd` equals `base_fee_micro_usd`; `usage_cost_micro_usd` is informational. `legacy_total: true` identifies preserved historical accounting. Each `receipts[]` item has an internal ID, `stripe_invoice_id`, `status`, `amount_due_micro_usd`, and `amount_paid_micro_usd`. `payments[]` lists the actual amounts, payment times and `provider_invoice_id` linking them to those receipts. Collections can be empty; older unlinked payments have a null receipt ID. A second paid Stripe invoice in the same month adds a receipt and payment, not a second statement.
- Each statement includes its associated `plan` and `ledger_cost_micro_usd` (an independent sum of successful rows for that month). When the current month has no issued statement, the UI displays a draft from the summary without creating an invoice. Its **audit total** is base fee plus ledger usage; actual billed and paid amounts come from provider receipts.

### POST /webhooks/stripe
The Stripe signature covers the raw body. Invalid/missing signatures return 400 before any event is stored. For test-mode Checkout, subscription update/delete, and invoice paid/payment_failed events the service reconciles provider state and returns `{"received":true}`. Duplicate completed deliveries and unknown events return 200; a processing failure is recorded and returns 500 so Stripe can retry. The endpoint has no API-key, billing or rate gate.
