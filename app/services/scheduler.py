from apscheduler.schedulers.asyncio import AsyncIOScheduler
from apscheduler.triggers.cron import CronTrigger
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.services.billing import close_previous_period, purge_expired


def build_scheduler(factory: async_sessionmaker[AsyncSession]) -> AsyncIOScheduler:
    scheduler = AsyncIOScheduler(timezone="UTC", job_defaults={"coalesce": True, "max_instances": 1, "misfire_grace_time": 3600})
    scheduler.add_job(close_previous_period, CronTrigger(day=1, hour=0, minute=0, second=5, timezone="UTC"),
                      id="close_period", args=[factory], replace_existing=True)
    scheduler.add_job(purge_expired, CronTrigger(hour=3, minute=0, second=0, timezone="UTC"),
                      id="purge_idempotency", args=[factory], replace_existing=True)
    return scheduler
