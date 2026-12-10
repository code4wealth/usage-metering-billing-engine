import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

const send = (page: Page) => page.getByRole('button', { name: 'Send Metered Request' });
const response = (page: Page) => page.locator('.inspect-code');
const nav = (page: Page, name: string) => page.getByRole('navigation', { name: 'Workspace navigation' }).getByRole('link', { name, exact: true }).click();
async function downloaded(page: Page, name: string) {
  const pending = page.waitForEvent('download'); await page.getByRole('button', { name, exact: true }).click();
  const file = await pending; return readFile((await file.path())!, 'utf8');
}

test('mock composer, pipeline, keyset ledger and half-up audit share one commit', async ({ page }) => {
  await page.goto('/#/playground');
  const inputs = page.getByRole('spinbutton', { name: 'Input tokens', exact: true }), outputs = page.getByRole('spinbutton', { name: 'Output tokens', exact: true });
  await inputs.fill('0'); await outputs.fill('0'); await expect(send(page)).toBeDisabled();
  await inputs.fill('1'); await expect(page.getByRole('slider', { name: 'Input tokens slider' })).toHaveValue('1');
  await expect(page.locator('.projection')).toContainText('3 µ$');
  await page.getByLabel('Idempotency-Key', { exact: true }).fill('short'); await expect(send(page)).toBeDisabled();
  await page.getByLabel('Idempotency-Key', { exact: true }).fill('audit-one-token'); await send(page).click();
  await expect(response(page)).toContainText('"cost_micro_usd": 3'); const first = JSON.parse(await response(page).innerText());
  await page.getByRole('button', { name: '200 Idempotent Replay' }).click(); await send(page).click();
  await expect(page.locator('.header-result')).toHaveText('Idempotency-Replayed: true'); expect(JSON.parse(await response(page).innerText())).toEqual(first);
  await expect(page.locator('.pipeline li[data-state=replay]')).toContainText('Idempotency lock');
  await page.getByRole('button', { name: '422 Payload Mismatch' }).click(); await send(page).click(); await expect(response(page)).toContainText('idempotency_key_reuse');
  await page.getByRole('button', { name: 'Write diff', exact: true }).click(); await expect(response(page)).toContainText('No metering writes');
  await page.getByRole('button', { name: 'Python', exact: true }).click(); await expect(response(page)).toContainText('os.environ["UME_API_KEY"]');
  await page.getByRole('button', { name: 'cURL', exact: true }).click(); await expect(response(page)).toContainText('audit-one-token');
  await page.getByRole('button', { name: '429 Quota Exhausted' }).click(); await send(page).click();
  await expect(page.locator('.header-result')).toHaveText(/Retry-After: [1-9]\d*/); await expect(page.locator('.pipeline li[data-state=halt]')).toContainText('Atomic quota update');
  await page.getByRole('button', { name: 'Headers', exact: true }).click(); await expect(response(page)).toContainText('retry-after:');
  await page.getByRole('button', { name: '402 Billing Blocked' }).click(); await send(page).click(); await expect(response(page)).toContainText('billing_past_due');
  await expect(page.locator('.pipeline li[data-state=halt]')).toContainText('Billing gate');
  await page.getByRole('button', { name: '200 Normal Call' }).click(); await nav(page, 'Usage Ledger');
  await expect(page.locator('.table-foot')).toContainText('20 loaded / 641 matching'); await page.getByLabel('Page size').selectOption('50');
  await page.getByRole('button', { name: 'Load older requests' }).click(); await expect(page.locator('.audit-table tbody tr')).toHaveCount(100);
  const full = JSON.parse(await downloaded(page, 'Export JSON')); expect(full.length).toBe(641); expect(new Set(full.map((r: { id: string }) => r.id)).size).toBe(641);
  await page.keyboard.press('Control+k'); await expect(page.getByRole('searchbox')).toBeFocused(); await page.getByRole('searchbox').fill('audit-one');
  await expect(page.locator('.table-foot')).toContainText('1 loaded / 1 matching'); expect(await downloaded(page, 'Export CSV')).toContain(first.request_id);
  await page.getByRole('button', { name: `Inspect request ${first.request_id}` }).click(); const drawer = page.getByRole('dialog');
  await expect(drawer).toContainText('floor((2500000 + 500000) / 1000000)'); await expect(drawer).toContainText('$0.000003'); expect((await drawer.boundingBox())?.width).toBe(460);
  await page.keyboard.press('Escape'); await page.getByRole('combobox', { name: 'Status', exact: true }).selectOption('failed'); await expect(page.locator('.empty-line')).toContainText('No records');
  await nav(page, 'Overview'); await expect(page.getByRole('progressbar', { name: 'API Calls Quota' })).toHaveAttribute('aria-valuenow', '641');
});

