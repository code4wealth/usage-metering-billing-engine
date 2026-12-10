import { expect, test } from '@playwright/test';

 test('operations selects history, meters and replays only a session-created request', async ({ page }) => {
  await page.goto('/#/playground');
  await page.getByRole('button', { name: 'Operations Grid', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Metered Requests' })).toBeVisible();
  await expect(page.locator('.ops-request-card')).toHaveCount(5);
  await expect(page.getByRole('button', { name: 'Replay Key', exact: true })).toBeDisabled();
  await page.locator('.ops-request-card').nth(1).click();
  const selectedId = await page.getByLabel('Selected operations request').inputValue();
  await expect(page.locator('.ops-full-id')).toHaveText(selectedId);
  await page.getByRole('button', { name: 'Simulate Metered Call', exact: true }).click();
  await expect(page.locator('.ops-last-status')).toContainText('200 OK');
  await expect(page.locator('.ops-counter')).toHaveText('641 / 1,000');
  await expect(page.getByRole('button', { name: 'Replay Key', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Replay Key', exact: true }).click();
  await expect(page.locator('.ops-last-status')).toContainText('200 REPLAYED');
  await expect(page.locator('.ops-counter')).toHaveText('641 / 1,000');
  await page.getByRole('button', { name: 'Replayed', exact: true }).click();
  await expect(page.locator('.ops-notice')).toContainText('do not create separate ledger rows');
  await page.getByRole('button', { name: 'Blocked (429/402)', exact: true }).click();
  await expect(page.locator('.ops-notice')).toContainText('structured logs');
  await page.getByRole('button', { name: 'Active Quota', exact: true }).click();
  await page.getByRole('button', { name: 'Go Pro via Stripe', exact: false }).click();
  await expect(page.locator('.ops-notice')).toContainText('no Stripe session or payment');
});

test('operations search, pagination and mobile inspector remain accessible', async ({ page }) => {
  await page.goto('/#/playground');
  await page.getByRole('button', { name: 'Operations Grid', exact: true }).click();
  await page.getByRole('button', { name: 'Load older requests', exact: false }).click();
  await expect(page.locator('.ops-request-card')).toHaveCount(10);
  const id = await page.getByLabel('Selected operations request').inputValue();
  await page.getByRole('button', { name: 'Search operations requests' }).click();
  await page.getByLabel('Search loaded operations IDs').fill(id);
  await expect(page.locator('.ops-request-card')).toHaveCount(1);
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
  await expect(page.locator('.ops-inspector-note')).toContainText('not historical pricing proof');
  await expect(page.getByRole('navigation', { name: 'Operations tenant journey' }).getByRole('link')).toHaveCount(6);
});
