import { createHash, randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

const create = (page: Page) => page.getByRole('button', { name: 'Create Account & Generate Key' });
const next = (page: Page) => page.getByRole('button', { name: 'Continue to Workspace' });
const preview = (page: Page) => page.getByRole('complementary', { name: 'Live developer preview' });
const hash = (text: string) => createHash('sha256').update(text).digest('hex');

async function details(page: Page, email = 'engineering@example.com') {
  await page.getByLabel('Organization / Tenant Name').fill('North & West');
  await page.getByLabel('Work Email').fill(email);
}

async function checkDiscarded(page: Page, key: string) {
  // A boolean assertion avoids printing the credential if the regression ever fails.
  expect(await page.evaluate((secret) => {
    const data = [document.body.innerHTML, JSON.stringify(localStorage), JSON.stringify(sessionStorage),
      document.cookie, location.href, JSON.stringify(history.state), ...Array.from(document.querySelectorAll('input'), (el) => el.value)];
    return data.every((value) => !value?.includes(secret));
  }, key)).toBe(true);
}

test('typed JSON, copy gate, both snippet languages, immediate erasure and authenticated launchpad', async ({ page }) => {
  let lastCopyHash = '';
  await page.exposeFunction('captureCopy', (text: string) => { lastCopyHash = hash(text); });
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: (window as unknown as { captureCopy: (v: string) => Promise<void> }).captureCopy },
  }));
  // The mock flow must not fall through to a real service.
  const traffic: string[] = [];
  page.on('request', (req) => { if (new URL(req.url()).pathname.startsWith('/api/')) traffic.push(req.method()); });
  await page.goto('/');
  await details(page);
  await expect(preview(page)).toContainText('North & West');
  await expect(preview(page)).toContainText('engineering@example.com');
  await create(page).click();
  await expect(next(page)).toBeDisabled();
  const key = await page.locator('.key-value').innerText();
  expect(/^ume_[a-z0-9]{8}_[A-Za-z0-9_-]{43}$/.test(key)).toBe(true);
  await expect(preview(page)).toContainText('$UME_API_KEY');
  await page.getByRole('button', { name: 'Copy snippet' }).click();
  await expect(next(page)).toBeDisabled(); // Copying an example is not backing up the secret.
  await page.getByRole('button', { name: 'Hide secret' }).click();
  expect(await page.locator('.key-value').textContent()).toBe(key.slice(0, 13) + '•'.repeat(43));
  await page.getByRole('button', { name: 'Copy', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Copied', exact: true })).toBeVisible();
  expect(lastCopyHash).toBe(hash(key));
  await page.getByRole('button', { name: 'Show secret' }).click();
  await expect(preview(page)).toContainText('Idempotency-Key');
  expect((await preview(page).innerText()).includes(key)).toBe(true);
  await page.getByRole('button', { name: 'Python' }).click();
  await expect(preview(page)).toContainText('requests.post');
  await page.getByRole('button', { name: 'Hide secret' }).click();
  expect((await preview(page).innerText()).includes(key)).toBe(false);
  await page.getByRole('button', { name: 'Show secret' }).click();
  await expect(page.getByRole('button', { name: 'Copy', exact: true })).toBeVisible();
  await expect(next(page)).toBeEnabled();
  await next(page).click();
  await checkDiscarded(page, key);
  await expect(page.getByRole('heading', { name: 'Your tenant workspace is live' })).toBeVisible();
  await expect(preview(page)).toContainText('$0.000000');
  await page.getByRole('button', { name: 'Upgrade via Stripe' }).click();
  await expect(page.getByLabel('Saved API key')).toBeEmpty();
  await page.getByLabel('Saved API key').fill(key);
  await page.getByRole('button', { name: 'Preview Checkout' }).click();
  await expect(page.getByRole('dialog')).toContainText('still on Free');
  await page.getByRole('button', { name: 'Return to Workspace' }).click();
  await page.getByRole('link', { name: 'Open API Playground' }).click();
  await expect(page).toHaveURL(/#\/playground$/);
  await page.getByLabel('Saved API key').fill(key);
  await page.getByRole('button', { name: 'Read current quota' }).click();
  await page.getByRole('button', { name: 'Send metered command' }).click();
  await expect(page.getByRole('status')).toContainText('4,100');
  await page.goBack();
  await expect(preview(page)).toContainText('$0.004100');
  await page.getByRole('link', { name: 'Go to Quota Dashboard' }).click();
  await expect(page).toHaveURL(/#\/dashboard$/);
  await page.getByLabel('Saved API key').fill(key);
  await page.getByRole('button', { name: 'Read current quota' }).click();
  await expect(page.getByRole('progressbar', { name: 'Token Allowance' })).toHaveAttribute('value', '500');
  await expect(page.locator('.token-metrics')).toContainText('$0.004100');
  await checkDiscarded(page, key);
  await page.reload();
  await checkDiscarded(page, key);
  expect(traffic).toEqual([]);
});

test('clipboard refusal requires a manual backup, and unmounting cannot reopen the reveal', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: async () => { throw new Error('denied'); } },
  }));
  await page.goto('/');
  await details(page);
  await create(page).click();
  await page.getByRole('button', { name: 'Copy', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Clipboard unavailable');
  await expect(next(page)).toBeDisabled();
  await page.getByRole('checkbox').check();
  await expect(next(page)).toBeEnabled();
  const key = await page.locator('.key-value').innerText();
  await page.evaluate(() => { location.hash = '/dashboard'; });
  await expect(page.getByRole('heading', { name: 'Usage overview' })).toBeVisible();
  await page.goBack();
  await expect(create(page)).toBeVisible();
  await checkDiscarded(page, key);
});

