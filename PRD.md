# Product Requirements Document (PRD)
## Usage Metering & Billing Engine for SaaS and AI Applications

| | |
|---|---|
| Version | 0.2 (Draft; research-brief findings applied; see `docs/DECISIONS.md`) |
| Status | Phases 1–4 owner-verified. Phases 5–15 implemented locally; final acceptance and Phase 0 scope sign-off remain with the owner. |
| Payment provider | Stripe (test mode) with Stripe CLI, taken from the project's locked capstone requirements |

> Status labels used everywhere: **Planned** (designed, no code) → **Implemented** (code exists) → **Tested** (automated tests pass and owner verified).
> See [verification results](docs/PROGRESS.md#local-verification) for automated and live database evidence. The Stripe test purchase is owner-run.

---

## 1. Purpose

SaaS and AI API providers need to know who used what, stop customers who exceed their plan, and bill accurately. This system is a backend that:

1. Authenticates API customers (tenants) by API key
2. Checks subscription/billing state and monthly quota
3. Records each billable request exactly once (idempotent)
4. Prices usage in integer micro-dollars
5. Syncs subscription/payment state from Stripe webhooks
6. Exposes usage and billing reports

Analogy: a prepaid mobile recharge system. Plan = recharge pack, quota = remaining data/calls, billing status = whether the account is active.

## 2. Goals and non-goals

**Goals**
- Correct, auditable usage and cost records
- Quota that cannot be bypassed by concurrent requests
- No duplicate usage/billing from retries or duplicate webhooks
- Strict tenant isolation
- Learning outcome: owner can explain and defend every design choice

**Non-goals (v1)**
- Real AI inference (usage is simulated via `POST /v1/usage/simulate`)
- Admin dashboard/UI, multi-user logins per tenant, tax/VAT, refunds, coupons
- Microservices (modular monolith only)
- Live-mode payments

## 3. Users and personas

| Persona | Needs |
|---|---|
| API customer (tenant) | Get a key, call API, see usage/limits/invoices, upgrade to Pro |
| Platform operator (owner/dev) | Trust the numbers, observe failures, run tests |
| Evaluator (FlyRank reviewer / TMU guide) | Clear docs, working Compose setup, test evidence |

## 4. Fixed requirements (from the starting spec; not to be changed silently)

### 4.1 Stack
Python 3.12, FastAPI, Pydantic v2, PostgreSQL 16, SQLAlchemy 2.0, Alembic, Docker Compose, Pytest, REST, Stripe test mode + Stripe CLI, APScheduler.

### 4.2 Plans

| Plan | Calls / month | Tokens / month | Price |
|---|---|---|---|
| Free | 1,000 | 100,000 | None |
| Pro | 50,000 | 5,000,000 | **USD 49** (`PRO_PRICE_MICRO_USD=49000000`), using the owner's configured Stripe test price (D-21). |

Quotas and statements use the UTC calendar month. Stripe renewals keep their own dates. Usage cost is informational: USD 2.50 per million input tokens and USD 10 per million output tokens.

### 4.3 Authentication
- API key via `X-API-Key`
- Only hashed keys stored; plaintext shown once at creation
- Keys never in logs or responses (after creation response)
- Secure generation + constant-time verification; revoked keys rejected

### 4.4 Idempotency
`Idempotency-Key` header on billable requests. Same key + same body → same stored response, no second usage record. Enforced by DB unique constraint inside the transaction.

### 4.5 Usage record fields
Tenant ID, request ID, endpoint, timestamp, call count, input tokens, output tokens, total tokens, cost (µ$), idempotency key, status.

### 4.6 Money
Integer micro-dollars (`BIGINT`). No floating-point money.

### 4.7 Quota
Track monthly usage; check calls and tokens; return **429** when Free-plan quota is exhausted.

### 4.8 Billing status
`active` → full access. `past_due` / `unpaid` → restricted; **402** on metered endpoints (see §9 for exact semantics).

## 5. Functional requirements

IDs are stable; reference them in commits and tests.

### Tenants and keys
- **FR-1** Register a tenant (name, email). Auto-create Free subscription. Return first API key once.
- **FR-2** Tenant can fetch/update **own** profile only.
- **FR-3** Create optionally labeled keys; list public UUID, prefix, label and status; revoke by UUID (D-23).
- **FR-4** Revoked/unknown/missing key → 401.

### Plans and subscriptions
- **FR-5** `GET /plans` lists Free and Pro with limits (and configured Pro price).
- **FR-6** Tenant has exactly one current subscription with a status and billing period.
- **FR-7** Upgrade to Pro via Stripe Checkout (test mode); status updates arrive via webhooks.
- **FR-8** Subscription statuses: `active`, `past_due`, `unpaid`, `canceled`.

### Metering and quota
- **FR-9** `POST /v1/usage/simulate` accepts input/output token counts and records one billable call.
- **FR-10** Total tokens = input + output; stored explicitly.
- **FR-11** Before recording, check billing status, then atomically check-and-increment calls and tokens for the current period.
- **FR-12** Quota exhausted → 429 with `Retry-After` (whole seconds to the next UTC month start); no usage record and no idempotency row persist for rejected requests (rejections are structured-log only, D-8).
- **FR-13** Concurrent requests must never let usage exceed limits.

### Idempotency
- **FR-14** Same key + same payload → replay stored response, `Idempotency-Replayed: true`, no new usage.
- **FR-15** Same key + different payload → 422.
- **FR-16** Same key while the first request is still in flight → the second request waits for the first to finish, then replays its stored response (or processes normally if the first rolled back). v1 does not emit 409 `idempotency_in_progress` (decision P-7).
- **FR-17** Idempotency keys are scoped per tenant and expire after a TTL (default 24 h); a key reused after expiry is a new request (P-8).

### Pricing and billing
- **FR-18** Cost computed with integer math from configurable per-million-token rates (input and output separately).
- **FR-19** Rounding: half-up to whole micro-dollar, done once per usage record.
- **FR-20** Period-end job (APScheduler, UTC, `coalesce=True`, `max_instances=1`, `misfire_grace_time=3600`) closes the previous month and inserts one invoice per tenant-period idempotently.
- **FR-21** Preserve individual Stripe invoices and actual payments beneath the single monthly statement. New statements charge the flat fee only; historical amounts remain unchanged (D-22).

### Webhooks (Stripe)
- **FR-22** `POST /webhooks/stripe` verifies `Stripe-Signature` on the raw body.
- **FR-23** Each Stripe `event.id` processed at most once (unique constraint).
- **FR-24** Handled events (initial set): `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid`, `invoice.payment_failed`.
- **FR-25** Unknown event types are stored and acknowledged (200), not errored.

### Reporting
- **FR-26** `GET /usage` current-period totals vs limits.
- **FR-27** `GET /usage/history` paginated usage records (own tenant only).
- **FR-28** `GET /subscriptions/current`, `GET /billing/invoices`, `GET /billing/summary`.

## 6. Non-functional requirements

| ID | Requirement |
|---|---|
| NFR-1 Security | Hashed keys, env-based secrets, signature-verified webhooks, parameterized SQL, safe logging |
| NFR-2 Correctness | DB constraints (unique, FK, CHECK ≥ 0) back every business invariant |
| NFR-3 Concurrency | Atomic conditional updates; proven by a concurrent test |
| NFR-4 Reliability | Idempotent writes; transactional usage recording; migrations reproducible |
| NFR-5 Observability | Structured logs with request ID; `/health` and `/health/ready` |
| NFR-6 Maintainability | Layered modules; ≥ 80% coverage on services; type hints |
| NFR-7 Portability | `docker compose up` runs API + Postgres on Windows 11 |
| NFR-8 Cost | Free/open-source tooling only |
| NFR-9 Rate limiting | Basic per-key request rate limit (decision D-9) |

## 7. Architecture summary
Modular monolith: FastAPI app, service layer, repository layer, PostgreSQL. Details and diagrams: `docs/ARCHITECTURE.md`. Schema: `docs/DATABASE.md`.

## 8. Key design decisions (summary; full log in `docs/DECISIONS.md`)
1. **Quota counter table** (`usage_counters`) updated atomically; `usage_records` is the append-only ledger. Counters are derivable from the ledger for audit.
2. **Quota check is one SQL statement**: `UPDATE ... SET calls = calls + 1, tokens = tokens + :t WHERE calls + 1 <= :call_limit AND tokens + :t <= :token_limit RETURNING ...`. Zero rows → 429.
3. **Idempotency via unique `(tenant_id, key)`** plus request hash and response snapshot.
4. **Money in µ$ BIGINT**; token rates stored as µ$ per 1,000,000 tokens so no fractions are needed.
5. **API keys**: random 256-bit secret, SHA-256 hash stored (keys are high-entropy, so a slow password hash is unnecessary), unique lookup prefix, constant-time compare.
6. **No `users` table in v1**: tenant is the account.

## 9. API status-code contract

| Status | When | `error.code` |
|---|---|---|
| 200/201 | Success | n/a |
| 401 | Missing/invalid/revoked key | `invalid_api_key` |
| 402 | Metered endpoint, subscription `past_due` | `billing_past_due` |
| 402 | Metered endpoint, subscription `unpaid` | `billing_unpaid` |
| 404 | Not found or other tenant's resource | `not_found` |
| 409 | Email already registered (`POST /tenants`), or tenant already on Pro (`POST /subscriptions`). `idempotency_in_progress` is reserved and not emitted in v1 (P-7) | `email_taken` / `already_subscribed` |
| 422 | Invalid body, or key reused with different body | `validation_error` / `idempotency_key_reuse` |
| 429 | Monthly calls/tokens exhausted, or per-minute request limit reached | `quota_calls_exceeded` / `quota_tokens_exceeded` / `rate_limited` |

Rules:
- **402** means the subscription has a payment problem. **429** identifies a monthly quota or per-minute request limit in `error.code`.
- 402 applies only to **metered** endpoints (`/v1/*`). Read-only account endpoints (`/usage`, `/billing/*`, `/subscriptions/current`) stay accessible so a customer can see why they are blocked and pay.
- Webhook endpoints never return 402.
- `canceled` subscriptions fall back to Free limits (decision D-6).
- Error body shape: `{"error": {"code": "...", "message": "...", "request_id": "..."}}`.

## 10. Endpoints (summary; full contract in `docs/API.md`)

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | /health, /health/ready | None | Liveness/readiness |
| POST | /tenants | None (rate-limited) | Register tenant + first key |
| GET/PATCH | /tenants/me | Key | Own profile |
| POST/GET | /api-keys | Key | Create/list keys |
| DELETE | /api-keys/{id} | Key | Revoke an owned key by UUID |
| GET | /plans | None | List plans |
| POST | /subscriptions | Key | Start Pro checkout |
| GET | /subscriptions/current | Key | Current subscription |
| POST | /v1/usage/simulate | Key + Idempotency-Key | Billable test call |
| GET | /usage, /usage/history | Key | Usage reports |
| GET | /billing/invoices, /billing/summary | Key | Billing reports |
| POST | /webhooks/stripe | Stripe signature | Provider events |

Note: `GET /tenants/{tenant_id}` from the starting spec becomes `/tenants/me` plus a path-ID variant that returns 404 for any ID other than the caller's. See D-4.

## 11. Acceptance criteria

Final product acceptance is recorded by the owner. Phase-level verifications, including the accepted tenant signup contract, are tracked separately in `docs/PROGRESS.md`.

- [ ] 1. Tenant can be registered
- [ ] 2. API key generated securely, shown once, stored hashed
- [ ] 3. `X-API-Key` authentication works; revoked key rejected
- [ ] 4. Tenant receives Free plan on signup
- [ ] 5. Requests create usage records
- [ ] 6. API calls counted correctly
- [ ] 7. Tokens counted correctly
- [ ] 8. Cost calculated exactly in µ$ (known-answer tests)
- [ ] 9. Free limits enforced with 429
- [ ] 10. Duplicate requests create no duplicate usage/billing
- [ ] 11. N concurrent requests cannot exceed quota
- [ ] 12. `past_due`/`unpaid` restricted with correct 402
- [ ] 13. Stripe webhooks verified, deduplicated, processed
- [ ] 14. Usage retrievable via API
- [ ] 15. Tenant A cannot read tenant B's data
- [ ] 16. Automated tests for all workflows above
- [ ] 17. `docker compose up` runs the full app

## 12. Risks

| Risk | Mitigation |
|---|---|
| Quota race conditions | Atomic conditional UPDATE + concurrency test |
| Double webhook delivery | Unique `stripe_event_id` + idempotent handlers |
| Webhook arrives out of order | `event.created` has only 1-second resolution, so do not rely on it alone. Handlers are state-based; fetch live Subscription from Stripe (before the DB transaction) when ordering is ambiguous; enforce monotonic transitions in SQL |
| Float money bugs | µ$ integers, lint/test guard against `float` in pricing |
| Scope creep | Owner-defined phase scope; final local build covered by D-20 |
| Month-end job silently skipped | APScheduler default `misfire_grace_time` is 1 s; set 3600 s + coalesce + idempotent invoice insert |
| Per-record rounding drift | Accepted under D-2 (flat fee); invoice usage total is the sum of ledger rows so it always reconciles |
| Late retry after idempotency TTL | No unique constraint on `usage_records.idempotency_key`; expired key = new request (P-8) |
| Idempotency crash mid-request | The `in_progress` row lives inside the same transaction as the usage write, so a crash rolls both back; no stale locks exist |

## 13. Milestones
Phases 0–15 in `docs/ROADMAP.md`. Live status in `docs/PROGRESS.md`.

## 14. Deliverables
Public GitHub repo, README, API docs, ER/architecture diagrams, test report, limitations and future scope; TMU synopsis/SRS/viva material later (Phase 15+ support).

## 15. Out of scope / future
Usage-based overage invoicing, multiple currencies, admin UI, per-endpoint pricing, Redis rate limiting, outbox pattern for emails, partitioned usage tables.
