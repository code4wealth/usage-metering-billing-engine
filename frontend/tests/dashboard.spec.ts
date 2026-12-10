import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

const gauge = (page: Page, name = 'API Calls Quota') => page.getByRole('progressbar', { name });
async function connect(page: Page, key: string) {
  await page.goto('/#/dashboard');
  await page.getByLabel('API mode', { exact: true }).selectOption('live');
  await page.getByLabel('Saved API key').fill(key);
  await page.getByRole('button', { name: 'Read current quota' }).click();
  await expect(gauge(page)).toBeVisible();
}
async function simulator(page: Page) {
  await page.getByRole('link', { name: 'Simulate Call', exact: true }).click();
}
async function overview(page: Page) {
  await page.getByRole('navigation', { name: 'Command workflow' }).getByRole('link', { name: 'Overview & Quota', exact: true }).click();
}

test('preview states isolate writes and preserve report access during billing restrictions', async ({ page }) => {
  const writes: string[] = [];
  page.on('request', (req) => { if (new URL(req.url()).pathname.startsWith('/api/')) writes.push(req.method()); });
  await page.goto('/#/dashboard');
  await expect(gauge(page)).toHaveAttribute('value', '640');
  await page.getByLabel('Preview State').selectOption('warning');
  await expect(gauge(page)).toHaveAttribute('value', '840');
  await simulator(page);
  await page.getByRole('button', { name: 'Send metered command', exact: true }).click();
  await expect(page.locator('.command-status')).toHaveText('200 OK');
  await overview(page);
  await expect(gauge(page)).toHaveAttribute('value', '841');
  await expect(gauge(page, 'Token Allowance')).toHaveAttribute('value', '64700');
  await page.getByLabel('Preview State').selectOption('exhausted');
  await expect(page.locator('.token-quota-strip')).toContainText('Quota exhausted');
  await page.getByLabel('Preview State').selectOption('past_due');
  await expect(page.locator('.billing-banner')).toContainText('billing_past_due');
  await page.getByRole('navigation', { name: 'Token analytics navigation' }).getByRole('link', { name: 'Logs', exact: true }).click();
  await expect(page.locator('.audit-table tbody tr')).toHaveCount(5);
  await page.getByRole('navigation', { name: 'Linear tenant workflow' }).getByRole('link', { name: 'Plans & Billing', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Pro plan · past_due' })).toBeVisible();
  expect(writes).toEqual([]);
});

test('UTC year rollover resets monthly counters without erasing the ledger', async ({ page }) => {
  await page.clock.install({ time: new Date('2028-12-31T23:58:00Z') });
  await page.clock.pauseAt(new Date('2028-12-31T23:59:59.500Z'));
  await page.goto('/#/dashboard');
  await expect(page.locator('.token-metric').nth(3)).toContainText('0d 00h');
  await page.clock.runFor(1500);
  await expect(gauge(page)).toHaveAttribute('value', '0');
  await expect(gauge(page, 'Token Allowance')).toHaveAttribute('value', '0');
  await expect(page.locator('.token-metric').nth(3)).toContainText('2029-02-01');
  await page.getByRole('navigation', { name: 'Token analytics navigation' }).getByRole('link', { name: 'Logs', exact: true }).click();
  await page.getByLabel('UTC period filter').selectOption('all');
  await expect(page.locator('.audit-table tbody tr')).toHaveCount(5);
});

test('top navigation, chart keyboard points and responsive metrics fit the viewport', async ({ page }) => {
  await page.goto('/#/dashboard');
  for (const width of [320, 390, 768, 820, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
  const point = page.locator('.token-chart-wrapper [role="button"]').first();
  await point.focus();
  await expect(point).toBeFocused();
  await expect(page.locator('.token-chart-tooltip')).toBeVisible();
});

test('live contracts display configured pricing, billing/quota errors, and explicit Checkout handoff', async ({ page }) => {
  const key = `ume_abcd1234_${'A'.repeat(43)}`, tenant = randomUUID();
  let status = 'unpaid', plan = 'pro', code = 'billing_unpaid', checkouts = 0, callsUsed = 799;
  const period = { period_start: '2026-12-01', period_end: '2027-01-01' };
  await page.clock.setFixedTime(new Date('2026-12-10T00:00:00Z'));
  await page.route('**/api/**', async (route) => {
    const req = route.request(), url = new URL(req.url());
    if (url.pathname !== '/api/plans') expect(req.headers()['x-api-key']).toBe(key);
    switch (url.pathname) {
      case '/api/tenants/me': return route.fulfill({ json: { tenant_id: tenant, name: 'Contract tenant' } });
      case '/api/usage': return route.fulfill({ json: { ...period, api_calls_used: callsUsed, api_calls_limit: 1000, tokens_used: 99_900, tokens_limit: 100_000, input_tokens: 33_300, output_tokens: 66_600, rate_limit_per_minute: 41, last_seven_days: [] } });
      case '/api/subscriptions/current': return route.fulfill({ json: { plan, status } });
      case '/api/plans': return route.fulfill({ json: ['free', 'pro'].map((code) => ({ code, base_price_micro_usd: code === 'pro' ? 39_000_000 : 0, monthly_call_limit: 50_000, monthly_token_limit: 5_000_000, input_rate_micro_per_million: 1_500_000, output_rate_micro_per_million: 3_500_000 })) });
      case '/api/billing/summary': return route.fulfill({ json: { ...period, base_fee_micro_usd: 39_000_000, usage_cost_micro_usd: 4100 } });
      case '/api/api-keys': return route.fulfill({ json: [] });
      case '/api/usage/history': return route.fulfill({ json: { items: [], next_cursor: null } });
      case '/api/v1/usage/simulate': return route.fulfill({ status: code === 'billing_unpaid' ? 402 : 429, headers: { 'Retry-After': '42' }, json: { error: { code } } });
      case '/api/subscriptions': checkouts++; return route.fulfill({ status: 201, json: { checkout_url: 'https://checkout.stripe.test/overview' } });
      default: throw new Error(`Unexpected request: ${url.pathname}`);
    }
  });
  await page.route('https://checkout.stripe.test/**', (route) => route.fulfill({ body: 'Intercepted hosted Checkout' }));
  await connect(page, key);
  await expect(page.locator('.token-pro-offer')).toContainText('$39.000000');
  await expect(page.locator('.token-cost-hero')).toContainText('$0.004100');
  await expect(page.locator('.token-cost-table')).toContainText('1,500,000');
  await simulator(page);
  await page.getByRole('button', { name: 'Send metered command', exact: true }).click();
  await expect(page.locator('.command-receipt')).toContainText('402 billing_unpaid');
  status = 'active'; plan = 'free'; code = 'quota_tokens_exceeded'; callsUsed = 800;
  await page.getByRole('button', { name: 'Refresh reports', exact: true }).click();
  await page.getByRole('button', { name: 'Send metered command', exact: true }).click();
  await expect(page.locator('.command-receipt')).toContainText('429 quota_tokens_exceeded');
  await expect(page.locator('.command-receipt')).toContainText('Retry-After: 42');
  code = 'rate_limited';
  await page.getByRole('button', { name: 'Send metered command', exact: true }).click();
  await expect(page.locator('.command-receipt')).toContainText('rate_limited');
  await page.getByLabel('Execution mode').selectOption('checkout');
  await page.getByRole('button', { name: 'Open Stripe Checkout', exact: true }).click();
  await expect(page).toHaveURL('https://checkout.stripe.test/overview'); expect(checkouts).toBe(1);
});

if (process.env.UME_TEST_LIVE === '1' && process.env.UME_API_TARGET) {
  test('live tenant identity rejects another workspace and a revoked credential', async ({ page, request }) => {
    await page.goto('/');
    await page.getByLabel('API mode', { exact: true }).selectOption('live');
    await page.getByLabel('Organization / Tenant Name').fill('Overview team');
    await page.getByLabel('Work Email').fill(`identity-${randomUUID()}@example.com`);
    await page.getByRole('button', { name: 'Create Account & Generate Key' }).click();
    const root = await page.locator('.key-value').innerText();
    await page.getByRole('checkbox').check();
    await page.getByRole('button', { name: 'Continue to Workspace' }).click();
    await page.getByRole('link', { name: 'Go to Quota Dashboard' }).click();
    const other = await request.post('/api/tenants', { data: { name: 'Other', email: `other-${randomUUID()}@example.com` } });
    await page.getByLabel('Saved API key').fill((await other.json()).api_key);
    await page.getByRole('button', { name: 'Read current quota' }).click();
    await expect(page.getByRole('alert')).toContainText('403 wrong_workspace');
    const headers = { 'X-API-Key': root };
    const [publicRoot] = await (await request.get('/api/api-keys', { headers })).json();
    const secondary = await (await request.post('/api/api-keys', { headers, data: { label: 'Reader' } })).json();
    const reader = { 'X-API-Key': secondary.api_key };
    expect((await request.delete(`/api/api-keys/${publicRoot.id}`, { headers: reader })).status()).toBe(204);
    await page.getByLabel('Saved API key').fill(secondary.api_key);
    await page.getByRole('button', { name: 'Read current quota' }).click();
    await expect(page.getByRole('heading', { name: 'Welcome back, Overview team' })).toBeVisible();
    expect((await request.delete(`/api/api-keys/${secondary.id}`, { headers: reader })).status()).toBe(204);
    await page.getByRole('button', { name: 'Refresh reports', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('401 invalid_api_key');
    await expect(page.getByLabel('Saved API key')).toBeEmpty();
  });

  test('live lost-response retry reuses key; failed report read never resubmits an accepted write', async ({ page, request }) => {
    const signup = await request.post('/api/tenants', { data: { name: 'Live overview', email: `overview-${randomUUID()}@example.com` } });
    const { api_key: key } = await signup.json();
    await connect(page, key); await simulator(page);
    const attempts: string[] = [];
    await page.route('**/api/v1/usage/simulate', async (route) => {
      attempts.push(route.request().headers()['idempotency-key']);
      if (attempts.length !== 1) return route.continue();
      expect((await route.fetch()).status()).toBe(200); await route.abort('failed');
    });
    await page.getByRole('button', { name: 'Send metered command', exact: true }).click();
    await expect(page.locator('.command-receipt')).toContainText('Outcome unknown');
    await page.getByRole('button', { name: 'Retry uncertain requests with same keys' }).click();
    await expect(page.locator('.command-status')).toHaveText('200 REPLAYED');
    expect(attempts[1]).toBe(attempts[0]);
    await page.route('**/api/billing/summary', (route) => route.fulfill({ status: 503, json: { error: { code: 'unavailable' } } }), { times: 1 });
    await page.getByRole('button', { name: 'Send metered command', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Refresh reports only · no new write' })).toBeVisible();
    await page.getByRole('button', { name: 'Refresh reports only · no new write' }).click();
    await expect(page.locator('.command-quota')).toContainText('2 / 1,000');
    expect(attempts).toHaveLength(3);
    await overview(page);
    await expect(gauge(page)).toHaveAttribute('value', '2');
    expect(await page.evaluate((secret) => [document.body.innerHTML, JSON.stringify(sessionStorage), JSON.stringify(localStorage), location.href].every((value) => !value.includes(secret)), key)).toBe(true);
    await page.getByRole('button', { name: 'Disconnect key' }).click();
    await expect(page.getByLabel('Saved API key')).toBeEmpty();
  });
}
