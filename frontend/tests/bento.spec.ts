import { expect, test } from '@playwright/test';
import { bentoSeries, ledgerInspection } from '../src/api/bentoAnalytics';
import { mockReport, previewAccount } from '../src/api/dashboardMock';

test('bento cumulative quota keeps period boundaries and opening balance', () => {
  const usage = mockReport(previewAccount('healthy')).usage;
  const day = (date: string, calls: number) => ({day:date,calls,input_tokens:0,output_tokens:0,cost_micro_usd:0});
  const series = bentoSeries({...usage, period_start:'2026-12-01',period_end:'2027-01-01',api_calls_used:840,api_calls_limit:1000,last_seven_days:[day('2026-12-10',40),day('2026-11-30',999),day('2026-12-09',100),day('2027-01-01',999)]});
  expect(series.consistent).toBe(true);
  expect(series.quota).toEqual([{day:'2026-12-09',value:800,percent:80},{day:'2026-12-10',value:840,percent:84}]);
  expect(bentoSeries({...usage,api_calls_used:0,last_seven_days:[day('2026-12-10',1)],period_start:'2026-12-01',period_end:'2027-01-01'}).consistent).toBe(false);
  expect(bentoSeries({...usage,last_seven_days:[]}).quota).toEqual([]);
});

test('bento inspection parser only accepts supported ledger filters', () => {
  expect(ledgerInspection('#/ledger?inspect=429')).toBe('429');
  expect(ledgerInspection('#/ledger?inspect=replayed')).toBe('replayed');
  expect(ledgerInspection('#/ledger?inspect=succeeded')).toBe('all');
  expect(ledgerInspection('#/ledger')).toBe('all');
});

test('bento explorer opens honest filtered ledger and preserves tenant', async ({ page }) => {
  await page.goto('/#/dashboard');
  await page.getByRole('button',{name:'Bento Analytics',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Metering Pipeline',exact:true})).toBeVisible();
  await expect(page.locator('.bento-stage')).toHaveCount(5);
  await expect(page.locator('.bento-cost-bars')).toContainText('Not allocated');
  await page.locator('#bento-inspect').focus(); await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#\/ledger\?inspect=429$/);
  await expect(page.getByLabel('Status filter', {exact:true})).toHaveValue('429');
  await expect(page.locator('.audit-filter-note')).toContainText('attempt telemetry is not exposed');
  await expect(page.locator('.audit-table tbody tr')).toHaveCount(0);
  await page.getByLabel('Status filter', {exact:true}).selectOption('all');
  await expect(page.locator('.audit-table tbody tr').first()).toBeVisible();
});

test('bento carousel, report refresh and responsive geometry', async ({ page }) => {
  await page.goto('/#/dashboard');
  await page.getByRole('button',{name:'Bento Analytics',exact:true}).click();
  await page.getByRole('button',{name:'Pro Upgrade Headroom',exact:true}).click();
  await expect(page.locator('.bento-insight-content')).toContainText('50×');
  await expect(page.getByRole('link',{name:'Explore Pro & Stripe Checkout'})).toHaveAttribute('href','#/billing');
  await page.getByLabel('Preview State').selectOption('warning');
  await expect(page.locator('.bento-quota-pill')).toHaveText('84%');
  await expect(page.locator('.bento-stage').nth(2)).toContainText('840');
  for (const width of [320,390,768,1440]) {
    await page.setViewportSize({width,height:900});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(width);
  }
});
