# Usage Metering & Billing Engine

FastAPI and PostgreSQL track API calls and tokens per tenant. A successful request reserves quota, writes one usage record, and saves its replay response in a single transaction. Retrying it with the same idempotency key does not count it twice.

| Plan | Calls / UTC month | Tokens / UTC month | Monthly statement |
|---|---:|---:|---:|
| Free | 1,000 | 100,000 | USD 0 |
| Pro | 50,000 | 5,000,000 | USD 49 if Pro overlapped the month |

Usage is priced at USD 2.50 per million input tokens and USD 10 per million output tokens. This cost is informational. Each Stripe invoice and its actual payments are listed separately under the statement. A tenant who cancels and rejoins can have two Stripe charges and one USD 49 statement.

**Status:** Phases 1–4 owner-verified. Phases 5–15 are implemented and await owner acceptance. See the [backend verification](docs/PROGRESS.md#local-verification) and [Screens 3–6 results](docs/PROGRESS.md#screens-36--simulator-ledger-keys-and-billing).

## Preview tenant onboarding (Screen 1)

With Node.js 22.12+ and npm, start the independent React frontend in PowerShell:

```powershell
cd D:\projects\usage-metering-billing-engine\frontend
. ..\.venv\Scripts\Activate.ps1
npm ci
npm run dev -- --host 127.0.0.1
```

Open the local URL Vite prints (normally `http://127.0.0.1:5173`). **Mock API** is selected by default: accounts last until a reload, and no request is sent to FastAPI or Stripe. Use `taken@example.com` to preview the duplicate-email message or `limited@example.com` for the rate-limit toast. In mock mode the terminal snippets illustrate the FastAPI contract; the playground runs the example against the in-browser mock.

For **FastAPI** mode, first [start the isolated backend](#run-a-fresh-local-instance-powershell). In the frontend terminal set `$env:UME_API_TARGET='http://127.0.0.1:18000'` before starting Vite, then select **FastAPI** beneath the form. Vite proxies `/api/` to that backend (default `http://127.0.0.1:8000`); a production host serving `frontend/dist` needs the same prefix rewrite. Set `VITE_API_MODE=live` to change the initial selection. Keep Stripe and database secrets on the backend.

Save the root key at Step 2. Continue dispatches a final quota and cost read and immediately clears the key from both panes. The meters start at zero and reflect any call you already made with the snippet. The workspace (`#/dashboard` or `#/playground`) and onboarding Checkout ask for your saved key. The curl snippet is for a POSIX shell; Python uses `requests`. Both use the same idempotency key for a retry.

From `frontend`, `npm run build` type-checks and produces `dist/`. To run browser regressions: `npx playwright install chromium`, then `npm test`. With Chrome already installed, set `$env:UME_TEST_BROWSER='chrome'` instead. Browser tests use mock data and intercepted HTTP by default; setting **both** `UME_TEST_LIVE=1` and `UME_API_TARGET` opts into creating tenants and usage on an explicitly disposable backend.

## Preview the quota dashboard (Screen 2)

Start the frontend as above and open [the overview](http://127.0.0.1:5173/#/dashboard). A direct visit in **Mock API** opens Acme Labs. **Preview State** beside the API mode selects Healthy 64%, Warning 84%, 2 calls left, 429 Exhausted, or 402 Past Due. Each fixture keeps its own changes until you leave the shell or reload. **Run 500-Token Test Call** adds one request to the selected fixture, or displays the billing/quota error without changing the ledger. Registered tenants have their own workspace.

To see a real tenant, select **FastAPI** and enter a saved key, or follow **Go to Quota Dashboard** after onboarding. Use the current backend build from the [isolated startup recipe](#run-a-fresh-local-instance-powershell). The same shell serves Overview, API Simulator, Usage Ledger, API Keys and Plans & Billing. Re-entering a key connects it in memory for that shell. **Disconnect key**, leaving the shell, or reloading releases it. The dashboard can then be opened again with a saved key. Neither browser storage nor URLs contain credentials.

The segmented meters use the actual monthly counters. The cost card adds the statement’s flat fee and metered **audit** cost; it is not an amount due. The preset uses 120 input and 380 output tokens (4,100 µ$ at the approved rates). After a lost response, retry in the same connected workspace within the configured idempotency window. If only a report read fails after acceptance, use **Refresh reports**. Reports also refresh at UTC month rollover. Checkout uses the authenticated tenant’s `POST /subscriptions`; the return URL does not grant Pro.

Only active public prefixes from `GET /api-keys` are displayed on Overview. Onboarding identifies its root prefix. When connecting directly to an existing multi-key account, the API does not identify the original key; the strip labels the authenticated prefix **Connected API key** instead.

For the visual checks, run `npx skills@1.10.1 install --frozen-lockfile` from the repository root to restore the pinned [Taste skill](https://github.com/Leonxlnx/taste-skill). The app builds and runs independently of that tool.

## Simulator, ledger, keys and billing (Screens 3–6)

| Workspace page | What to try |
|---|---|
| [API Simulator](http://127.0.0.1:5173/#/playground) | Send a normal call, replay it, then reuse its key with a different payload. Compare the headers, counter changes and pipeline stop. With **2 calls left**, fire five distinct keys: two commit. In a healthy fixture, five simultaneous calls with one fresh shared key commit once and replay four times. |
| [Usage Ledger](http://127.0.0.1:5173/#/ledger) | Select a UTC day on the heatmap or search a request/idempotency prefix with `Ctrl+K` / `⌘K`. Open **Proof** for stored rates and exact arithmetic. JSON and CSV export every matching row, including pages not yet loaded. |
| [API Keys](http://127.0.0.1:5173/#/keys) | Create a labeled key, save it at the one-time reveal, and use **Pasted test key** in the simulator. Revoke it by UUID; the same credential now receives `401 invalid_api_key`. Profile edits update the shell. |
| [Plans & Billing](http://127.0.0.1:5173/#/billing) | Compare the quota month with the Stripe period, then inspect the statement and receipt JSON. In mock mode, apply Checkout, failed payment, paid invoice and cancellation events. In FastAPI mode, follow the returned Checkout or portal link; signed events update the entitlement. |

The simulator, quota overview and statements read the same tenant state. Session runs contain only masked credential labels. A response lost after sending can be retried with its original key and payload; once success is known, **Refresh reports** retries only reads. The statement's **audit total** is base fee plus usage. The assessment follows the flat-fee rule, while Stripe amounts billed, paid and individual payments are shown separately.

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
STRIPE_CHECKOUT_SUCCESS_URL=http://localhost:18000/docs
STRIPE_CHECKOUT_CANCEL_URL=http://localhost:18000/docs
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
