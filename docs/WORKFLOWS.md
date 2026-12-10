# End-to-End Workflows

Each workflow lists trigger, steps, DB effects, and outcomes. Diagrams: `docs/diagrams/`. Contracts: `docs/ENGINEERING_SPEC.md`.

## W1. Tenant registration
Trigger: `POST /tenants {name, email}` (public, rate-limited).
1. Validate input; email must be unique (else 409 `email_taken`).
2. One transaction: insert `tenants`, insert `subscriptions` (Free, `active`, current UTC month), insert `api_keys` (prefix + SHA-256 hash).
3. Return 201 with `tenant_id` and the plaintext key **once**.
Failure: any error rolls back all three inserts.

## W2. Authenticated metered request
Trigger: `POST /v1/usage/simulate` with `X-API-Key`, `Idempotency-Key`.
Authenticate (401), check billing (402) and validate token counts and idempotency header (422). In one transaction: take a shared tenant lock, recheck billing and limits, claim or replay the key, ensure the counter exists, and reserve both quotas with the conditional UPDATE. A rejection rolls back and returns 429. On success, price the request, append the ledger row, update any existing monthly statement's usage subtotal, and save the replay response before commit. See `diagrams/04_request_lifecycle.png`.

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
The failed invoice becomes `past_due`; the authoritative subscription determines the gate. A `past_due` or `unpaid` subscription gets the corresponding 402 on `/v1/*`. On recovery the receipt becomes `paid` and a live `active` subscription can meter again. A late failure never reverses a settled receipt. `/usage`, `/billing/*` and `/subscriptions/current` remain readable throughout.

## W7. Cancellation
`customer.subscription.deleted` → mark the Pro row `canceled` and activate a Free subscription in the same transaction (D-6). Quota limits revert to Free from the next request.

## W8. Month-end close
On day 1 at 00:00:05 UTC, close the previous month for each tenant with an overlapping entitlement. Sum succeeded ledger costs; assess one flat fee if Pro overlapped the month. A statement may already exist from a webhook. Repeats reconcile usage without duplicating or repricing an assessed Pro fee. If a tenant cancels, rejoins and pays twice in the month, both actual provider receipts and payments remain visible beneath the single statement.

## W9. Webhook processing
Raw bytes → signature check (400 on failure) → persist `webhook_events` → reconcile provider state → apply business writes and mark processed in one transaction. A duplicate finished event returns 200. A failed event returns 500 and is eligible for redelivery. The SDK never holds a database lock during network I/O. See `diagrams/08_webhook_flow.png`.

## W10. Multi-tenant independence
Every request derives `tenant_id` from the verified key. Counters, ledger, idempotency keys (scoped by tenant), invoices and reports are all filtered by that `tenant_id`. Two tenants can reuse the same Idempotency-Key string without interaction; requesting another tenant's resource ID returns 404.
