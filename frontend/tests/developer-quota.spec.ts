import { expect, test } from '@playwright/test';
import { activityCalendar } from '../src/api/developerAnalytics';

test('developer calendar uses six UTC months, Monday alignment and leap days', () => {
  const window = activityCalendar('2027-01-01');
  expect(window.first).toBe('2026-07'); expect(window.end).toBe('2026-12');
  expect(window.days.filter(Boolean)).toHaveLength(184);
  expect(window.days.indexOf('2026-07-01')).toBe(2); // Wednesday.
  expect(window.days.at(-1)).toBe('2026-12-31');
  const leap = activityCalendar('2028-03-01');
  expect(leap.days).toContain('2028-02-29'); expect(leap.days).not.toContain('2028-03-01');
});

test('developer overview has forty-segment meters, unknown calendar dates and safe exports', async ({ page }) => {
  await page.goto('/#/dashboard');
  await page.getByRole('button', { name: 'Developer View', exact: true }).click();
  await expect(page.locator('.dev-workspace')).toBeVisible();
  await expect(page.locator('.dev-ticks')).toHaveCount(3);
  for (const meter of await page.locator('.dev-ticks').all()) await expect(meter.locator('i')).toHaveCount(40);
  await expect(page.locator('.dev-ticks').first()).toHaveAttribute('aria-label', /no spend budget configured/);
  await expect(page.locator('.dev-heatmap-cells .level--1').first()).toBeVisible();
  await page.locator('.dev-heatmap-cells .level--1').first().click();
  await expect(page.locator('.dev-activity-footer')).toContainText('no daily data supplied');
  await page.getByRole('button', { name: 'Inspect Webhook Events', exact: false }).click();
  await expect(page.locator('.dev-webhook-note')).toContainText('not available');
  const event = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export Report', exact: true }).click();
  expect((await event).suggestedFilename()).toBe('developer-quota-report.json');
});

test('inline credential creation updates shared key badge and theme switch preserves session', async ({ page }) => {
  await page.goto('/#/dashboard');
  await page.getByRole('button', { name: 'Developer View', exact: true }).click();
  await page.getByRole('button', { name: 'Create API Key', exact: false }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Key label / name').fill('Developer tool');
  await dialog.getByRole('button', { name: 'Create Secret Key', exact: true }).click();
  await dialog.getByRole('checkbox').check();
  await dialog.getByRole('button', { name: 'Done', exact: false }).click();
  await expect(page.getByRole('navigation', { name: 'Developer workspace navigation' }).getByRole('link', { name: /API Keys/ })).toContainText('2 / 2');
  await page.getByRole('button', { name: 'Analytics View', exact: false }).click();
  await expect(page.getByRole('heading', { name: 'Welcome back, Acme Labs' })).toBeVisible();
  await page.getByRole('button', { name: 'Developer View', exact: true }).click();
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
});
