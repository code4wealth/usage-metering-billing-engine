import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

const gauge = (page: Page, name = 'API Calls Quota') => page.getByRole('progressbar', { name });
const preset = (page: Page) => page.getByRole('button', { name: 'Run 500-Token Test Call' });
const state = (page: Page) => page.getByLabel('Preview State');
const rows = (page: Page) => page.locator('.ledger-table tbody tr');

async function connect(page: Page, key: string) {
  await page.goto('/#/dashboard');
  await page.getByLabel('API mode').selectOption('live');
  await expect(state(page)).toHaveCount(0);
  await page.getByLabel('Saved API key').fill(key);
  await page.getByRole('button', { name: 'Read current quota' }).click();
  await expect(gauge(page)).toBeVisible();
}

test('preview states isolate writes, display both quota codes and keep reports open during a 402', async ({ page }) => {
  const traffic: string[] = [];
  page.on('request', (req) => { if (new URL(req.url()).pathname.startsWith('/api/')) traffic.push(req.method()); });
  let copied = '';
  await page.exposeFunction('copyRequest', (value: string) => { copied = value; });
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { value: {
    writeText: (window as unknown as { copyRequest: (v: string) => Promise<void> }).copyRequest,
  } }));
  await page.goto('/#/dashboard');
  await expect(gauge(page)).toHaveAttribute('aria-valuenow', '640');
  await expect(rows(page)).toHaveCount(5);
  await expect(page.locator('.quick-strip')).toContainText('ume_a9f3k1b2_••••••••');
  await page.getByRole('button', { name: 'Upgrade to Pro' }).click();
  await expect(page.getByRole('status')).toContainText('still on Free');
  await state(page).selectOption('warning');
  await expect(gauge(page)).toHaveAttribute('aria-valuenow', '840');
  await expect(page.locator('.quota-panel')).toContainText('Approaching Free limit');
  await expect(page.locator('.metrics-grid')).toContainText('21,400 in · 42,800 out');
  await preset(page).click();
  await expect(gauge(page)).toHaveAttribute('aria-valuenow', '841');
  await expect(gauge(page, 'Token Allowance')).toHaveAttribute('aria-valuenow', '64700');
  await expect(rows(page).first()).toContainText('4,100');
  const id = await rows(page).first().getByRole('button').getAttribute('title');
  await rows(page).first().getByRole('button').click();
  expect(copied).toBe(id);
  await page.getByRole('link', { name: 'View Full Ledger' }).click();
  await page.getByRole('button', { name: 'Load older requests' }).click();
  await expect(page.locator('.audit-table tbody tr')).toHaveCount(40);
  await page.getByRole('link', { name: 'Overview' }).click();
  await expect(gauge(page)).toHaveAttribute('aria-valuenow', '841');
  await state(page).selectOption('exhausted');
  await expect(page.locator('.quota-panel')).toContainText('429 quota_calls_exceeded');
  await expect(page.locator('.quota-panel')).toContainText('429 quota_tokens_exceeded');
  await preset(page).click();
  await expect(page.getByRole('alert')).toContainText('Retry-After:');
  await expect(gauge(page)).toHaveAttribute('aria-valuenow', '1000');
  await state(page).selectOption('past_due');
  await expect(page.locator('.billing-banner')).toContainText('billing_past_due');
  await preset(page).click();
  await expect(page.locator('.dash-message.error')).toContainText('402 billing_past_due');
  await page.locator('.billing-banner').getByRole('link', { name: 'Plans & Billing' }).click();
  await expect(page.getByRole('heading', { name: 'Pro plan · past_due' })).toBeVisible();
  await page.getByRole('link', { name: 'API Keys' }).click();
  await expect(page.locator('.key-list')).toContainText('ume_a9f3k1b2_••••••••');
  expect(traffic).toEqual([]);
});

