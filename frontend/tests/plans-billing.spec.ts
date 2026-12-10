import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { formatAllowanceLabel, resolvePlanCards } from '../src/api/billingPlan';
import type { DashboardReport } from '../src/api/overview';

function sampleReport(overrides: Partial<DashboardReport> = {}): DashboardReport {
  return {
    usage: {
      period_start: '2026-12-01',
      period_end: '2027-01-01',
      api_calls_used: 640,
      api_calls_limit: 1_000,
      tokens_used: 64_200,
      tokens_limit: 100_000,
      input_tokens: 21_400,
      output_tokens: 42_800,
      last_seven_days: [],
      rate_limit_per_minute: 120,
    },
    subscription: { plan: 'free', status: 'active' },
    billing: { base_fee_micro_usd: 0, usage_cost_micro_usd: 470_000 },
    monthlyPrice: 0,
    keys: [],
    history: { items: [], next_cursor: null },
    pricing: { input_rate_micro_per_million: 2_500_000, output_rate_micro_per_million: 10_000_000 },
    proOffer: { base_price_micro_usd: 49_000_000, monthly_call_limit: 50_000, monthly_token_limit: 5_000_000 },
    plans: [
      {
        code: 'free',
        base_price_micro_usd: 0,
        monthly_call_limit: 1_000,
        monthly_token_limit: 100_000,
        input_rate_micro_per_million: 2_500_000,
        output_rate_micro_per_million: 10_000_000,
      },
      {
        code: 'pro',
        base_price_micro_usd: 39_000_000,
        monthly_call_limit: 50_000,
        monthly_token_limit: 5_000_000,
        input_rate_micro_per_million: 1_500_000,
        output_rate_micro_per_million: 3_500_000,
      },
    ],
    ...overrides,
  };
}

test('plan comparison helper resolves live /plans pricing and active state cleanly', () => {
  const freeState = resolvePlanCards(sampleReport());
  expect(freeState.activePlan).toBe('free');
  expect(freeState.paused).toBe(false);
  expect(freeState.free.isCurrent).toBe(true);
  expect(freeState.free.priceText).toBe('$0.00');
  expect(freeState.pro.isCurrent).toBe(false);
  expect(freeState.pro.priceText).toBe('$39.00');
  expect(freeState.pro.inputRate).toBe(1_500_000);
  expect(formatAllowanceLabel(freeState.pro.callLimit, 'calls', 'n/a')).toBe('50,000 calls');
});

test('plan comparison helper handles Pro past_due and avoids fabricating missing Free tier details', () => {
  const proPaused = resolvePlanCards(sampleReport({
    subscription: { plan: 'pro', status: 'past_due' },
    monthlyPrice: 49_000_000,
    plans: undefined,
    usage: {
      period_start: '2026-12-01',
      period_end: '2027-01-01',
      api_calls_used: 840,
      api_calls_limit: 50_000,
      tokens_used: 64_200,
      tokens_limit: 5_000_000,
      input_tokens: 21_400,
      output_tokens: 42_800,
      last_seven_days: [],
      rate_limit_per_minute: 120,
    },
  }));
  expect(proPaused.activePlan).toBe('pro');
  expect(proPaused.paused).toBe(true);
  expect(proPaused.pro.isCurrent).toBe(true);
  expect(proPaused.pro.priceText).toBe('$49.00');
  expect(proPaused.free.isCurrent).toBe(false);
  expect(proPaused.free.priceText).toBeNull();
  expect(proPaused.free.callLimit).toBeNull();
  expect(formatAllowanceLabel(proPaused.free.callLimit, 'calls', 'Configured by /plans')).toBe('Configured by /plans');
});

test('plans billing frosted screen shows plans, Stripe Checkout handoff, 402 invoice warning and mobile fit', async ({ page }) => {
  await page.goto('/#/billing');
  await expect(page.getByRole('heading', { name: 'Upgrade Plan', exact: true })).toBeVisible();
  await expect(page.locator('.billing-glass-card').nth(0)).toContainText('$0.00');
  await expect(page.locator('.billing-glass-card').nth(0)).toContainText('Current Plan');
  await expect(page.locator('.billing-glass-card').nth(1)).toContainText('$49.00');
  await expect(page.locator('.billing-summary-glass')).toContainText('Monthly plan price');

  await page.getByRole('button', { name: 'Upgrade', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Checkout preview: Pro is $49.00/month');

  await page.getByLabel('Preview State').selectOption('past_due');
  await expect(page.locator('.billing-glass-card').nth(1)).toContainText('Current Plan · past_due');
  await expect(page.locator('.billing-paused-note')).toContainText('Settle the outstanding Stripe invoice');

  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }

  await page.getByRole('link', { name: 'Return to Overview', exact: true }).click();
  await expect(page).toHaveURL(/#\/dashboard$/);

  // Live POST /subscriptions Checkout handoff
  const key = `ume_abcd1234_${'B'.repeat(43)}`, tenant = randomUUID();
  let checkouts = 0;
  const period = { period_start: '2026-12-01', period_end: '2027-01-01' };
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    switch (url.pathname) {
      case '/api/tenants/me': return route.fulfill({ json: { tenant_id: tenant, name: 'Billing Team' } });
      case '/api/usage': return route.fulfill({ json: { ...period, api_calls_used: 120, api_calls_limit: 1000, tokens_used: 12_000, tokens_limit: 100_000, input_tokens: 4_000, output_tokens: 8_000, rate_limit_per_minute: 60, last_seven_days: [] } });
      case '/api/subscriptions/current': return route.fulfill({ json: { plan: 'free', status: 'active' } });
      case '/api/plans': return route.fulfill({ json: [
        { code: 'free', base_price_micro_usd: 0, monthly_call_limit: 1000, monthly_token_limit: 100_000, input_rate_micro_per_million: 2_500_000, output_rate_micro_per_million: 10_000_000 },
        { code: 'pro', base_price_micro_usd: 39_000_000, monthly_call_limit: 50_000, monthly_token_limit: 5_000_000, input_rate_micro_per_million: 1_500_000, output_rate_micro_per_million: 3_500_000 },
      ] });
      case '/api/billing/summary': return route.fulfill({ json: { ...period, base_fee_micro_usd: 0, usage_cost_micro_usd: 90_000 } });
      case '/api/api-keys': return route.fulfill({ json: [] });
      case '/api/usage/history': return route.fulfill({ json: { items: [], next_cursor: null } });
      case '/api/subscriptions': checkouts++; return route.fulfill({ status: 201, json: { checkout_url: 'https://checkout.stripe.test/plans-billing' } });
      default: throw new Error(`Unexpected request: ${url.pathname}`);
    }
  });
  await page.route('https://checkout.stripe.test/**', (route) => route.fulfill({ body: 'Stripe Checkout Session' }));
  await page.goto('/#/billing');
  await page.getByLabel('API mode').selectOption('live');
  await page.getByLabel('Saved API key').fill(key);
  await page.getByRole('button', { name: 'Read current quota' }).click();
  await expect(page.locator('.billing-glass-card').nth(1)).toContainText('$39.00');
  await page.getByRole('button', { name: 'Upgrade', exact: true }).click();
  await expect(page).toHaveURL('https://checkout.stripe.test/plans-billing');
  expect(checkouts).toBe(1);
});