test('restoring a document from browser history cannot restore a revealed key', async ({ page }) => {
  await page.addInitScript(() => {
    window.addEventListener('pageshow', (event) => { document.documentElement.dataset.restored = String(event.persisted); });
  });
  await page.goto('/');
  await details(page);
  await create(page).click();
  const key = await page.locator('.key-value').innerText();
  await page.goto('/ume.svg');
  await page.goBack({ waitUntil: 'commit' });
  await expect(page.locator('html')).toHaveAttribute('data-restored', 'true');
  await expect(create(page)).toBeVisible();
  await checkDiscarded(page, key);
});

test('field validation, conflict and rate limit remain recoverable without losing the form', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Organization / Tenant Name').fill('a'.repeat(101));
  await page.getByLabel('Work Email').fill('missing-domain');
  await create(page).click();
  await expect(page.locator('input[aria-invalid=true]')).toHaveCount(2);
  await details(page, 'taken@example.com');
  await create(page).click();
  await expect(page.getByLabel('Work Email')).toHaveAccessibleDescription(/already belongs/);
  await page.getByLabel('Work Email').fill('limited@example.com');
  await create(page).click();
  await expect(page.getByRole('alert')).toContainText('60 seconds');
  await expect(page.getByLabel('Organization / Tenant Name')).toHaveValue('North & West');
  await page.getByRole('button', { name: 'Dismiss notification' }).click();
  await page.getByLabel('API mode').selectOption('live');
  let release!: () => void;
  const responseAllowed = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/api/tenants', async (route) => {
    await responseAllowed;
    await route.fulfill({ status: 422, json: {
      error: { code: 'validation_error', message: 'Request body or parameters are invalid', request_id: randomUUID() },
    } });
  });
  await create(page).click();
  await expect(page.getByRole('button', { name: 'Creating workspace…' })).toBeDisabled();
  await expect(page.getByRole('status')).toHaveText('Creating workspace…');
  release();
  await expect(page.locator('input[aria-invalid=true]')).toHaveCount(2);
});

