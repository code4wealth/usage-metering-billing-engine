import { expect, test } from '@playwright/test';
import { parseTokenCommand } from '../src/api/command';

test('token shortcuts enforce the API count boundaries', () => {
  expect(parseTokenCommand('120 input, 380 output')).toEqual({ input_tokens: 120, output_tokens: 380 });
  expect(parseTokenCommand('1200 in / 3800 out')).toEqual({ input_tokens: 1200, output_tokens: 3800 });
  for (const value of ['0 input, 0 output', '-1 input, 2 output', '1.5 input, 2 output', '1000001 input, 2 output', 'write me a poem']) expect(parseTokenCommand(value)).toBeNull();
});

test('single, replay and burst share counters and append only distinct writes', async ({ page }) => {
  await page.goto('/#/playground');
  await expect(page.getByRole('heading', { name: 'What would you like to meter?' })).toBeVisible();
  await page.getByRole('button', { name: 'Send metered command', exact: true }).click();
  await expect(page.locator('.command-status')).toHaveText('200 OK');
  await expect(page.locator('.command-quota')).toContainText('641 / 1,000');
  await page.getByRole('button', { name: 'Replay Last Key', exact: true }).click();
  await expect(page.locator('.command-status')).toHaveText('200 REPLAYED');
  await expect(page.locator('.command-quota')).toContainText('641 / 1,000');
  await page.getByLabel('Execution mode').selectOption('burst');
  await page.getByLabel('Token command').fill('1200 input, 3800 output');
  await page.getByRole('button', { name: 'Send metered command', exact: true }).click();
  await expect(page.locator('.command-receipt')).toHaveCount(5);
  await expect(page.locator('.command-quota')).toContainText('646 / 1,000');
  await expect(page.locator('.command-receipt').first()).toContainText('41,000');
  await page.getByRole('link', { name: 'Inspect in Usage Ledger', exact: false }).click();
  await expect(page.locator('.audit-kpi').first()).toContainText('646');
  await expect(page.locator('.audit-table tbody tr')).toHaveCount(5);
});

test('safe mock quota preview shows Retry-After and preserves reports', async ({ page }) => {
  await page.goto('/#/playground');
  await page.getByRole('button', { name: /Test quota & explore Pro/ }).click();
  await page.getByRole('button', { name: 'Send metered command', exact: true }).click();
  await expect(page.locator('.command-receipt')).toContainText('429 quota_calls_exceeded');
  await expect(page.locator('.command-receipt')).toContainText('Retry-After:');
  await expect(page.locator('.command-quota')).toContainText('1,000 / 1,000');
  await page.getByLabel('Preview State').selectOption('past_due');
  await page.getByRole('button', { name: 'Send metered command', exact: true }).click();
  await expect(page.locator('.command-receipt')).toContainText('402 billing_past_due');
});

test('mock checkout does not claim a payment; launcher fits small screens', async ({ page }) => {
  await page.goto('/#/playground');
  await page.getByLabel('Execution mode').selectOption('checkout');
  await page.getByRole('button', { name: 'Open Stripe Checkout', exact: true }).click();
  await expect(page.locator('.command-notice')).toContainText('No Stripe session or payment was created');
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
});

test('mock exact pricing, replay payload matching and five-call quota contention', async () => {
  const { newMockAccount, meterMock } = await import('../src/api/mock');
  const account = newMockAccount('Unit workspace', crypto.randomUUID(), 'abcd1234');
  const body = { input_tokens: 1200, output_tokens: 3800 };
  const first = meterMock(account, 'same-key', body);
  expect(first.cost_micro_usd).toBe(41_000);
  expect(meterMock(account, 'same-key', body)).toEqual(first);
  expect(account.rows).toHaveLength(1);
  expect(() => meterMock(account, 'same-key', { input_tokens: 1, output_tokens: 1 })).toThrow();
  account.usage.api_calls_used = 998;
  const results = await Promise.allSettled(Array.from({ length: 5 }, (_, i) => Promise.resolve().then(() => meterMock(account, `burst-${i}`, { input_tokens: 1, output_tokens: 1 }))));
  expect(results.filter((row) => row.status === 'fulfilled')).toHaveLength(2);
  expect(account.usage.api_calls_used).toBe(1000);
  expect(account.rows).toHaveLength(3);
  expect(account.replays.size).toBe(3);
});