test('five concurrent distinct requests admit only two remaining calls; a shared key writes once', async ({ page }) => {
  await page.goto('/#/playground'); await page.getByLabel('Preview State').selectOption('near');
  const burst = page.getByRole('button', { name: 'Fire 5x Concurrent Burst' }); await burst.click();
  await expect(page.locator('.run-list li')).toHaveCount(5); await expect(page.locator('.run-list button').filter({ hasText: 'quota_calls_exceeded' })).toHaveCount(3);
  await expect(page.locator('.run-list button').filter({ hasText: 'Committed' })).toHaveCount(2);
  await page.getByLabel('Preview State').selectOption('healthy'); await page.getByLabel('Concurrent keys').selectOption('same'); await burst.click();
  await expect(page.locator('.run-list button').filter({ hasText: 'Replay' })).toHaveCount(4); await page.locator('.run-list button').filter({ hasText: 'Committed' }).click();
  await expect(page.locator('.response-line')).toContainText('1 ledger write'); await nav(page, 'Overview');
  await expect(page.getByRole('progressbar', { name: 'Token Allowance' })).toHaveAttribute('aria-valuenow', '64700');
});

test('ledger ranges and heatmap select exact UTC dates across a month boundary', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2028-03-10T12:00:00Z')); await page.goto('/#/ledger');
  await expect(page.locator('.heat-strip button')).toHaveCount(31); await expect(page.locator('.heat-strip button:disabled')).toHaveCount(21);
  const range = page.getByRole('combobox', { name: 'UTC range' });
  for (const [mode, cutoff] of [['24h', '2028-03-09T12:00'], ['7d', '2028-03-03T12:00']]) {
    await range.selectOption(mode); const rows = JSON.parse(await downloaded(page, 'Export JSON')) as { requested_at: string }[];
    expect(rows.length).toBeGreaterThan(0); expect(rows.length).toBeLessThan(640); expect(rows.every((row) => row.requested_at >= cutoff)).toBe(true);
  }
  await page.getByRole('button', { name: /^2028-03-02 UTC:/ }).click(); await expect(range).toHaveValue('custom');
  await expect(page.getByLabel('From (UTC)')).toHaveValue('2028-03-02'); await expect(page.getByLabel('Through (UTC)')).toHaveValue('2028-03-02');
  await page.getByLabel('From (UTC)').fill('2028-02-29'); await page.getByLabel('Through (UTC)').fill('2028-02-29');
  await expect(page.locator('.table-foot')).toContainText('1 loaded / 1 matching'); await expect(page.locator('.audit-table tbody')).toContainText('2028-02-29');
});

