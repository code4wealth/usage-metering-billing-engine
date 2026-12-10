"""All tables, imported so Base.metadata is complete for Alembic.

Alembic autogenerate compares Base.metadata against the live database; a model
module that is never imported is invisible to it and would be reported as a
table to DROP. Importing every module here is what prevents that.
"""

from app.models.api_key import ApiKey
from app.models.billing import Invoice, Payment, ProviderInvoice
from app.models.idempotency import IdempotencyRecord
from app.models.plan import Plan
from app.models.subscription import Subscription
from app.models.tenant import Tenant
from app.models.usage import UsageCounter, UsageRecord
from app.models.webhook import WebhookEvent

ALL_MODELS = (
    Tenant,
    ApiKey,
    Plan,
    Subscription,
    UsageCounter,
    UsageRecord,
    IdempotencyRecord,
    Invoice,
    ProviderInvoice,
    Payment,
    WebhookEvent,
)

__all__ = [
    "ALL_MODELS",
    "ApiKey",
    "IdempotencyRecord",
    "Invoice",
    "ProviderInvoice",
    "Payment",
    "Plan",
    "Subscription",
    "Tenant",
    "UsageCounter",
    "UsageRecord",
    "WebhookEvent",
]
