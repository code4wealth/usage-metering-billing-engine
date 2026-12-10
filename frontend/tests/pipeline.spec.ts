import { expect, test } from '@playwright/test';
import { ApiError } from '../src/api/contracts';
import { previewNodeStates, responseNodeStates, meteringSteps, webhookSteps } from '../src/api/pipeline';
import { mockConnection, previewAccount } from '../src/api/dashboardMock';

 test('pipeline illustrates replay short circuit and known response boundaries', () => {
  expect(responseNodeStates(false)).toEqual(['passed', 'passed', 'passed', 'passed', 'passed']);
  expect(responseNodeStates(true)).toEqual(['passed', 'passed', 'passed', 'skipped', 'skipped']);
  expect(responseNodeStates(false, new ApiError(401, 'invalid_api_key'))).toEqual(['stopped', 'skipped', 'skipped', 'skipped', 'skipped']);
  expect(responseNodeStates(false, new ApiError(402, 'billing_unpaid'))).toEqual(['passed', 'stopped', 'skipped', 'skipped', 'skipped']);
  expect(responseNodeStates(false, new ApiError(422, 'idempotency_key_reuse'))).toEqual(['passed', 'passed', 'stopped', 'skipped', 'skipped']);
  expect(responseNodeStates(false, new ApiError(429, 'quota_tokens_exceeded'))).toEqual(['passed', 'passed', 'passed', 'stopped', 'skipped']);
  expect(responseNodeStates(false, new ApiError(429, 'rate_limited'))).toEqual(['stopped', 'skipped', 'skipped', 'skipped', 'skipped']);
  for (const error of [new Error('network'), new ApiError(500, 'internal_error'), new ApiError(422, 'validation_error')]) expect(responseNodeStates(false, error)).toEqual(Array(5).fill('unknown'));
  expect(meteringSteps).toHaveLength(5); expect(webhookSteps).toHaveLength(5);
});

test('failure preview is pure and mock same-key replay consumes only one reservation', async () => {
  const account = previewAccount('healthy');
  const connection = mockConnection(account);
  const before = structuredClone(account.usage);
  expect(previewNodeStates(3)).toEqual(['passed', 'passed', 'passed', 'stopped', 'skipped']);
  expect(account.usage).toEqual(before);
  const signal = new AbortController().signal;
  const key = crypto.randomUUID(), tokens = { input_tokens: 120, output_tokens: 380 };
  const first = await connection.execute(key, tokens, signal);
  const second = await connection.execute(key, tokens, signal);
  expect(first.replayed).toBe(false); expect(second.replayed).toBe(true);
  expect(second.call).toEqual(first.call);
  expect(account.usage.api_calls_used).toBe(before.api_calls_used + 1);
  expect(account.usage.tokens_used).toBe(before.tokens_used + 500);
  await expect(connection.execute(key, { input_tokens: 1, output_tokens: 1 }, signal)).rejects.toMatchObject({ status: 422, code: 'idempotency_key_reuse' });
  expect(account.usage.api_calls_used).toBe(before.api_calls_used + 1);
});

test('canvas can fire, replay, preview failure and inspect webhook contracts without sending webhooks', async ({ page }) => {
  const writes: string[] = [];
  page.on('request', (request) => { if (request.method() === 'POST' && request.url().includes('/api/')) writes.push(request.url()); });
  await page.goto('/#/playground');
  await page.getByRole('button', { name: 'Pipeline Canvas', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Metering & Billing Pipeline' })).toBeVisible();
  await page.getByRole('button', { name: 'Fire Request', exact: true }).click();
  await expect(page.locator('.pipeline-trace-badge')).toHaveText('200 OK');
  await expect(page.locator('.pipeline-node.passed')).toHaveCount(5);
  await page.getByRole('button', { name: 'Test Duplicate Key Replay', exact: true }).click();
  await expect(page.locator('.pipeline-trace-badge')).toHaveText('200 Replayed');
  await expect(page.locator('.pipeline-node.skipped')).toHaveCount(2);
  await expect(page.locator('.pipeline-inspector')).toContainText('Original cost · no new charge');
  await page.getByRole('button', { name: 'Simulate Fail', exact: true }).nth(3).click();
  await expect(page.locator('.pipeline-trace-badge')).toContainText('PREVIEW · 429');
  await expect(page.locator('.pipeline-inspector')).toContainText('No HTTP request');
  await page.getByRole('button', { name: 'Stripe Webhooks', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Fire Request', exact: true })).toBeDisabled();
  await expect(page.getByRole('heading', { name: 'Verify Raw Signature' })).toBeVisible();
  await page.getByRole('button', { name: 'Verify Step', exact: true }).first().click();
  await expect(page.locator('.pipeline-selected')).toContainText('construct_event');
  expect(writes).toEqual([]);
});

test('pipeline viewport contains graph overflow and all six journey links stay available', async ({ page }) => {
  await page.goto('/#/playground');
  await page.getByRole('button', { name: 'Pipeline Canvas', exact: true }).click();
  await page.getByRole('button', { name: 'Collapse pipeline copilot' }).click();
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
  await page.getByRole('button', { name: 'Focus node 5', exact: true }).click();
  await expect(page.locator('.pipeline-node').nth(4)).toBeFocused();
  await page.getByText('6-Screen Quick Jump', { exact: false }).click();
  await expect(page.getByRole('navigation', { name: 'Pipeline tenant journey' }).getByRole('link')).toHaveCount(6);
});
