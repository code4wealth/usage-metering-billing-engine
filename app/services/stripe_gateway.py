"""The only network boundary; Stripe's synchronous SDK runs off the event loop."""

import asyncio
from uuid import UUID

import stripe

from app.core.config import Settings


class StripeGateway:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.client = stripe.StripeClient(settings.stripe_secret_key)

    async def checkout(self, tenant_id: UUID, free_id: UUID, customer: str | None) -> str:
        metadata = {"tenant_id": str(tenant_id), "free_subscription_id": str(free_id)}
        params = {
            "mode": "subscription", "client_reference_id": str(tenant_id), "metadata": metadata,
            "subscription_data": {"metadata": metadata},
            "line_items": [{"price": self.settings.stripe_pro_price_id, "quantity": 1}],
            "success_url": str(self.settings.stripe_checkout_success_url),
            "cancel_url": str(self.settings.stripe_checkout_cancel_url),
        }
        if customer:
            params["customer"] = customer
        result = await asyncio.to_thread(self.client.v1.checkout.sessions.create, params,
                                         options={"idempotency_key": f"checkout:{free_id}"})
        if not result.url:
            raise ValueError("Missing Checkout URL")
        return result.url

    async def subscription(self, subscription_id: str) -> dict:
        subscription = await asyncio.to_thread(self.client.v1.subscriptions.retrieve, subscription_id)
        return subscription.to_dict()

    async def portal(self, customer: str) -> str:
        session = await asyncio.to_thread(self.client.v1.billing_portal.sessions.create,
                                          {"customer": customer, "return_url": str(self.settings.stripe_checkout_cancel_url)})
        return session.url

    async def paid_parts(self, invoice_id: str) -> list[dict]:
        def fetch() -> list[dict]:
            page = self.client.v1.invoice_payments.list({"invoice": invoice_id, "status": "paid", "limit": 100})
            return [payment.to_dict() for payment in page.auto_paging_iter()]
        return await asyncio.to_thread(fetch)