test('UTC reset rounds up at year end and rolls counters without dropping ledger rows', async ({ page }) => {
  await page.clock.install({ time: new Date('2028-12-31T23:58:00Z') });
  await page.clock.pauseAt(new Date('2028-12-31T23:59:59.500Z'));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/#/dashboard');
  await expect(page.locator('.quota-reset')).toContainText('0d 00h 00m 01s');
  await page.clock.runFor(1100);
  await expect(page.locator('.period-pill')).toContainText('2029-01-01 → 2029-02-01');
  await expect(gauge(page)).toHaveAttribute('aria-valuenow', '0');
  await expect(gauge(page, 'Token Allowance')).toHaveAttribute('aria-valuenow', '0');
  await expect(rows(page)).toHaveCount(5);
});

test('workspace grid, sidebar, keyboard skip link, mobile menu and readable phone ledger', async ({ page }) => {
  await page.goto('/#/dashboard');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to workspace content' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#workspace-content')).toBeFocused();
  for (const width of [1440, 1024, 820, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    const measured = await page.evaluate(() => ({
      width: document.documentElement.scrollWidth, rail: document.querySelector('.dashboard-rail')!.getBoundingClientRect().width,
      grid: getComputedStyle(document.querySelector('.metrics-grid')!).gridTemplateColumns.split(' ').length,
      ledgerFits: document.querySelector('.ledger-scroll')!.scrollWidth === document.querySelector('.ledger-scroll')!.clientWidth,
    }));
    expect(measured.width).toBe(width);
    expect(measured.ledgerFits).toBe(true);
    expect(measured.rail).toBe(width >= 1024 ? 240 : 0);
    if (width === 1440) expect(measured.grid).toBe(4);
  }
  await rows(page).first().scrollIntoViewIfNeeded();
  for (const cell of await rows(page).first().getByRole('cell').all()) await expect(cell).toBeInViewport({ ratio: 1 });
  expect(await page.locator('.ledger-scroll').evaluate((el) => el.scrollWidth === el.clientWidth)).toBe(true);
  await page.getByRole('button', { name: 'Open workspace navigation' }).click();
  await page.getByRole('dialog').getByRole('link', { name: 'API Simulator' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: 'Send Metered Request' }).click();
  await expect(page.getByRole('status')).toContainText('4100');
});

