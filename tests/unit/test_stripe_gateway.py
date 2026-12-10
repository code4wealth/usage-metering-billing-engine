"""Exercise the installed SDK on a simulated HTTP transport; no Stripe credentials or network."""

import json
from threading import get_ident
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4

import stripe

from app.services.stripe_gateway import StripeGateway


async def test_checkout_subscription_and_paginated_payments(settings):
    main_thread = get_ident()
    tenant, free = uuid4(), uuid4()
    seen = []

    class SimulatedAPI(stripe.HTTPClient):
        name = "simulated-stripe"

        def request(self, method, url, headers, post_data=None, **kwargs):
            assert get_ident() != main_thread
            path = urlsplit(url).path
            seen.append(path)
            if path == "/v1/checkout/sessions":
                assert method.lower() == "post" and headers["Idempotency-Key"] == f"checkout:{free}"
                form = parse_qs(post_data)
                assert form["mode"] == ["subscription"] and form["customer"] == ["cus_test_owner"]
                assert form["line_items[0][price]"] == [settings.stripe_pro_price_id]
                assert form["subscription_data[metadata][tenant_id]"] == [str(tenant)]
                assert form["success_url"] == [str(settings.stripe_checkout_success_url)]
                assert form["cancel_url"] == [str(settings.stripe_checkout_cancel_url)]
                result = {"object": "checkout.session", "id": "cs_test_owner", "url": "https://checkout.example.test/one"}
            elif path == "/v1/subscriptions/sub_test_owner":
                result = {"object": "subscription", "id": "sub_test_owner", "status": "active"}
            elif path == "/v1/billing_portal/sessions":
                assert parse_qs(post_data)['customer'] == ['cus_test_owner']
                result = {'object': 'billing_portal.session', 'id': 'bps_dummy', 'url': 'https://billing.example.test/owner'}
            else:
                assert path == "/v1/invoice_payments"
                query = parse_qs(urlsplit(url).query)
                assert query["invoice"] == ["in_test_owner"] and query["status"] == ["paid"]
                first = "starting_after" not in query
                ref = "inpay_one" if first else "inpay_two"
                result = {"object": "list", "url": path, "has_more": first,
                          "data": [{"object": "invoice_payment", "id": ref, "status": "paid"}]}
            return json.dumps(result), 200, {"Content-Type": "application/json"}

    gateway = StripeGateway(settings)
    gateway.client = stripe.StripeClient(settings.stripe_secret_key, http_client=SimulatedAPI())
    assert await gateway.checkout(tenant, free, "cus_test_owner") == "https://checkout.example.test/one"
    assert (await gateway.subscription("sub_test_owner"))["status"] == "active"
    assert [p["id"] for p in await gateway.paid_parts("in_test_owner")] == ["inpay_one", "inpay_two"]
    assert seen == ["/v1/checkout/sessions", "/v1/subscriptions/sub_test_owner", "/v1/invoice_payments", "/v1/invoice_payments"]
    assert await gateway.portal('cus_test_owner') == 'https://billing.example.test/owner'
