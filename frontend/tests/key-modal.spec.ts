import { expect, test } from '@playwright/test';

for (const style of ['Clean light', 'Obsidian violet']) {
  test(`${style}: one-time reveal, backup gate, safe row and restored focus`, async ({ page }) => {
    await page.goto('/#/keys');
    await page.getByLabel('Key modal style').selectOption({ label: style });
    const trigger = page.getByRole('button', { name: 'Create Secret Key', exact: true });
    await trigger.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByLabel('Key label / name').fill('Production worker');
    await dialog.getByRole('button', { name: 'Preview cURL example' }).click();
    await expect(dialog.locator('pre')).toContainText('Idempotency-Key');
    await dialog.getByRole('button', { name: /^(Create|Generate) Secret Key$/ }).click();
    const done = dialog.getByRole('button', { name: 'Done' });
    await expect(done).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Reveal secret key' }).click();
    const secret = await dialog.locator('.key-token').innerText();
    expect(secret).toMatch(/^ume_[a-z0-9]{8}_[\w-]{43}$/);
    await dialog.getByRole('checkbox').check();
    await done.click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('.key-list')).toContainText('Production worker');
    expect(await page.locator('body').innerText()).not.toContain(secret);
    await expect(trigger).toBeFocused();
    await trigger.click();
    await expect(page.getByRole('dialog').getByLabel('Key label / name')).toHaveValue('');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });
}

test('phone modal stays within viewport and failed clipboard does not unlock Done', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('denied')) } }));
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/#/keys');
  await page.getByRole('button', { name: 'Create Secret Key', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Create Secret Key', exact: true }).click();
  await dialog.getByRole('button', { name: 'Copy Key', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('Clipboard unavailable');
  await expect(dialog.getByRole('button', { name: 'Done' })).toBeDisabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});