test('live adapter sends the exact signup and Checkout contracts and requires the key again', async ({ page }) => {
  // Valid base64url separators must not add a third line to the narrow key card.
  const key = `ume_abcd1234_${'A'.repeat(9)}-${'B'.repeat(22)}-${'A'.repeat(10)}`;
  const otherKey = `ume_abcd5678_${'B'.repeat(43)}`;
  const tenantId = randomUUID();
  const calls: string[] = [];
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    calls.push(`${req.method()} ${path}`);
    if (path === '/api/tenants') {
      expect(req.postDataJSON()).toEqual({ name: 'North & West', email: 'engineering@example.com' });
      expect(req.headers()['x-api-key']).toBeUndefined();
      return route.fulfill({ status: 201, json: { tenant_id: tenantId, api_key: key, plan: 'free', note: 'Store this key now; it will not be shown again.' } });
    }
    if (path === '/api/tenants/me' && req.headers()['x-api-key'] === otherKey) return route.fulfill({ json: { tenant_id: randomUUID() } });
    expect(req.headers()['x-api-key'] === key).toBe(true);
    if (path === '/api/usage') return route.fulfill({ json: { api_calls_used: 0, api_calls_limit: 1000, tokens_used: 0, tokens_limit: 100000 } });
    if (path === '/api/billing/summary') return route.fulfill({ json: { usage_cost_micro_usd: 0 } });
    if (path === '/api/tenants/me') return route.fulfill({ json: { tenant_id: tenantId } });
    expect(path).toBe('/api/subscriptions');
    expect(req.postDataJSON()).toEqual({ plan: 'pro' });
    return route.fulfill({ status: 201, json: { checkout_url: 'https://checkout.stripe.test/session' } });
  });
  await page.route('https://checkout.stripe.test/**', (route) => route.fulfill({ body: 'Simulated hosted Checkout' }));
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto('/');
  await page.getByLabel('API mode').selectOption('live');
  await details(page);
  await page.evaluate(() => document.fonts.ready);
  const frameHeight = () => page.locator('.split-frame').evaluate(el => el.clientHeight);
  const openingHeight = await frameHeight();
  await create(page).click();
  await page.getByRole('checkbox').check();
  expect(await frameHeight()).toBe(openingHeight);
  await next(page).click();
  await page.getByRole('button', { name: 'Upgrade via Stripe' }).click();
  await expect(page.getByLabel('Saved API key')).toBeEmpty();
  await page.getByLabel('Saved API key').fill(otherKey);
  await page.getByRole('button', { name: 'Open Stripe Checkout' }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('workspace you just created');
  expect(calls).not.toContain('POST /api/subscriptions');
  await page.getByLabel('Saved API key').fill(key);
  await page.getByRole('button', { name: 'Open Stripe Checkout' }).click();
  await expect(page).toHaveURL('https://checkout.stripe.test/session');
  expect(calls.sort()).toEqual(['GET /api/billing/summary', 'GET /api/tenants/me', 'GET /api/tenants/me', 'GET /api/usage', 'POST /api/subscriptions', 'POST /api/tenants']);
});

for (const width of [320, 390, 768, 1024, 1440]) {
  test(`all three steps keep the frame stable at ${width}px`, async ({ page }) => {
    const height = width === 1024 ? 768 : width <= 390 ? 844 : 900;
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await page.evaluate(() => document.fonts.ready);
    const geometry = async () => page.evaluate(() => {
      const bounds = (s: string) => document.querySelector(s)!.getBoundingClientRect();
      const content = bounds('.step-stage > div');
      const footer = bounds('.workspace-footer');
      return {
        width: document.documentElement.scrollWidth, height: bounds('.split-frame').height,
        right: bounds('.developer-pane').width, left: bounds('.workspace-pane').width,
        overlap: content.bottom > footer.top + 1,
      };
    });
    await expect(create(page)).toBeVisible();
    const first = await geometry();
    expect(first.width).toBe(width);
    expect(first.overlap).toBe(false);
    if (width >= 768) {
      expect(Math.abs(first.right - first.left)).toBeLessThan(1);
      expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(height);
    }
    await details(page);
    await create(page).click();
    await page.getByRole('checkbox').check();
    expect(await geometry()).toEqual(first);
    await next(page).click();
    await expect(page.getByRole('link', { name: 'Open API Playground' })).toBeVisible();
    expect(await geometry()).toEqual(first);
  });
}

// Explicit opt-in only: this test creates tenants and writes usage in a disposable live database.
if (process.env.UME_TEST_LIVE === '1' && process.env.UME_API_TARGET) {
  test('disposable FastAPI: real signup, metering, quota, duplicate and validation', async ({ page }) => {
    const email = `ui-${randomUUID()}@example.com`;
    await page.goto('/');
    await page.getByLabel('API mode').selectOption('live');
    await details(page, email);
    await create(page).click();
    await page.getByRole('checkbox').check();
    const key = await page.locator('.key-value').innerText();
    await next(page).click();
    await checkDiscarded(page, key);
    await page.getByRole('link', { name: 'Open API Playground' }).click();
    await page.getByLabel('Saved API key').fill(key);
    await page.getByRole('button', { name: 'Read current quota' }).click();
  await page.getByRole('button', { name: 'Send metered command' }).click();
    await expect(page.getByRole('status')).toContainText('4,100');
    await page.goBack();
    await expect(preview(page)).toContainText('$0.004100');
    await page.reload();
    await page.getByLabel('API mode').selectOption('live');
    await details(page, email);
    await create(page).click();
    await expect(page.getByLabel('Work Email')).toHaveAccessibleDescription(/already belongs/);
    await page.getByLabel('Work Email').fill('local..part@example.com');
    await create(page).click();
    await expect(page.locator('input[aria-invalid=true]')).toHaveCount(2);
  });
}
