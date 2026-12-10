# Architecture

Style: **modular monolith**. One deployable FastAPI app, one PostgreSQL database. No microservices: there is no scaling or team-boundary reason for them. Diagram sources are Graphviz files in `docs/diagrams/src/`; rendered PNGs are in `docs/diagrams/`. Regenerate with `dot -Tpng -Gdpi=130 src/NAME.dot -o NAME.png`.

## 1. System context (Level 0)
![System context](diagrams/01_system_context.png)
The whole backend is one system. Customers call it with an API key; Stripe sends signed webhooks and receives Checkout requests; the operator watches health and logs; PostgreSQL is the only data store.

## 2. Component architecture
![Architecture](diagrams/02_architecture.png)
Layering rule: `api` (HTTP only) calls `services` (business rules) which call `repositories` (SQL). Routers never contain SQL or business logic. The two yellow services (quota, idempotency) are the correctness-critical ones.

| # | Component | Responsibility | Module |
|---|---|---|---|
| 1 | FastAPI app | Routing, validation, error mapping, OpenAPI | `app/main.py`, `app/api/` |
| 2 | Authentication | Create/verify/revoke API keys, resolve tenant | `services/auth.py`, `api/deps.py` |
| 3 | Tenant management | Register, read, update tenant | `services/tenants.py` |
| 4 | Subscription management | Plans, status, billing gate, Checkout | `services/subscriptions.py` |
| 5 | Usage metering | Append ledger rows | `services/metering.py` |
| 6 | Quota enforcement | Atomic check-and-increment | `services/quota.py` |
| 7 | Pricing engine | Tokens to µ$ (pure functions) | `services/pricing.py` |
| 8 | Billing | Period close, invoices, payment mirror | `services/billing.py` |
| 9 | Idempotency | Claim, complete, replay | `services/idempotency.py` |
| 10 | Webhook handler | Verify, dedupe, dispatch Stripe events | `services/webhooks.py` |
| 11 | PostgreSQL | System of record, constraints | `db/`, `migrations/` |
| 12 | Reporting | Read-only usage and billing queries | `services/reporting.py` |

## 3. Level 1 data flow
![DFD level 1](diagrams/03_dfd_level1.png)
Seven processes and seven data stores. Processes 1–5 are the metered request path; 6 is the Stripe webhook path; 7 is the month-end job.

## 4. Request lifecycle (`POST /v1/usage/simulate`)
![Request lifecycle](diagrams/04_request_lifecycle.png)
Key points:
- API-key and billing checks precede the metering transaction. Inside it, the shared tenant lock prevents subscription or statement writers from racing the final plan check; simultaneous metering requests still contend on the counter row.
- Plan limits are read first as plain numbers and passed into the single-table UPDATE (no join inside the locked statement).
- Idempotency insert, counter update, ledger insert and idempotency completion are **one transaction**. If quota fails, everything rolls back, including the idempotency row.
- Behavior of concurrent duplicates (decision P-7): the second request waits on the unique-index lock, then replays the stored response or becomes the owner if the first rolled back. v1 does not return 409 `idempotency_in_progress`.

## 5. Authentication flow
![Auth flow](diagrams/05_auth_flow.png)

## 6. Subscription lifecycle
![Subscription lifecycle](diagrams/06_subscription_lifecycle.png)
`past_due` and `unpaid` return 402 on `/v1/*` only; account and billing read endpoints stay available. A canceled subscription falls back to Free (D-6).

## 7. Tenant onboarding and upgrade workflow
![Onboarding and upgrade](diagrams/09_onboarding_upgrade.png)

## 8. Stripe webhook flow
![Webhook flow](diagrams/08_webhook_flow.png)
The signed inbox entry commits first. The live Stripe read runs outside a transaction. The apply transaction locks the event and tenant, checks whether another worker changed the subscription during that read, and refetches if necessary. Cancellation is terminal for that provider subscription; later receipts can still attach to its historical month.

## 9. Month-end billing workflow
![Billing month end](diagrams/07_billing_month_end.png)
Entitlement overlap selects one monthly fee. Each distinct provider invoice and its actual payment allocations remain independently identifiable under the statement; a receipt may arrive before the calendar close. The close uses the ledger sum and preserves historical amounts.

## 10. Database ER diagram
![ER diagram](diagrams/11_er_diagram.png)
Column details and constraints: `docs/DATABASE.md`.

## 11. Local deployment view
![Deployment](diagrams/10_deployment.png)

## 12. Folder structure
```
usage-metering-billing-engine/
├── app/
│   ├── main.py            # app factory, router mounting, scheduler start/stop
│   ├── core/              # config, security helpers, logging, errors
│   ├── api/               # routers + dependencies (HTTP only)
│   ├── models/            # SQLAlchemy 2.0 models
│   ├── schemas/           # Pydantic request/response models
│   ├── services/          # business rules
│   ├── repositories/      # DB access, always tenant-scoped
│   ├── middleware/        # request-id, rate limit
│   ├── db/                # engine, session, base
│   └── utils/             # time/period helpers, money helpers
├── migrations/            # Alembic
├── tests/                 # unit/, integration/, concurrency/
├── docs/                  # PRD companions, diagrams
├── scripts/               # seed_plans.py, dev helpers
├── Dockerfile
├── docker-compose.yml
├── requirements.txt
├── .env.example
└── README.md
```
