# Usage Metering & Billing Engine

Backend for SaaS and AI API providers: API-key auth, monthly quotas, idempotent usage metering, integer micro-dollar pricing, and Stripe (test mode) billing sync.

> **Status: Phase 0 (planning).** Nothing is implemented yet. Docs describe the plan.

## Stack
Python 3.12 · FastAPI · PostgreSQL 16 · SQLAlchemy 2.0 · Alembic · Docker Compose · Pytest · Stripe test mode · APScheduler

## Documentation
- [PRD](PRD.md)
- [Architecture and diagrams](docs/ARCHITECTURE.md) · [Workflows](docs/WORKFLOWS.md) · [Engineering spec](docs/ENGINEERING_SPEC.md)
- [Database](docs/DATABASE.md)
- [API contract](docs/API.md)
- [Roadmap](docs/ROADMAP.md) · [Progress](docs/PROGRESS.md) · [Decisions](docs/DECISIONS.md)
- [Agent instructions](CLAUDE.md) · [Claude Code start prompt](docs/CLAUDE_CODE_START_PROMPT.md)

## Quick start (will be finalized in Phases 1 and 14)
```powershell
git clone <your-repo-url> D:\projects\usage-metering-billing-engine
cd D:\projects\usage-metering-billing-engine
copy .env.example .env      # then edit values locally; never commit .env
docker compose up -d
```

## Limitations and future scope
To be written in Phase 15 from what is actually built.