test('live contracts use the configured rate and fee, distinguish quota/rate/billing errors, and hand off Checkout', async ({ page }) => {
  const key = `ume_abcd1234_${'A'.repeat(43)}`, tenant = randomUUID();
  let status = 'unpaid', plan = 'pro', code = 'billing_unpaid', checkouts = 0, callsUsed = 799;
  const period = { period_start: '2026-12-01', period_end: '2027-01-01' };
  await page.clock.setFixedTime(new Date('2026-12-10T00:00:00Z'));
  await page.route('**/api/**', async (route) => {
    const req = route.request(), url = new URL(req.url());
    if (url.pathname !== '/api/plans') expect(req.headers()['x-api-key'] === key).toBe(true);
    switch (url.pathname) {
      case '/api/tenants/me': return route.fulfill({ json: { tenant_id: tenant, name: 'Contract tenant' } });
      case '/api/usage':
        expect(url.searchParams.get('overview')).toBe('true');
        return route.fulfill({ json: { ...period, api_calls_used: callsUsed, api_calls_limit: 1000, tokens_used: 99_900, tokens_limit: 100_000,
          input_tokens: 33_300, output_tokens: 66_600, rate_limit_per_minute: 41,
          last_seven_days: Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-${String(i + 4).padStart(2, '0')}`, calls: 0, input_tokens: 0, output_tokens: 0, cost_micro_usd: 0 })) } });
      case '/api/subscriptions/current': return route.fulfill({ json: { plan, status } });
      case '/api/plans': return route.fulfill({ json: [{ code: 'free', base_price_micro_usd: 0 }, { code: 'pro', base_price_micro_usd: 39_000_000 }] });
      case '/api/billing/summary': return route.fulfill({ json: { ...period, base_fee_micro_usd: 39_000_000, usage_cost_micro_usd: 4100 } });
      case '/api/billing/portal':
        expect(req.method()).toBe('POST'); expect(req.postData()).toBeNull();
        return route.fulfill({ status: 201, json: { portal_url: 'https://billing.stripe.test/tenant-portal' } });
      case '/api/api-keys': return route.fulfill({ json: [{ id: randomUUID(), prefix: 'abcd1234', status: 'active', label: '' }] });
      case '/api/usage/history': expect(url.searchParams.get('limit')).toBe('5'); return route.fulfill({ json: { items: [], next_cursor: null } });
      case '/api/v1/usage/simulate': return route.fulfill({ status: code === 'billing_unpaid' ? 402 : 429, headers: { 'Retry-After': '42' }, json: { error: { code } } });
      case '/api/subscriptions':
        expect(req.method()).toBe('POST'); expect(req.postDataJSON()).toEqual({ plan: 'pro' }); checkouts++;
        return route.fulfill({ status: 201, json: { checkout_url: 'https://checkout.stripe.test/overview' } });
      default: throw new Error(`Unexpected report: ${url.pathname}`);
    }
  });
  await page.route('https://checkout.stripe.test/**', (route) => route.fulfill({ body: 'Intercepted hosted Checkout' }));
  await connect(page, key);
  await expect(page.locator('.billing-banner')).toContainText('billing_unpaid');
  await page.getByRole('button', { name: 'Resolve Payment in Stripe' }).click();
  await expect(page.getByRole('dialog').getByRole('link', { name: 'Continue to Stripe' })).toHaveAttribute('href', 'https://billing.stripe.test/tenant-portal');
  await page.keyboard.press('Escape'); await expect(page.locator('.billing-banner')).toContainText('billing_unpaid');
  await expect(page.locator('.metrics-grid')).toContainText('$39.00/mo');
  await expect(page.locator('.metrics-grid')).toContainText('$39.004100');
  await expect(page.locator('.quick-strip')).toContainText('41 req/min');
  await expect(page.locator('.quota-gauge').first()).toHaveAttribute('data-tone', 'healthy');
  await expect(page.getByRole('button', { name: 'Upgrade to Pro' })).toHaveCount(0);
  await preset(page).click();
  await expect(page.locator('.dash-message.error')).toContainText('402 billing_unpaid');
  status = 'active'; plan = 'free'; code = 'quota_tokens_exceeded'; callsUsed = 800;
  await page.getByRole('button', { name: 'Refresh reports' }).click();
  await expect(page.locator('.billing-banner')).toHaveCount(0);
  await expect(page.locator('.quota-gauge').first()).toHaveAttribute('data-tone', 'warning');
  await preset(page).click();
  await expect(page.getByRole('alert')).toContainText('429 quota_tokens_exceeded');
  await expect(gauge(page, 'Token Allowance')).toHaveAttribute('aria-valuenow', '99900');
  code = 'rate_limited'; await preset(page).click();
  await expect(page.getByRole('alert')).toContainText('Try again in 42 seconds');
  await page.getByRole('button', { name: 'Upgrade to Pro' }).click();
  await expect(page).toHaveURL('https://checkout.stripe.test/overview'); expect(checkouts).toBe(1);
});

if (process.env.UME_TEST_LIVE === '1' && process.env.UME_API_TARGET) {
  test('onboarded FastAPI tenant rejects another workspace and falls back to its active secondary key', async ({ page, request }) => {
    await page.goto('/');
    await page.getByLabel('API mode').selectOption('live');
    await page.getByLabel('Organization / Tenant Name').fill('Overview team');
    await page.getByLabel('Work Email').fill(`identity-${randomUUID()}@example.com`);
    await page.getByRole('button', { name: 'Create Account & Generate Key' }).click();
    const root = await page.locator('.key-value').innerText();
    await page.getByRole('checkbox').check();
    await page.getByRole('button', { name: 'Continue to Workspace' }).click();
    await page.getByRole('link', { name: 'Go to Quota Dashboard' }).click();
    await expect(page.locator('.tenant-chip')).toContainText('Overview team');
    await expect(state(page)).toHaveCount(0);
    const other = await request.post('/api/tenants', { data: { name: 'Other team', email: `other-${randomUUID()}@example.com` } });
    expect(other.status()).toBe(201);
    await page.getByLabel('Saved API key').fill((await other.json()).api_key);
    await page.getByRole('button', { name: 'Read current quota' }).click();
    await expect(page.getByRole('alert')).toContainText('403 wrong_workspace');
    await expect(gauge(page)).toHaveCount(0);

    const headers = { 'X-API-Key': root };
    const [publicRoot] = await (await request.get('/api/api-keys', { headers })).json();
    const issued = await request.post('/api/api-keys', { headers, data: { label: 'Dashboard reader' } });
    expect(issued.status()).toBe(201);
    const secondary = await issued.json();
    const reader = { 'X-API-Key': secondary.api_key };
    expect((await request.delete(`/api/api-keys/${publicRoot.id}`, { headers: reader })).status()).toBe(204);
    await page.getByLabel('Saved API key').fill(secondary.api_key);
    await page.getByRole('button', { name: 'Read current quota' }).click();
    await expect(page.locator('.quick-strip')).toContainText('Connected API key');
    await expect(page.locator('.quick-strip')).toContainText(`ume_${secondary.prefix}_••••••••`);
    expect((await page.locator('.quick-strip').innerText()).includes(publicRoot.prefix)).toBe(false);
    expect((await request.delete(`/api/api-keys/${secondary.id}`, { headers: reader })).status()).toBe(204);
    await page.getByRole('button', { name: 'Refresh reports' }).click();
    await expect(page.getByRole('alert')).toContainText('401 invalid_api_key');
    await expect(page.getByLabel('Saved API key')).toBeEmpty();
    await expect(gauge(page)).toHaveCount(0);
  });

  test('disposable FastAPI: lost response replays once, report failure retries reads only, and disconnect erases the key', async ({ page, request }) => {
    const signup = await request.post('/api/tenants', { data: { name: 'Live overview', email: `overview-${randomUUID()}@example.com` } });
    expect(signup.status()).toBe(201);
    const { api_key: key } = await signup.json();
    await connect(page, key);
    await expect(gauge(page)).toHaveAttribute('aria-valuenow', '0');
    const attempts: string[] = [];
    await page.route('**/api/v1/usage/simulate', async (route) => {
      const req = route.request(); attempts.push(req.headers()['idempotency-key']);
      expect(req.postDataJSON()).toEqual({ input_tokens: 120, output_tokens: 380 });
      if (attempts.length !== 1) return route.continue();
      expect((await route.fetch()).status()).toBe(200);
      await route.abort('failed'); // The write committed, but this response never reached the dashboard.
    });
    await preset(page).click(); await expect(page.getByRole('alert')).toBeVisible();
    await preset(page).click();
    await expect(gauge(page)).toHaveAttribute('aria-valuenow', '1');
    expect(attempts[0]).toBeTruthy(); expect(attempts[1]).toBe(attempts[0]);
    await expect(page.locator('.metrics-grid')).toContainText('$0.004100');
    await expect(page.locator('.metrics-grid')).toContainText('120 in · 380 out');
    await expect(rows(page)).toHaveCount(1);
    await page.route('**/api/billing/summary', (route) => route.fulfill({ status: 503, json: { error: { code: 'unavailable' } } }), { times: 1 });
    await preset(page).click();
    await expect(page.getByRole('alert')).toContainText('Refresh reports');
    await expect(preset(page)).toBeDisabled();
    await page.getByRole('button', { name: 'Refresh reports' }).click();
    await expect(gauge(page)).toHaveAttribute('aria-valuenow', '2');
    await expect(rows(page)).toHaveCount(2); expect(attempts.length).toBe(3); expect(attempts[2]).not.toBe(attempts[1]);
    await page.getByRole('link', { name: 'Manage Keys' }).click();
    await expect(page.locator('.key-list')).toContainText(key.slice(0, 13) + '••••••••');
    expect(await page.evaluate((secret) => [document.body.innerHTML, JSON.stringify(sessionStorage), JSON.stringify(localStorage), location.href].every((s) => !s.includes(secret)), key)).toBe(true);
    await page.getByRole('button', { name: 'Disconnect key' }).click();
    await expect(page.getByLabel('Saved API key')).toBeEmpty(); await expect(page.locator('.key-list')).toHaveCount(0);
  });
}
