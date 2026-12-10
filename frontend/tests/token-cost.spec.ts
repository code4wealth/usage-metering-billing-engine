import { expect, test } from '@playwright/test';
import { exactMicroUsd, monthTokenSeries } from '../src/api/tokenAnalytics';
import { mockReport, previewAccount } from '../src/api/dashboardMock';

test('analytics preserves exact USD and month-boundary cumulative balances', () => {
  expect(exactMicroUsd(4100)).toBe('$0.004100');
  expect(exactMicroUsd(49_000_001)).toBe('$49.000001');
  const usage = mockReport(previewAccount('healthy')).usage;
  const result = monthTokenSeries({ ...usage, period_start: '2027-01-01', period_end: '2027-02-01', tokens_used: 1000,
    last_seven_days: [
      { day: '2026-12-31', calls: 1, input_tokens: 999, output_tokens: 999, cost_micro_usd: 1 },
      { day: '2027-01-02', calls: 1, input_tokens: 100, output_tokens: 200, cost_micro_usd: 1 },
      { day: '2027-01-01', calls: 1, input_tokens: 50, output_tokens: 150, cost_micro_usd: 1 },
    ] });
  expect(result.opening).toBe(500);
  expect(result.points.map((point) => point.cumulative)).toEqual([700, 1000]);
  expect(result.points.map((point) => point.day)).toEqual(['2027-01-01', '2027-01-02']);
  expect(result.consistent).toBe(true);
});

test('empty and inconsistent analytics samples are explicit', () => {
  const usage = mockReport(previewAccount('healthy')).usage;
  expect(monthTokenSeries({ ...usage, last_seven_days: [] })).toMatchObject({ opening: usage.tokens_used, points: [], consistent: true });
  expect(monthTokenSeries({ ...usage, tokens_used: 0 }).consistent).toBe(false);
});

test('overview shows honest allocations, range scope, alerts, settings and sortable data', async ({ page }) => {
  await page.goto('/#/dashboard');
  await expect(page.getByRole('heading', { name: 'Welcome back, Acme Labs' })).toBeVisible();
  await expect(page.locator('.token-cost-table')).toContainText('Not allocated');
  await expect(page.locator('.token-chart-note')).toContainText('Older daily history is not supplied');
  await page.getByRole('button', { name: '90d', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('90d analytics are not available');
  await expect(page.getByRole('button', { name: 'UTC Month', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'PERIOD COST', exact: true }).click();
  await expect(page.locator('.token-cost-table th').nth(3)).toHaveAttribute('aria-sort', 'descending');
  await page.getByLabel('Preview State').selectOption('warning');
  await page.getByRole('button', { name: /Workspace alerts/ }).click();
  await expect(page.getByRole('dialog')).toContainText('80%');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Tenant workspace settings' }).click();
  await expect(page.getByRole('dialog')).toContainText('Acme Labs');
  await expect(page.getByRole('dialog')).toContainText('120 requests / minute');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Tenant workspace settings' })).toBeFocused();
});

test('command updates overview counters/chart and mobile frame stays contained', async ({ page }) => {
  await page.goto('/#/dashboard');
  await page.getByRole('link', { name: 'Simulate Call', exact: true }).click();
  await page.getByRole('button', { name: 'Send metered command', exact: true }).click();
  await expect(page.locator('.command-status')).toHaveText('200 OK');
  await page.getByRole('navigation', { name: 'Command workflow' }).getByRole('link', { name: 'Overview & Quota', exact: true }).click();
  await expect(page.locator('.token-metric').first()).toContainText('641');
  await expect(page.locator('.token-chart-tooltip')).toContainText('64,700');
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
});
