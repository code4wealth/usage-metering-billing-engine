import { expect, test } from '@playwright/test';
import {
  clampTokenInput, compactQuotaLimit, compactRatePerMillion,
  estimateUsageCost, projectQuotaImpact, validateIdempotencyKey,
} from '../src/api/meterCard';

test('meter card half-up rounding, token clamping and idempotency key validation stay exact', () => {
  expect(clampTokenInput(-5)).toBe(0);
  expect(clampTokenInput(1_500_000)).toBe(1_000_000);
  expect(clampTokenInput(120.9)).toBe(120);

  expect(estimateUsageCost({
    inputTokens: 120, outputTokens: 380, inputRate: 2_500_000, outputRate: 10_000_000,
  })).toEqual({
    combinedMicroUsd: 4100,
    inputShareMicroUsd: 300,
    outputShareMicroUsd: 3800,
    exactSplit: true,
  });

  // Odd 1-token half-up drift: 0.2 + 0.2 = 0 vs 0.4 = 0, and 1 + 1 at 500k rate -> 0.5 -> 1 vs 1.0 -> 1.
  const drift = estimateUsageCost({
    inputTokens: 1, outputTokens: 1, inputRate: 500_000, outputRate: 500_000,
  });
  expect(drift.combinedMicroUsd).toBe(1);
  expect(drift.exactSplit).toBe(false);

  expect(compactRatePerMillion(2_500_000)).toBe('2.5M µ$');
  expect(compactRatePerMillion(10_000_000)).toBe('10M µ$');
  expect(compactQuotaLimit(1_000)).toBe('1K');
  expect(compactQuotaLimit(5_000_000)).toBe('5M');
  expect(validateIdempotencyKey('short')).not.toBeNull();
  expect(validateIdempotencyKey('a'.repeat(129))).not.toBeNull();
  expect(validateIdempotencyKey('valid-idem-key-1234')).toBeNull();
});

test('meter card projects single, 5x burst and 429 saturation boundaries', () => {
  const usage = { api_calls_used: 840, api_calls_limit: 1_000, tokens_used: 64_200, tokens_limit: 100_000 };
  const single = projectQuotaImpact({ usage, inputTokens: 120, outputTokens: 380, burst: false });
  expect(single.projectedCalls).toBe(841);
  expect(single.projectedTokens).toBe(64_700);
  expect(single.remainingTokensBefore).toBe(35_800);
  expect(single.wouldExceed).toBe(false);

  const burst = projectQuotaImpact({ usage, inputTokens: 120, outputTokens: 380, burst: true });
  expect(burst.projectedCalls).toBe(845);
  expect(burst.projectedTokens).toBe(66_700);
  expect(burst.wouldExceed).toBe(false);

  const exceed = projectQuotaImpact({ usage, inputTokens: 20_000, outputTokens: 20_000, burst: false });
  expect(exceed.wouldExceedTokens).toBe(true);
  expect(exceed.wouldExceed).toBe(true);
});

test('meter card adjusts tokens, meters single and burst calls, replays keys and fits mobile widths', async ({ page }) => {
  await page.goto('/#/playground');
  await page.getByRole('button', { name: 'Meter Card', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Meter API Usage', exact: true })).toBeVisible();

  await expect(page.locator('.meter-card')).toContainText('4,100 µ$ ($0.004100)');
  await page.getByRole('button', { name: 'Increase input tokens by 100', exact: true }).click();
  await expect(page.locator('#meter-input-tokens')).toHaveValue('220');
  await page.getByRole('button', { name: 'Swap input and output token counts', exact: true }).click();
  await expect(page.locator('#meter-input-tokens')).toHaveValue('380');
  await expect(page.locator('#meter-output-tokens')).toHaveValue('220');

  await page.getByRole('button', { name: /Simulate Metered Call/ }).click();
  await expect(page.getByRole('status')).toContainText('200 OK');
  await page.getByRole('button', { name: 'Replay Same Key', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Idempotency-Replayed');

  await page.getByRole('tab', { name: 'Concurrent Burst (5×)', exact: true }).click();
  await page.getByRole('button', { name: /Simulate 5× Burst/ }).click();
  await expect(page.getByRole('status')).toContainText('Burst: 5 metered');

  await page.locator('#meter-output-tokens').fill('50000');
  await expect(page.getByRole('button', { name: 'Trigger 429 Quota Limit', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Trigger 429 Quota Limit', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('429 quota_tokens_exceeded');

  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
});
