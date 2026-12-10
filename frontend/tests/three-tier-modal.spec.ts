import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { computeCallMultiplier, formatShortMonthly } from '../src/api/billingPlan';

test('three-tier helpers format monthly prices and call multipliers exactly', () => {
  expect(formatShortMonthly(0)).toBe('$0/mth');
  expect(formatShortMonthly(49_000_000)).toBe('$49/mth');
  expect(formatShortMonthly(19_990_000)).toBe('$19.99/mth');
  expect(formatShortMonthly(19_995_000)).toBe('$19.995000/mth');
  expect(formatShortMonthly(null, 'Custom')).toBe('Custom');

  expect(computeCallMultiplier(50_000, 1_000)).toBe('50× Free');
  expect(computeCallMultiplier(2_500, 1_000)).toBe('2.5× Free');
  expect(computeCallMultiplier(50_000, null)).toBeNull();
});

test('three-tier plan modal compares tiers, runs step 2 mock/live checkout and fits all viewports', async ({ page }) => {
  await page.goto('/#/billing');
  await page.getByRole('button', { name: '3-Tier Plan Modal', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('$0/mth');
  await expect(dialog).toContainText('$49/mth');
  await expect(dialog).toContainText('50× Free');
  await expect(dialog).toContainText('Custom');
  await expect(dialog.getByRole('tooltip')).toContainText('Simulate webhook');

  await dialog.getByRole('button', { name: 'Inspect Plan Spec', exact: true }).click();
  await expect(dialog.getByRole('region', { name: 'Plans specification' })).toContainText('base_price_micro_usd');

  await dialog.getByRole('button', { name: 'Find out more', exact: true }).click();
  await expect(dialog.getByRole('region', { name: 'Micro-Dollar Pricing' })).toContainText('2,500,000 µ$/1M');

  await dialog.getByRole('button', { name: 'Upgrade to Pro', exact: true }).click();
  await expect(dialog).toContainText('Mock Checkout Preview');
  await dialog.getByRole('button', { name: 'Simulate Webhook: invoice.paid (Mock Preview)', exact: true }).click();
  await expect(dialog.getByRole('status')).toContainText('50,000 calls / 5,000,000 tokens');

  await dialog.getByRole('button', { name: 'Back to 3-tier comparison', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Downgrade plan', exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Downgrade plan', exact: true }).click();
  await expect(dialog.getByRole('region', { name: 'Downgrade guidance' })).toContainText('customer.subscription.deleted');

  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }

  await dialog.getByRole('button', { name: 'Close plan modal', exact: true }).click();
  await expect(dialog).toBeHidden();

  // Live POST /subscriptions Step 2 Checkout URL flow
  const key = `ume_abcd1234_${'C'.repeat(43)}`, tenant = randomUUID();
  const period = { period_start: '2026-12-01', period_end: '2027-01-01' };
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    switch (url.pathname) {
      case '/api/tenants/me': return route.fulfill({ json: { tenant_id: tenant, name: 'Tier Modal Team' } });
      case '/api/usage': return route.fulfill({ json: { ...period, api_calls_used: 12, api_calls_limit: 1000, tokens_used: 1200, tokens_limit: 100_000, input_tokens: 400, output_tokens: 800, rate_limit_per_minute: 60, last_seven_days: [] } });
      case '/api/subscriptions/current': return route.fulfill({ json: { plan: 'free', status: 'active' } });
      case '/api/plans': return route.fulfill({ json: [
        { code: 'free', base_price_micro_usd: 0, monthly_call_limit: 1000, monthly_token_limit: 100_000, input_rate_micro_per_million: 2_500_000, output_rate_micro_per_million: 10_000_000 },
        { code: 'pro', base_price_micro_usd: 49_000_000, monthly_call_limit: 50_000, monthly_token_limit: 5_000_000, input_rate_micro_per_million: 2_500_000, output_rate_micro_per_million: 10_000_000 },
      ] });
      case '/api/billing/summary': return route.fulfill({ json: { ...period, base_fee_micro_usd: 0, usage_cost_micro_usd: 8_800 } });
      case '/api/api-keys': return route.fulfill({ json: [] });
      case '/api/usage/history': return route.fulfill({ json: { items: [], next_cursor: null } });
      case '/api/subscriptions': return route.fulfill({ status: 201, json: { checkout_url: 'https://checkout.stripe.test/c/pay/cs_test_live' } });
      default: throw new Error(`Unexpected request: ${url.pathname}`);
    }
  });
  await page.goto('/#/billing');
  await page.getByLabel('API mode').selectOption('live');
  await page.getByLabel('Saved API key').fill(key);
  await page.getByRole('button', { name: 'Read current quota' }).click();
  await page.getByRole('button', { name: '3-Tier Plan Modal', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Upgrade to Pro', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('https://checkout.stripe.test/c/pay/cs_test_live');
  await expect(page.getByRole('dialog').getByRole('button', { name: /Open Hosted Stripe Checkout/ })).toBeVisible();
});
