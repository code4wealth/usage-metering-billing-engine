import { expect, test } from '@playwright/test';

 test('warm ledger filters, inspects and exports only loaded records', async ({ page }) => {
  await page.goto('/#/ledger');
  await expect(page.getByRole('heading', { name: 'Usage & Audit Log', exact: true })).toBeVisible();
  await expect(page.locator('.audit-table tbody tr')).toHaveCount(5);
  await expect(page.locator('.audit-kpis')).toContainText('Count unavailable');
  await expect(page.locator('.audit-kpis')).toContainText('Not reported by API');
  await page.getByRole('button', { name: 'Load older requests' }).click();
  await expect(page.locator('.audit-table tbody tr')).toHaveCount(10);
  const request = await page.locator('.audit-request').first().getAttribute('title');
  await page.getByLabel('Search loaded request IDs').fill(request!);
  await expect(page.locator('.audit-table tbody tr')).toHaveCount(1);
  await page.getByRole('button', { name: `Inspect request ${request}` }).click();
  await expect(page.getByRole('dialog')).toContainText('Micro-dollar audit proof');
  await expect(page.getByRole('dialog')).toContainText(request!);
  await expect(page.getByRole('dialog')).toContainText('recomputation is unavailable');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export Ledger', exact: true }).click();
  expect((await downloaded).suggestedFilename()).toBe('usage-ledger-loaded.json');
  await expect(page.getByRole('status')).toContainText('Exported 1 filtered, loaded records');
  await page.getByLabel('Search loaded request IDs').fill('no-such-request');
  await expect(page.getByText('No matching loaded requests')).toBeVisible();
});

test('simulator and ledger share workspace usage; warm frame fits phone widths', async ({ page }) => {
  await page.goto('/#/ledger');
  await expect(page.locator('.audit-kpi').first()).toContainText('640');
  await page.getByRole('navigation', { name: 'Linear tenant workflow' }).getByRole('link', { name: 'API Simulator', exact: true }).click();
  await page.getByRole('button', { name: 'Send metered command', exact: true }).click();
  await page.getByRole('navigation', { name: 'Command workflow' }).getByRole('link', { name: 'Usage Ledger', exact: true }).click();
  await expect(page.locator('.audit-kpi').first()).toContainText('641');
  await expect(page.locator('.audit-table tbody tr').first()).toContainText('4,100');
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
  await page.keyboard.press('Control+k');
  await expect(page.getByLabel('Search loaded request IDs')).toBeFocused();
});
