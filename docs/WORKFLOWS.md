# End-to-End Workflows (Planned)

Each workflow lists trigger, steps, DB effects, and outcomes. Diagrams: `docs/diagrams/`. Contracts: `docs/ENGINEERING_SPEC.md`.

## W1. Tenant registration
Trigger: `POST /tenants {name, email}` (public, rate-limited).
1. Validate input; email must be unique (else 409 `email_taken`).
2. One transaction: insert `tenants`, insert `subscriptions` (Free, `active`, current UTC month), insert `api_keys` (prefix + SHA-256 hash).
3. Return 201 with `tenant_id` and the plaintext key **once**.
Failure: any error rolls back all three inserts.

## W2. Authenticated metered request
Trigger: `POST /v1/usage/simulate` with `X-API-Key`, `Idempotency-Key`.
Steps and outcomes: see `diagrams/04_request_lifecycle.png`. Summary: authenticate (401) → billing gate (402) → validate (422) → fetch limits → BEGIN → idempotency claim (replay or 422) → ensure counter row → atomic UPDATE (0 rows → rollback + 429) → price → insert ledger row → complete idempotency → COMMIT → 200.

## W3. Quota exhaustion and reset
- Free tenant at 1,000 calls: next call gets 429 `quota_calls_exceeded` with `Retry-After` = seconds to next UTC month.
- A call that would cross 100,000 tokens gets 429 `quota_tokens_exceeded`.
- Reset is implicit: a new UTC month has a new `period_start` key, so the lazy `INSERT ... ON CONFLICT DO NOTHING` creates a fresh zero row on the first request of the month. No reset job.

## W4. Retry with the same Idempotency-Key
- Same key, same body, first request committed: stored response replayed, header `Idempotency-Replayed: true`, no new usage.
- Same key, different body: 422 `idempotency_key_reuse`.
- Two simultaneous identical requests: second waits, then replays; one ledger row.
- First request got 429 (rolled back): retry is processed fresh.
- Key older than the TTL: treated as a new request.

## W5. Upgrade to Pro
Trigger: `POST /subscriptions` (authenticated). Server creates a Stripe Checkout Session in test mode using `STRIPE_PRO_PRICE_ID` and returns its URL. Nothing changes locally until Stripe confirms. After payment Stripe sends `checkout.session.completed` / `invoice.paid`; the webhook handler moves the tenant to Pro/active. See `diagrams/09_onboarding_upgrade.png`.

## W6. Payment failure and recovery
`invoice.payment_failed` → `past_due` (402 on `/v1/*`). If Stripe later marks the subscription `unpaid`, 402 `billing_unpaid`. `invoice.paid` → back to `active`. `/usage`, `/billing/*`, `/subscriptions/current` remain readable throughout so the customer can see why they are blocked.

## W7. Cancellation
`customer.subscription.deleted` → mark the Pro row `canceled` and activate a Free subscription in the same transaction (D-6). Quota limits revert to Free from the next request.

## W8. Month-end close
Scheduler runs on day 1 at 00:00:05 UTC for the previous month: aggregate succeeded ledger rows per tenant, compute `base_fee` from the plan config, insert the invoice with `ON CONFLICT (tenant_id, period_start) DO NOTHING`. Stripe webhooks later update invoice/payment status. See `diagrams/07_billing_month_end.png`.

## W9. Webhook processing
Raw bytes → signature check (400 on failure) → insert `webhook_events` (duplicate = 200 no-op) → state-based handler → 200; handler error → rollback, `failed`, 500 so Stripe retries. See `diagrams/08_webhook_flow.png`.

## W10. Multi-tenant independence
Every request derives `tenant_id` from the verified key. Counters, ledger, idempotency keys (scoped by tenant), invoices and reports are all filtered by that `tenant_id`. Two tenants can reuse the same Idempotency-Key string without interaction; requesting another tenant's resource ID returns 404.
