import { expect, test } from '@playwright/test';
import { ApiError } from '../src/api/contracts';
import { mockConnection, previewAccount } from '../src/api/dashboardMock';
import { buildProfilePatch, filterSettingsCommands, stripeCustomerDisplay } from '../src/api/tenantSettings';

test('tenant profile patch diffing, validation and Stripe disclosure stay exact', () => {
  expect(buildProfilePatch({ name: 'Acme Labs', email: 'dev@acme.example' }, { name: ' Acme Labs ', email: 'dev@acme.example' })).toEqual({
    patch: null, errors: {},
  });
  expect(buildProfilePatch({ name: 'Acme Labs', email: 'dev@acme.example' }, { name: 'North Labs', email: 'ops@acme.example' })).toEqual({
    patch: { name: 'North Labs', email: 'ops@acme.example' }, errors: {},
  });
  expect(buildProfilePatch({ name: 'Acme Labs', email: 'dev@acme.example' }, { name: '', email: 'bad-email' }).errors).toMatchObject({
    name: expect.any(String),
    email: expect.any(String),
  });
  expect(buildProfilePatch({ name: 'Acme Labs' }, { name: 'Acme Updated', email: '' })).toEqual({
    patch: { name: 'Acme Updated' }, errors: {},
  });
  expect(stripeCustomerDisplay('free').value).toContain('Not linked yet');
  expect(stripeCustomerDisplay('pro').value).toContain('not exposed by API');
  expect(filterSettingsCommands('rate').map((item) => item.id)).toContain('rate-limit');
});

test('mock connection enforces 409 email_taken, persists profile updates and revokes secondary keys', async () => {
  const account = previewAccount('healthy');
  const connection = mockConnection(account);
  const controller = new AbortController();

  await expect(connection.updateProfile({ email: 'taken@example.com' }, controller.signal)).rejects.toMatchObject({
    status: 409, code: 'email_taken',
  });

  const updated = await connection.updateProfile({ name: 'Acme Ops', email: 'ops@acme.example' }, controller.signal);
  expect(updated).toEqual({ name: 'Acme Ops', email: 'ops@acme.example' });
  expect(connection.workspace.name).toBe('Acme Ops');
  expect(connection.workspace.email).toBe('ops@acme.example');

  const issued = await connection.createKey('CI runner', controller.signal);
  expect(issued.status).toBe('active');
  await connection.revokeKey(issued.id, controller.signal);
  const nextReport = await connection.report(controller.signal);
  expect(nextReport.keys.find((row) => row.id === issued.id)?.status).toBe('revoked');
  expect(nextReport.keys.find((row) => row.prefix === connection.keyPrefix)?.status).toBe('active');

  // Revoking the active session key causes 401 on subsequent report reads.
  const root = nextReport.keys.find((row) => row.prefix === connection.keyPrefix)!;
  await connection.revokeKey(root.id, controller.signal);
  await expect(connection.report(controller.signal)).rejects.toBeInstanceOf(ApiError);
});

test('tenant settings edits profile, checks 409 email conflict, adds/revokes keys and fits mobile widths', async ({ page }) => {
  await page.goto('/#/settings');
  await expect(page.getByRole('heading', { name: 'Tenant Profile', exact: true })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Settings workspace navigation' }).getByRole('link')).toHaveCount(7);

  await page.getByLabel('Billing Contact Email').fill('taken@example.com');
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(page.locator('#ts-tenant-email-err')).toContainText('409 email_taken');

  await page.getByLabel('Organization / Tenant Name').fill('Acme Cloud');
  await page.getByLabel('Billing Contact Email').fill('billing@acme.example');
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Tenant profile updated');

  await page.getByRole('button', { name: 'Add key', exact: true }).click();
  const keyDialog = page.getByRole('dialog');
  await keyDialog.getByLabel('Key label / name').fill('Staging worker');
  await keyDialog.getByRole('button', { name: 'Create Secret Key', exact: true }).click();
  await keyDialog.getByRole('checkbox').check();
  await keyDialog.getByRole('button', { name: 'Done', exact: false }).click();

  await page.getByRole('button', { name: 'Revoke', exact: true }).nth(1).click();
  await page.getByRole('button', { name: 'Confirm revoke', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Revoked key');

  await page.getByRole('button', { name: 'Cancel plan', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('customer.subscription.deleted');
  await page.keyboard.press('Escape');

  await page.keyboard.press('/');
  await expect(page.getByLabel('Search settings or commands')).toBeFocused();

  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }

  await page.getByRole('navigation', { name: 'Settings workspace navigation' }).getByRole('link', { name: 'Overview', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Welcome back, Acme Cloud' })).toBeVisible();
});
