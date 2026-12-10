import { meterMock, newMockAccount, rollMonth } from './mock';
import type { MockAccount } from './mock';
import { utcPeriod } from './overview';
import type { DailyUsage, DashboardConnection, DashboardReport, HistoryPage, PreviewState } from './overview';

function history(account: MockAccount, cursor?: string): HistoryPage {
  const start = cursor ? account.rows.findIndex((row) => row.id === cursor) + 1 : 0;
  const items = account.rows.slice(start, start + 5);
  return { items, next_cursor: start + items.length < account.rows.length ? items[items.length - 1].id : null };
}

export function mockReport(account: MockAccount): DashboardReport {
  rollMonth(account);
  const now = new Date();
  const period = utcPeriod(now);
  const days = new Map<string, DailyUsage>();
  for (let i = 6; i >= 0; i--) {
    const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i)).toISOString().slice(0, 10);
    days.set(day, { day, calls: 0, input_tokens: 0, output_tokens: 0, cost_micro_usd: 0 });
  }
  let input = 0, output = 0;
  for (const row of account.rows) {
    const date = row.requested_at.slice(0, 10);
    if (date >= period.period_start && date < period.period_end) { input += row.input_tokens; output += row.output_tokens; }
    const day = days.get(date);
    if (day) {
      day.calls += row.call_count; day.input_tokens += row.input_tokens;
      day.output_tokens += row.output_tokens; day.cost_micro_usd += row.cost_micro_usd;
    }
  }
  const monthlyPrice = account.plan === 'pro' ? 49_000_000 : 0;
  return {
    usage: { ...account.usage, ...period, input_tokens: input, output_tokens: output, last_seven_days: [...days.values()], rate_limit_per_minute: 120 },
    subscription: { plan: account.plan, status: account.status }, monthlyPrice,
    billing: { base_fee_micro_usd: monthlyPrice, usage_cost_micro_usd: account.costMicroUsd },
    keys: [{ id: account.keyId, prefix: account.rootPrefix, label: '', status: 'active' }], history: history(account),
  };
}

export function mockConnection(account: MockAccount): DashboardConnection {
  return {
    workspace: { id: account.id, name: account.name, rootPrefix: account.rootPrefix }, keyPrefix: account.rootPrefix,
    async report(signal) { signal.throwIfAborted(); return mockReport(account); },
    async history(cursor, signal) { signal.throwIfAborted(); return history(account, cursor); },
    async simulate(attempt, signal) { signal.throwIfAborted(); return meterMock(account, attempt); },
    async upgrade(signal) { signal.throwIfAborted(); return null; },
  };
}

/** Standalone preview only. Generate a ledger so its charts, history, totals and audit cost agree. */
export function previewAccount(state: PreviewState) {
  const account = newMockAccount('Acme Labs', 'a9f3c27b-13e4-4904-bf11-368e41206821', 'a9f3k1b2');
  const calls = { healthy: 640, warning: 840, exhausted: 1000, past_due: 840 }[state];
  const input = state === 'exhausted' ? 34_000 : 21_400;
  const output = state === 'exhausted' ? 66_000 : 42_800;
  if (state === 'past_due') {
    account.plan = 'pro'; account.status = 'past_due'; account.usage.api_calls_limit = 50_000; account.usage.tokens_limit = 5_000_000;
  }
  account.usage.api_calls_used = calls;
  account.usage.tokens_used = input + output;
  const now = Date.now();
  const start = Math.max(Date.parse(utcPeriod().period_start), now - 14 * 86400_000);
  for (let i = 0; i < calls; i++) {
    const part = (total: number) => Math.floor(total * (i + 1) / calls) - Math.floor(total * i / calls);
    const inTokens = part(input), outTokens = part(output);
    const cost = Math.floor((inTokens * 2_500_000 + outTokens * 10_000_000 + 500_000) / 1_000_000);
    const fraction = i / calls;
    const position = fraction + .016 * Math.sin(11 * Math.PI * fraction);
    account.costMicroUsd += cost;
    account.rows.push({ id: crypto.randomUUID(), request_id: crypto.randomUUID(), endpoint: '/v1/usage/simulate',
      requested_at: new Date(start + (now - start) * position).toISOString(), call_count: 1,
      input_tokens: inTokens, output_tokens: outTokens, total_tokens: inTokens + outTokens, cost_micro_usd: cost, status: 'succeeded' });
  }
  account.rows.reverse();
  return account;
}
