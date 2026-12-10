import { expect, test } from '@playwright/test';
import {
  compactTokens, filterFrostedRequests, relativeUtcAge,
  safeKeyPrefixLabel, shortRequestCode, utcBillingSubtitle,
} from '../src/api/frostedAnalytics';
import { mockReport, previewAccount } from '../src/api/dashboardMock';

test('frosted compact token and billing period helpers stay exact and truthful', () => {
  expect(compactTokens(64_200)).toBe('64.2K');
  expect(compactTokens(100_000)).toBe('100K');
  expect(compactTokens(99_950)).toBe('99.9K');
  expect(compactTokens(5_000_000)).toBe('5M');
  expect(compactTokens(500)).toBe('500');
  expect(utcBillingSubtitle('2026-12-01', 'free')).toBe('UTC Billing Period — December 2026 (Free Tier)');
  expect(utcBillingSubtitle('2027-01-01', 'pro')).toBe('UTC Billing Period — January 2027 (Pro Tier)');
  expect(shortRequestCode('9402abcd-1234-4000-8000-000000000000')).toBe('#REQ-9402');
  expect(safeKeyPrefixLabel('a9f3k1b2')).toBe('ume_a9f3');
  expect(safeKeyPrefixLabel('ume_secret_leak')).toBeNull();
  const base = Date.parse('2026-12-10T12:00:00Z');
  expect(relativeUtcAge('2026-12-10T11:59:30Z', base)).toBe('Just now');
  expect(relativeUtcAge('2026-12-10T11:58:00Z', base)).toBe('2 mins ago');
  expect(relativeUtcAge('2026-12-10T09:00:00Z', base)).toBe('3 hrs ago');
});

test('frosted request filtering preserves missing history key prefixes and session-only events', () => {
  const report = mockReport(previewAccount('healthy'));
  const first = report.history.items[0];
  const sessionPrefixes = new Map([[first.request_id, 'a9f3k1b2']]);
  const sessionEvents = [
    {
      id: 'ev-replay',
      requestId: first.request_id,
      endpoint: 'POST /v1/usage/simulate',
      detail: '120 in · 380 out · 4,100 µ$ (replayed)',
      requestedAt: '2026-12-10T12:00:00Z',
      keyPrefix: 'a9f3k1b2',
      statusKind: 'replayed' as const,
      label: 'Replayed',
    },
    {
      id: 'ev-429',
      requestId: 'blocked-0001',
      endpoint: 'POST /v1/usage/simulate',
      detail: 'quota_calls_exceeded · Retry-After 120s',
      requestedAt: '2026-12-10T12:01:00Z',
      keyPrefix: 'a9f3k1b2',
      statusKind: '429' as const,
      label: '429 Quota',
    },
  ];

  const allRows = filterFrostedRequests(report.history.items, {
    filter: 'all', query: '', sessionPrefixes, sessionEvents,
  });
  expect(allRows[0].keyPrefix).toBe('ume_a9f3');
  expect(allRows[1].keyPrefix).toBeNull();
  expect(allRows[0].sessionOnly).toBe(false);

  const replayRows = filterFrostedRequests(report.history.items, {
    filter: 'replayed', query: '', sessionPrefixes, sessionEvents,
  });
  expect(replayRows).toHaveLength(1);
  expect(replayRows[0]).toMatchObject({ status: 'Replayed', sessionOnly: true });

  const blockedRows = filterFrostedRequests(report.history.items, {
    filter: 'blocked', query: 'quota_calls', sessionPrefixes, sessionEvents,
  });
  expect(blockedRows).toHaveLength(1);
  expect(blockedRows[0]).toMatchObject({ status: '429 Quota', sessionOnly: true });
});

test('frosted workspace simulates calls, enforces honest filters, issues keys and navigates screens', async ({ page }) => {
  await page.goto('/#/dashboard');
  await page.getByRole('button', { name: 'Frosted Workspace', exact: true }).click();
  await expect(page.locator('.frosted-workspace')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Frosted workspace navigation' }).getByRole('link')).toHaveCount(7);
  await expect(page.locator('.frosted-table tbody tr')).toHaveCount(5);

  await page.getByRole('button', { name: 'Simulate Call', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('200 OK');
  await expect(page.locator('.frosted-workspace')).toContainText('641');
  await page.getByRole('button', { name: 'Replay Last Key', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('200 REPLAYED');
  await expect(page.locator('.frosted-workspace')).toContainText('641');

  await page.getByLabel('Filter live requests').selectOption('replayed');
  await expect(page.locator('.frosted-table tbody tr')).toHaveCount(1);
  await page.getByLabel('Filter live requests').selectOption('blocked');
  await expect(page.locator('.frosted-workspace')).toContainText('structured logs only');
  await page.getByLabel('Filter live requests').selectOption('all');

  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export Report', exact: true }).click();
  expect((await downloadPromise).suggestedFilename()).toBe('frosted-workspace-report.json');

  await page.getByRole('button', { name: 'Create API Key', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Key label / name').fill('Frosted key');
  await dialog.getByRole('button', { name: 'Create Secret Key', exact: true }).click();
  await dialog.getByRole('checkbox').check();
  await dialog.getByRole('button', { name: 'Done', exact: false }).click();
  await expect(page.getByRole('navigation', { name: 'Frosted workspace navigation' }).getByRole('link', { name: /API Keys/ })).toContainText('2');

  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
});