async function credentialLifecycle(page: Page, taken: string) {
  await nav(page, 'API Keys'); await page.getByRole('button', { name: 'Create API key' }).click(); await page.getByLabel('Key label').fill('CI reader');
  await page.getByRole('button', { name: 'Generate API key' }).click(); const secret = await page.locator('.secret-reveal').innerText();
  await expect(page.getByRole('button', { name: 'Done' })).toBeDisabled(); await expect(page.getByRole('button', { name: 'Close dialog' })).toBeDisabled();
  await page.keyboard.press('Escape'); await expect(page.getByRole('dialog')).toHaveAccessibleName('Save your API key');
  await page.getByRole('checkbox').check(); await page.getByRole('button', { name: 'Done' }).click();
  expect(await page.evaluate((key) => [document.body.innerHTML, JSON.stringify(sessionStorage), JSON.stringify(localStorage)].every((s) => !s.includes(key)), secret)).toBe(true);
  await page.getByLabel('Billing email').fill(taken); await page.getByRole('button', { name: 'Save profile' }).click(); await expect(page.locator('.profile-form')).toContainText('409 email_taken');
  await page.getByLabel('Billing email').fill(`alerts-${randomUUID()}@example.com`); await page.getByLabel('Organization name').fill('Metering QA');
  await page.getByRole('button', { name: 'Save profile' }).click(); await expect(page.locator('.tenant-chip')).toContainText('Metering QA');
  await expect(page.getByRole('status')).toHaveText('Profile saved.');
  await nav(page, 'API Simulator'); await page.getByLabel('X-API-Key').selectOption('Pasted test key'); await page.getByLabel('Test credential').fill(secret);
  await send(page).click(); await expect(response(page)).toContainText('"cost_micro_usd": 4100'); await expect(page.getByLabel('Test credential')).toBeEmpty();
  await nav(page, 'API Keys'); await page.getByRole('button', { name: 'Revoke CI reader' }).click(); await page.getByRole('button', { name: 'Keep key' }).click();
  await page.getByRole('button', { name: 'Revoke CI reader' }).click(); await page.getByRole('button', { name: 'Permanently revoke', exact: true }).click();
  await expect(page.locator('.key-list tr').filter({ hasText: 'CI reader' })).toContainText('revoked'); await nav(page, 'API Simulator');
  await page.getByLabel('X-API-Key').selectOption('Pasted test key'); await page.getByLabel('Test credential').fill(secret); await send(page).click();
  await expect(response(page)).toContainText('invalid_api_key'); await expect(page.locator('.pipeline li[data-state=halt]')).toContainText('Authentication');
}
test('mock keys reveal once, profile conflicts stay inline and revoked secrets stop at auth', async ({ page }) => {
  await page.goto('/#/dashboard'); await credentialLifecycle(page, 'taken@example.com');
});

test('local Stripe events update entitlement, payment gate and receipts without a provider request', async ({ page }) => {
  const traffic: string[] = []; page.on('request', (req) => { if (/\/api\/|stripe\.com/.test(req.url())) traffic.push(req.url()); });
  await page.goto('/#/billing'); await page.getByRole('button', { name: 'Upgrade with Stripe' }).click(); await expect(page.getByRole('dialog')).toContainText('No Stripe session');
  await page.getByRole('button', { name: 'Close dialog' }).click(); await expect(page.getByRole('heading', { name: 'Free plan · active' })).toBeVisible();
  const apply = async (event: string) => { await page.getByLabel('Local Stripe event').selectOption(event); await page.getByRole('button', { name: 'Apply local event' }).click(); };
  await apply('checkout.session.completed'); await expect(page.locator('.entitlement')).toContainText('50,000 calls'); await apply('invoice.payment_failed');
  await page.getByRole('button', { name: 'Resolve Payment in Stripe' }).click(); await expect(page.getByRole('dialog')).toContainText('invoice.paid'); await page.keyboard.press('Escape');
  await nav(page, 'API Simulator'); await send(page).click(); await expect(response(page)).toContainText('billing_past_due'); await nav(page, 'Plans & Billing');
  await apply('invoice.paid'); await expect(page.locator('.billing-banner')).toHaveCount(0); await page.getByRole('button', { name: 'View receipt' }).first().click();
  const s = JSON.parse(await downloaded(page, 'Download receipt JSON')); expect(s.provider_amount_paid_micro_usd).toBe(49_000_000); expect(s.audit_total_micro_usd).toBeGreaterThan(s.provider_amount_paid_micro_usd);
  expect(s.payments.length).toBe(1); expect(s.ledger_cost_micro_usd).toBe(s.usage_cost_micro_usd); await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Downgrade to Free' }).click(); await page.getByRole('button', { name: 'Confirm local downgrade' }).click();
  await expect(page.locator('.entitlement')).toContainText('Free plan · active'); await expect(page.locator('.invoice-table tbody tr').first()).toContainText('$49.00'); expect(traffic).toEqual([]);
});

