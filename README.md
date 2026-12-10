# Usage Metering & Billing Engine

FastAPI and PostgreSQL track API calls and tokens per tenant. A successful request reserves quota, writes one usage record, and saves its replay response in a single transaction. Retrying it with the same idempotency key does not count it twice.

| Plan | Calls / UTC month | Tokens / UTC month | Monthly statement |
|---|---:|---:|---:|
| Free | 1,000 | 100,000 | USD 0 |
| Pro | 50,000 | 5,000,000 | USD 49 if Pro overlapped the month |

Usage is priced at USD 2.50 per million input tokens and USD 10 per million output tokens. This cost is informational. Each Stripe invoice and its actual payments are listed separately under the statement. A tenant who cancels and rejoins can have two Stripe charges and one USD 49 statement.

**Status:** Phases 1–4 owner-verified. Phases 5–15 are implemented and await owner acceptance. See the [backend verification](docs/PROGRESS.md#local-verification) and [dashboard results](docs/PROGRESS.md#screen-2--overview-and-quota-usage).

## Preview tenant onboarding (Screen 1)

With Node.js 22.12+ and npm, start the independent React frontend in PowerShell:

```powershell
cd D:\projects\usage-metering-billing-engine\frontend
. ..\.venv\Scripts\Activate.ps1
npm ci
npm run dev -- --host 127.0.0.1
```

Open the local URL Vite prints (normally `http://127.0.0.1:5173`). **FastAPI (live)** mode is selected by default so real users connect straight to PostgreSQL + FastAPI (`/api/...`); you can still choose **Mock API** in the footer selector (or set `VITE_API_MODE=mock`) to preview isolated offline fixtures (`Acme Labs`, `taken@example.com`, `limited@example.com`) without touching a backend.

For local Vite dev against an isolated Compose backend, set `$env:UME_API_TARGET='http://127.0.0.1:18000'` before starting Vite (default proxy target is `http://127.0.0.1:8000`). A live `/api/health/ready` pill on onboarding and connect screens reports real backend & PostgreSQL readiness. Once authenticated in FastAPI mode, the workspace auto-syncs every **10 seconds** while visible and refreshes immediately when returning from another tab (e.g., Stripe Checkout). Keep Stripe and database secrets on the backend.

Save the root key at Step 2. Continue dispatches a final quota and cost read and immediately clears the key from both panes. The meters start at zero and reflect any call you already made with the snippet. The workspace (`#/dashboard` or `#/playground`) and onboarding Checkout ask for your saved key. The curl snippet is for a POSIX shell; Python uses `requests`. Both use the same idempotency key for a retry.

From `frontend`, `npm run build` type-checks and produces `dist/`. To run browser regressions: `npx playwright install chromium`, then `npm test`. With Chrome already installed, set `$env:UME_TEST_BROWSER='chrome'` instead. Browser tests use mock data and intercepted HTTP by default; setting **both** `UME_TEST_LIVE=1` and `UME_API_TARGET` opts into creating tenants and usage on an explicitly disposable backend.

## Preview the quota dashboard (Screen 2)

Start the frontend as above and open [the overview](http://127.0.0.1:5173/#/dashboard). A direct visit in **Mock API** opens Acme Labs. Use **Preview State** in the lower-right corner to switch between Healthy 64%, Warning 84%, 429 Exhausted and 402 Past Due. These are isolated fixtures: switching resets the demo ledger and has no effect on a registered workspace. **Run 500-Token Test Call** adds one request to the current fixture, or displays the billing/quota error without changing the ledger. The mock never contacts Stripe.

To see a real tenant, select **FastAPI** and enter a saved key, or follow **Go to Quota Dashboard** after onboarding. Use the current backend build from the [isolated startup recipe](#run-a-fresh-local-instance-powershell). The same shell serves Overview, API Simulator, Usage Ledger, API Keys and Plans & Billing. Re-entering a key connects it in memory for that shell. **Disconnect key**, leaving the shell, or reloading releases it. The dashboard can then be opened again with a saved key. Neither browser storage nor URLs contain credentials.

The segmented meters use the actual monthly counters. The cost card adds the statement’s flat fee and metered **audit** cost; it is not an amount due. The preset uses 120 input and 380 output tokens (4,100 µ$ at the approved rates). After a lost response, retry in the same connected workspace within the configured idempotency window. If only a report read fails after acceptance, use **Refresh reports**. Reports also refresh at UTC month rollover. Checkout uses the authenticated tenant’s `POST /subscriptions`; the return URL does not grant Pro.

Only active public prefixes from `GET /api-keys` are displayed on Overview. Onboarding identifies its root prefix. When connecting directly to an existing multi-key account, the API does not identify the original key; the strip labels the authenticated prefix **Connected API key** instead.

For the visual checks, run `npx skills@1.10.1 install --frozen-lockfile` from the repository root to restore the pinned [Taste skill](https://github.com/Leonxlnx/taste-skill). The app builds and runs independently of that tool.

## Full-stack production deployment (Docker Compose: Web + API + PostgreSQL)

`docker-compose.yml` builds and starts the complete three-service stack: **`db`** (PostgreSQL 16), **`api`** (FastAPI + Alembic migrations + UTC APScheduler behind `--proxy-headers`), and **`web`** (`frontend/Dockerfile` multi-stage Node build served by Nginx with `/api/` reverse-proxy to `api:8000`).

1. Copy `.env.example` to `.env` and fill in your local PostgreSQL password plus your Stripe **test-mode** values (`sk_test_…`, `whsec_…`, `price_…`):
   ```powershell
   Copy-Item .env.example .env
   ```
   Set `STRIPE_CHECKOUT_SUCCESS_URL=http://localhost:3000/#/billing?checkout=success` and `STRIPE_CHECKOUT_CANCEL_URL=http://localhost:3000/#/billing?checkout=cancel` (already the Compose default) so Stripe Checkout returns directly into the Billing screen.
2. Build and start all three services:
   ```powershell
   docker compose up --build -d --wait
   ```
3. Open `http://localhost:3000/` (Web UI), `http://localhost:8000/docs` (FastAPI Swagger), and forward live Stripe test events in another terminal:
   ```powershell
   stripe listen --events checkout.session.completed,invoice.paid,invoice.payment_failed,customer.subscription.updated,customer.subscription.deleted --forward-to http://localhost:8000/webhooks/stripe
   ```

## Run a fresh local instance (PowerShell)

From the project root with Docker Desktop running, create a private review configuration. This example uses a separate Compose project, volume, container name and host ports, so it can coexist with the development `metering-db`.

```powershell
cd D:\projects\usage-metering-billing-engine
if (!(Test-Path .env.review)) { Copy-Item .env.example .env.review }
notepad .env.review
```

Set `POSTGRES_PASSWORD` to a local password. Set these values **in `.env.review`**; leave the price and token rates as supplied in `.env.example`:

```dotenv
METERING_DB_CONTAINER=ume-review-db
POSTGRES_DB=metering_review
POSTGRES_PORT=55432
API_PORT=18000
WEB_PORT=13000
STRIPE_CHECKOUT_SUCCESS_URL=http://localhost:13000/#/billing?checkout=success
STRIPE_CHECKOUT_CANCEL_URL=http://localhost:13000/#/billing?checkout=cancel
```

The example Stripe values are enough for metering locally. **For the Stripe purchase check, set `STRIPE_PRO_PRICE_ID` to your own test price before the first startup** so the review database is seeded with the right price ID. The test key and listener secret can be set later. The API container constructs its database URL using the `db` service name and `POSTGRES_*`; it does not use the host `DATABASE_URL`.

```powershell
docker compose --env-file .env.review -p ume-review up --build -d --wait
$base = 'http://localhost:18000'
Invoke-RestMethod "$base/health/ready"   # status: ready; database: ok
Start-Process "$base/docs"               # interactive API reference
```

Startup runs Alembic and inserts missing plans. If a stored plan differs from the selected configuration, startup reports the mismatch and preserves the stored price. The standalone `scripts/seed_plans.py` is an explicit **update** of plan configuration; it is unnecessary for Compose. Do not use it on the existing development row for this review.

## Make and replay a metered call

```powershell
$body = @{ name = 'Review tenant'; email = "review-$([guid]::NewGuid())@example.com" } | ConvertTo-Json
$account = Invoke-RestMethod -Method Post "$base/tenants" -ContentType application/json -Body $body
$auth = @{ 'X-API-Key' = $account.api_key }
$meter = $auth.Clone(); $meter['Idempotency-Key'] = [guid]::NewGuid().ToString()
$tokens = '{"input_tokens":120,"output_tokens":380}'
$first = Invoke-RestMethod -Method Post "$base/v1/usage/simulate" -Headers $meter -ContentType application/json -Body $tokens
$replay = Invoke-WebRequest -UseBasicParsing -Method Post "$base/v1/usage/simulate" -Headers $meter -ContentType application/json -Body $tokens
$first.cost_micro_usd                    # 4100
$replay.Headers['Idempotency-Replayed']  # true
Invoke-RestMethod "$base/usage" -Headers $auth  # one call, 500 tokens
```

The returned key is shown only at creation. Additional keys can be labeled and revoked by public UUID. A `402` blocks metering for a billing problem; `/usage` and `/billing/*` remain readable. A quota `429` includes seconds until the next UTC month.

## Owner check: Stripe test purchase

1. Use your Stripe **test** account and its USD 49 monthly recurring price. In a separate terminal, authenticate with `stripe login` and leave the following listener running:
   ```powershell
   stripe listen --events checkout.session.completed,invoice.paid,invoice.payment_failed,customer.subscription.updated,customer.subscription.deleted --forward-to http://localhost:18000/webhooks/stripe
   ```
2. In the private `.env.review`, confirm `STRIPE_PRO_PRICE_ID` is the price used at startup. Set `STRIPE_SECRET_KEY` to the test account's `sk_test_…` key and `STRIPE_WEBHOOK_SECRET` to this **listener's** signing secret. Run `docker compose --env-file .env.review -p ume-review up -d --wait` to load them. If you previously seeded a dummy price ID, use a fresh review project/DB container and create a new Free account there.
3. With a Free review account, open Checkout:
   ```powershell
   $checkout = Invoke-RestMethod -Method Post "$base/subscriptions" -Headers $auth -ContentType application/json -Body '{"plan":"pro"}'
   (Invoke-RestMethod "$base/subscriptions/current" -Headers $auth).plan  # still free
   Start-Process $checkout.checkout_url
   ```
4. Complete Stripe's hosted form with a [Stripe test card](https://docs.stripe.com/testing#cards). After the CLI shows successful deliveries, inspect:
   ```powershell
   Invoke-RestMethod "$base/subscriptions/current" -Headers $auth
   Invoke-RestMethod "$base/billing/invoices" -Headers $auth | ConvertTo-Json -Depth 6
   ```
   Expect `pro` / `active`, one monthly statement, and the provider invoice and actual payment matching Stripe's test dashboard. The success redirect alone does not grant access. Share statuses and amounts for acceptance; retain the keys, signing secret, and Checkout URL privately.

Stop the review services with `docker compose --env-file .env.review -p ume-review down` (keeps its volume).

## Verification and limits

- [PowerShell test recipe](migrations/README): run the entire suite on an empty disposable PostgreSQL 16 container, enforce ≥80% services coverage and remove the container. Automated Stripe tests sign real payload bytes and use a simulated provider. [Results](docs/PROGRESS.md#local-verification).
- One API process runs the per-IP/per-key rate limiter and UTC scheduler. Rate limits reset on restart. If the process misses a month close, `app.services.billing.close_previous_period(factory, at)` can be rerun for the first day of the following month; reruns preserve statement and payment history.
- Idempotency defaults to 24 hours. Reusing an expired key is a new billable request. Per-record half-up rounding can differ from rounding an aggregate; statements sum the actual ledger rows.
- Test-mode USD subscriptions only. No AI inference, overage charges, live payments, refunds, admin UI, cross-process rate limiter or ledger partitioning.

[API contract](docs/API.md) · [Database and migrations](docs/DATABASE.md) · [Architecture](docs/ARCHITECTURE.md) · [Workflows](docs/WORKFLOWS.md) · [Engineering spec and test matrix](docs/ENGINEERING_SPEC.md) · [Roadmap](docs/ROADMAP.md) · [Decisions](docs/DECISIONS.md) · [PRD](PRD.md)

## Command launcher design preview

Open `/#/playground` in the frontend preview for the dark command hub. The overview and audit ledger share the same in-memory workspace session. Returning to onboarding or reloading discards the connection; no secret is put into browser storage.

- Use `120 input, 380 output`, or the 500/5,000-token chips, then explicitly press Send.
- **Replay Last Key** resends the exact last accepted attempt and payload; the UI uses the response header to distinguish replay from a new write.
- **5× concurrent** submits five distinct requests and may consume five calls; each outcome is shown separately.
- Standalone mock quota preview never exhausts a live account. Mock Checkout does not create a Stripe session or activate Pro.
- Live Checkout requires the configured test-mode backend; activation still comes from verified webhooks.
- For a network/5xx uncertain outcome, keep the launcher open and retry with its retained original keys. A failed report refresh has a separate read-only retry. Pending keys are not retained after leaving/reloading this screen.

The new launcher, credential dialogs and warm ledger belong to the current Arena review branch, not automatically to the owner's previously tested `83addbc` checkout. Browser/visual acceptance of these changes remains outstanding.

### Token/cost overview preview

`/#/dashboard` now uses the light top-nav analytics view. The month counters and cost total are live shared reports; the chart shows only the API's reported daily window, with a calculated opening monthly balance. Current plan rates are informational and must not be used to reconstruct historical rounded cost shares. Exact input/output cost allocation and 24h/90d/all-time analytics are not supplied by the current API and are explicitly marked unavailable. Workspace settings link back to onboarding, which disconnects the session for credential safety.

### Pipeline canvas (inside Screen 3)

In `/#/playground`, connect a workspace if needed and click **Pipeline Canvas**. **Fire Request** submits the entered token counts using the displayed idempotency key; **New request key** starts a distinct attempt. **Test Duplicate Key Replay** resends the last accepted attempt unchanged. Costs, counters and ledger reports share the existing tenant context.

**Spec View** shows API/SQL contracts; **Verify Step** opens contract details. **Simulate Fail** is an explicitly labeled no-write local scenario, not a server fault-injection endpoint. **Live Run** animates a response-derived illustration, not actual streamed backend spans. Unknown responses never prove rollback. Keep the view mounted to retry uncertain outcomes with the same retained key. **Stripe Webhooks** switches to the signed-event contract graph; it does not send or sign provider events from the browser. Use the documented owner Stripe CLI walkthrough for actual delivery verification.

### Operations grid (inside Screen 3)

In `/#/playground`, click **Operations Grid** for charcoal cards and a bone-cream inspector. Click a card to inspect it; search and filters cover loaded rows, with pagination for older records. **Simulate Metered Call** explicitly sends the 120-input/380-output preset and refreshes shared reports. **Replay Key** is available only for records created by the current mounted grid session; history does not expose old idempotency keys. Unknown outcomes retain an attempt only while this view remains open. **Go Pro via Stripe** uses configured Checkout in live mode; mock mode is clearly no-payment. Blocked/replay attempts, missing key prefixes and cost allocations are explained rather than fabricated.

### Developer quota overview

Open **Overview → Developer View** for the warm-stone workspace; **Analytics View** switches back. The lazy-loaded view includes linked forty-tick quota cards, a six-month UTC activity calendar, reported-window cumulative trend, key creation, safe report export, and billing navigation/Checkout. Calendar dates without API samples are explicitly “not reported” (seven weekday rows retain weekends). Cost has no invented budget ratio; replay/429 history, Stripe delivery health and runtime TTL are not asserted when unavailable. Key creation refreshes shared workspace reports.

Validation: TypeScript/Vite production build passed; the UTC calendar unit test passed. Two added browser tests could not launch because this sandbox lacks Playwright Chromium; visual, mobile and live-provider acceptance remain pending.

### Metering analytics bento

Open **Overview → Bento Analytics** for `MeteringAnalyticsBento.tsx`. The asymmetric six-card grid uses the requested cobalt stripes, rose quota curve, green/blue dot matrices and frosted blue-to-sand insights surface. Shared tenant reports drive current counters and animations after simulator/report refreshes; **Analytics View** returns to the original overview. Insights switches between idempotency information and configured Pro call headroom, linking to Billing for Stripe Checkout.

The explorer opens `#/ledger?inspect=429` or `?inspect=replayed`. These filters deliberately show no rows with an explanation: rejected/replay attempts are not separate usage records. Ingress/auth counts, idempotency accuracy, collision totals, previous-period comparisons and historical directional costs are not returned by the API; this view does not fabricate the reference's sample figures or treat current prices as historical allocations. The quota curve covers reported current-month days with a derived opening balance, not an invented complete monthly history.

### Frosted workspace overview

Open **Overview → Frosted Workspace** for `FrostedWorkspaceOverview.tsx`; **Analytics View** returns to the default overview. The lazy-loaded glassmorphic layout pairs a translucent dark sidebar (`UME Engine`, linear 6-screen navigation, and bottom **+ Create API Key** modal trigger) with a frosted slate canvas containing search/alerts/profile utilities, **Export Report** / **+ Simulate Call** pills, three KPI summary cards (accrued µ$ cost, metered call capacity, and compact token progress bar), a **Live Metered Requests** table with filter/search/inspection, and four **Quick Actions** cards wired through shared `TenantWorkspaceContext`.

Previous-period cost deltas and per-row historical `Key Prefix` fields are not returned by `/billing/summary` or `/usage/history` and remain honestly marked unavailable (`Δ not reported` / `Not reported`). Filtering to **Replayed** or **429 / 402** surfaces ephemeral attempts observed during the active mounted session and explains when none exist because replays and 402/429 rejections do not create separate `usage_records` rows.

### Tenant profile & API security settings (`#/settings`)

Open **Settings** from the workspace rail, or **Tenant & Security Settings** from any overview profile dialog. `TenantSettingsPage.tsx` provides:
- **Tenant Profile (`GET /tenants/me`, `PATCH /tenants/me`):** Edit tenant name and billing contact email (with inline `409 email_taken` and `422` feedback), copy the tenant isolation UUID, view UTC quota limits and current billing period bounds, and see transparent Stripe Customer ID status (`Not exposed by API` because `/subscriptions/current` omits `stripe_customer_id`).
- **API Keys & Security (`GET /api-keys`, `POST /api-keys`, `DELETE /api-keys/{id}`):** Inspect masked prefixes, issue new credentials via the one-time reveal modal, revoke active keys with an explicit warning before revoking the active session key (which causes `401 invalid_api_key`), jump to `/#/playground`, and review the per-key rate limit guardrail. Key creation/last-used timestamps are honestly disclosed as omitted by `GET /api-keys`.
- **Account & Subscription:** Clear the in-memory session (`Log out` to `#/`) and inspect Decision D-6 Pro cancellation semantics (`customer.subscription.deleted` webhook via Stripe rather than a synthetic browser cancel action).

### Precision token & micro-dollar metering card (`MeterUsageActionCard.tsx`)

Open **API Simulator → Meter Card** (`/#/playground`) for the centered precision parameter card:
- **Execution Modes:** Segmented toggle between **Single Call** and **Concurrent Burst (5×)** with an inline **Idempotency-Key** (`8–128` chars) settings drawer and **Replay Same Key** action.
- **Configured Rates & Combined Half-Up Pricing:** Displays configured plan limits and per-million token rates from `TenantWorkspaceContext`. Directional row figures are labeled `Est. share:` whenever single-round half-up arithmetic differs from separate directional rounding (`app/services/pricing.py`), and server response totals remain authoritative.
- **Quota Saturation & Steppers:** Live gradient bar maps current vs projected token saturation across `Min`–`Max` with `±100` steppers clamped to `0–1,000,000` per field, switching the CTA to **Trigger 429 Quota Limit** when projected usage exceeds remaining allowance.

### Frosted Upgrade Plan & Billing summary (`PlansBillingPage.tsx`, `#/billing`)

Open **Plans & Billing** (`#/billing`) to compare plans and inspect period charges:
- **Configured Tiers (`GET /plans`):** Renders **Free** and **Pro** side-by-side over an atmospheric frosted backdrop (`Upgrade Plan`), showing live configured prices (`$0.00` vs configured Pro monthly flat fee), monthly call/token quotas, per-1M token rates, active `BadgeCheck` seal, and `×` return link to Overview (`#/dashboard`).
- **Live Checkout & Mock Preview:** Clicking **Upgrade** executes `POST /subscriptions` (`{ plan: 'pro' }`) and redirects to hosted Stripe Checkout in FastAPI mode, or displays a non-activating preview notice in Mock mode.
- **Period Invoice Breakdown:** Preserves `Monthly plan price`, `Current period flat fee`, `Metered usage · audit only`, `402 past_due / unpaid` settlement notice, and Stripe webhook cancellation guidance directly below the plan cards.

### Clean 3-Tier Plan Selection Modal (`ThreeTierPlanModal.tsx`)

Open **Plans & Billing → 3-Tier Plan Modal** (`#/billing`) for the 3-column tier tray (`Free plan`, elevated `Pro plan`, and `Dedicated tier` `plans` table spec):
- **Dynamic Plan & Micro-Dollar Breakdown:** Reads configured monthly rates (`$0/mth`, `$49/mth` / `49,000,000 µ$`) and quotas from `GET /plans`, with inline **`Find out more`** pricing rules (`2,500,000 µ$/1M` in, `10,000,000 µ$/1M` out, half-up rounding), **`Inspect Plan Spec`**, and Decision D-6 downgrade explanation.
- **2-Step Checkout Flow (`AnimatePresence`):** Clicking **Upgrade to Pro** triggers `POST /subscriptions` and transitions into Step 2 showing either the real returned Stripe Checkout URL (`Open Hosted Stripe Checkout` + `Refresh Subscription Status`) in FastAPI mode or clearly labeled **Mock Preview** webhook controls (`invoice.paid` / `invoice.payment_failed`) in Demo mode without fabricating real Stripe webhooks.