test('all four screens fit 320px through desktop; mobile drawers fit the viewport', async ({ page }) => {
  for (const route of ['playground', 'ledger', 'keys', 'billing']) {
    await page.goto(`/#/${route}`); await expect(page.locator('.work-page')).toBeVisible();
    for (const width of [1440, 1024, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 900 }); expect(await page.evaluate(() => document.documentElement.scrollWidth), `${route} at ${width}`).toBe(width);
    }
    if (route === 'ledger') { await page.locator('.inspect-row').first().click(); expect((await page.getByRole('dialog').boundingBox())?.width).toBe(320); await page.keyboard.press('Escape'); }
  }
});

if (process.env.UME_TEST_LIVE === '1' && process.env.UME_API_TARGET) {
  test('disposable FastAPI: key lifecycle, real replay headers, token-limited burst, ledger and draft receipt', async ({ page, request }) => {
    const register = async (email: string) => { const res = await request.post('/api/tenants', { data: { name: 'Audit QA', email } }); expect(res.status()).toBe(201); return res.json(); };
    const other = `used-${randomUUID()}@example.com`, foreign = await register(other), account = await register(`audit-${randomUUID()}@example.com`);
    await page.goto('/#/dashboard'); await page.getByLabel('API mode').selectOption('live'); await page.getByLabel('Saved API key').fill(account.api_key); await page.getByRole('button', { name: 'Read current quota' }).click();
    await credentialLifecycle(page, other); await page.getByLabel('Test credential').fill(foreign.api_key); await send(page).click();
    await expect(page.getByRole('alert')).toContainText('403 wrong_workspace');
    const foreignUsage = await request.get('/api/usage', { headers: { 'X-API-Key': foreign.api_key } }); expect((await foreignUsage.json()).api_calls_used).toBe(0);
    await page.getByLabel('X-API-Key').selectOption('Session key');
    await page.getByRole('button', { name: '200 Idempotent Replay' }).click(); await send(page).click(); await expect(page.locator('.header-result')).toHaveText('Idempotency-Replayed: true');
    await page.getByRole('button', { name: '422 Payload Mismatch' }).click(); await send(page).click(); await expect(response(page)).toContainText('idempotency_key_reuse');
    await page.getByRole('button', { name: '200 Normal Call' }).click(); await page.getByRole('spinbutton', { name: 'Input tokens', exact: true }).fill('40000'); await page.getByRole('spinbutton', { name: 'Output tokens', exact: true }).fill('0');
    await page.getByRole('button', { name: 'Fire 5x Concurrent Burst' }).click(); await expect(page.locator('.run-list button').filter({ hasText: 'quota_tokens_exceeded' })).toHaveCount(3);
    await nav(page, 'Usage Ledger'); await expect(page.locator('.table-foot')).toContainText('3 loaded / 3 matching'); await expect(page.locator('.reconcile-line')).toContainText('80,500 tokens');
    const ledger = JSON.parse(await downloaded(page, 'Export JSON')); expect(ledger.reduce((n: number, r: { cost_micro_usd: number }) => n + r.cost_micro_usd, 0)).toBe(204100);
    await nav(page, 'API Simulator'); await page.getByLabel('Concurrent keys').selectOption('same'); await page.getByRole('button', { name: 'Fire 5x Concurrent Burst' }).click();
    await expect(page.locator('.run-list button').filter({ hasText: 'Replay' })).toHaveCount(4);
    await nav(page, 'Plans & Billing'); await page.getByRole('button', { name: 'View receipt' }).click(); const s = JSON.parse(await downloaded(page, 'Download receipt JSON'));
    expect([s.tenant_id, s.audit_total_micro_usd, s.total_micro_usd, s.ledger_cost_micro_usd, s.receipts.length]).toEqual([account.tenant_id, 208200, 0, 208200, 0]);
    await page.keyboard.press('Escape');
    const hostedUrl = 'https://checkout.stripe.test/workspace-session';
    await page.route('**/api/subscriptions', (route) => route.fulfill({ status: 201, json: { checkout_url: hostedUrl } }));
    await page.getByRole('button', { name: 'Upgrade with Stripe' }).click(); await expect(page.getByRole('dialog')).toContainText(hostedUrl);
    await expect(page.getByRole('link', { name: 'Continue to Stripe' })).toHaveAttribute('href', hostedUrl);
    await page.keyboard.press('Escape'); await expect(page.locator('.entitlement')).toContainText('Free plan · active');
  });
}
