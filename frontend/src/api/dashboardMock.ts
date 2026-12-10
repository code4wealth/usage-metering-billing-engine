import { ApiError, sampleTokens } from './contracts';
import { activeKey, applyWebhook, changeProfile, issueMock, mockExchange, mockPlans, newMockAccount, requestHash, rollMonth } from './mock';
import type { MockAccount } from './mock';
import { utcPeriod } from './overview';
import type { DailyUsage, DashboardConnection, DashboardReport, PreviewState } from './overview';
import { endpoint, roundedCost } from './workspace';
import type { AuditEntry, AuditQuery, AuditPage } from './workspace';

const dayMs = 86400_000;
const cursorFor = (row: AuditEntry) => btoa(`${row.requested_at},${row.id}`);
function audit(account: MockAccount, query: AuditQuery, cursor: string | null): AuditPage {
  const counts: Record<string, number> = {};
  const boundary = cursor && atob(cursor);
  const rows = account.rows.filter((row) => {
    if (row.requested_at < query.from || row.requested_at >= query.to ||
      !(row.request_id.startsWith(query.prefix.toLowerCase()) || row.idempotency_key?.startsWith(query.prefix))) return false;
    counts[row.status] = (counts[row.status] ?? 0) + 1;
    return (!query.status || row.status === query.status) && (!boundary || `${row.requested_at},${row.id}` < boundary);
  }).sort((a, b) => b.requested_at.localeCompare(a.requested_at) || b.id.localeCompare(a.id));
  const items = rows.slice(0, query.limit);
  return { items, counts, next_cursor: rows.length > items.length ? cursorFor(items[items.length - 1]) : null };
}
export function mockReport(account: MockAccount): DashboardReport {
  rollMonth(account);
  const now = new Date(), period = utcPeriod(now);
  const days = new Map<string, DailyUsage>();
  const empty = (day: string): DailyUsage => ({ day, calls: 0, input_tokens: 0, output_tokens: 0, cost_micro_usd: 0 });
  for (const row of account.rows) {
    const date = row.requested_at.slice(0, 10), day = days.get(date) ?? empty(date);
    day.calls += row.call_count; day.input_tokens += row.input_tokens; day.output_tokens += row.output_tokens;
    day.cost_micro_usd += row.cost_micro_usd; days.set(date, day);
  }
  const month = [...days.values()].filter((d) => d.day >= period.period_start && d.day < period.period_end);
  const week = Array.from({ length: 7 }, (_, i) => { const d = new Date(now.getTime() - (6 - i) * dayMs).toISOString().slice(0, 10); return days.get(d) ?? empty(d); });
  const recent = audit(account, { from: '', to: '9999', prefix: '', status: '', limit: 5 }, null);
  return { usage: { ...account.usage, ...period, input_tokens: month.reduce((n, d) => n + d.input_tokens, 0), output_tokens: month.reduce((n, d) => n + d.output_tokens, 0),
      last_seven_days: week, month_days: month, rate_limit_per_minute: 120 },
    subscription: { plan: account.plan, status: account.status, current_period_start: account.providerPeriod?.start ?? period.period_start,
      current_period_end: account.providerPeriod?.end ?? period.period_end }, monthlyPrice: mockPlans[account.plan === 'pro' ? 1 : 0].base_price_micro_usd,
    billing: { statement_plan: account.statement.plan, base_fee_micro_usd: account.statement.base_fee_micro_usd, usage_cost_micro_usd: account.costMicroUsd },
    profile: { ...account.profile }, keys: account.keys.map((k) => ({ ...k })), history: recent, plans: mockPlans };
}
export function mockConnection(account: MockAccount, keyPrefix = account.rootPrefix): DashboardConnection {
  const guard = (signal: AbortSignal) => { signal.throwIfAborted(); activeKey(account, keyPrefix); rollMonth(account); };
  return {
    get workspace() { return { id: account.id, name: account.profile.name, rootPrefix: account.rootPrefix }; }, keyPrefix,
    async report(signal) { guard(signal); return mockReport(account); },
    async audit(query, cursor, signal) { guard(signal); return audit(account, query, cursor); },
    send: (payload, credential, signal) => mockExchange(account, payload, keyPrefix, credential, signal),
    createKey: (label, signal) => issueMock(account, label, signal, keyPrefix),
    async revokeKey(id, signal) { guard(signal); const key = account.keys.find((k) => k.id === id);
      if (!key) throw new ApiError(404, 'not_found'); key.revoked_at ??= new Date().toISOString(); key.status = 'revoked'; },
    async updateProfile(changes, signal) { guard(signal); return changeProfile(account, changes); },
    async invoices(signal) { guard(signal); return structuredClone([account.statement, ...account.closed]); },
    async upgrade(signal) { guard(signal); return null; }, async portal(signal) { guard(signal); return null; },
    async previewWebhook(event, signal) { guard(signal); applyWebhook(account, event); },
  };
}

/** Standalone fixture: every recorded token, charge and replay traces back to a row. */
export function previewAccount(state: PreviewState) {
  const account = newMockAccount('Acme Labs', 'a9f3c27b-13e4-4904-bf11-368e41206821', 'a9f3k1b2');
  const calls = { healthy: 640, warning: 840, near: 998, exhausted: 1000, past_due: 840 }[state];
  const input = state === 'exhausted' ? 34_000 : 21_400, output = state === 'exhausted' ? 66_000 : 42_800;
  const now = Date.now(), start = Math.max(Date.parse(account.month), now - 26 * dayMs);
  const rates = mockPlans[0];
  const row = (at: number, i: number, inputs: number, outputs: number): AuditEntry => {
    const tokens = { input_tokens: inputs, output_tokens: outputs };
    return { ...tokens, id: crypto.randomUUID(), request_id: crypto.randomUUID(), tenant_id: account.id, api_key_prefix: account.rootPrefix,
      idempotency_key: `acme-request-${i}`, endpoint, requested_at: new Date(at).toISOString(), call_count: 1, status: 'succeeded',
      total_tokens: inputs + outputs, cost_micro_usd: roundedCost(tokens, rates), input_rate_micro_per_million: rates.input_rate_micro_per_million,
      output_rate_micro_per_million: rates.output_rate_micro_per_million };
  };
  for (let i = 0; i < calls; i++) {
    const part = (total: number) => Math.floor(total * (i + 1) / calls) - Math.floor(total * i / calls);
    const f = i / (calls - 1), position = f + .016 * Math.sin(11 * Math.PI * f);
    const entry = row(start + (now - start) * position, i, part(input), part(output));
    account.rows.push(entry); account.costMicroUsd += entry.cost_micro_usd;
  }
  account.rows.reverse(); account.usage.api_calls_used = calls; account.usage.tokens_used = input + output;
  account.statement.usage_cost_micro_usd = account.statement.ledger_cost_micro_usd = account.costMicroUsd;
  if (state === 'past_due') { applyWebhook(account, 'checkout.session.completed'); applyWebhook(account, 'invoice.payment_failed'); }
  const last = account.rows[0], tokens = { input_tokens: last.input_tokens, output_tokens: last.output_tokens };
  const response = { request_id: last.request_id, total_tokens: last.total_tokens, cost_micro_usd: last.cost_micro_usd, usage: { ...account.usage } };
  void requestHash(tokens).then((hash) => account.replays.set(last.idempotency_key!, { hash, response, expires: now + dayMs }));
  const previous = Date.parse(account.month) - dayMs, earlier = row(previous, -1, sampleTokens.input_tokens, sampleTokens.output_tokens);
  account.rows.push(earlier); account.closed.push({ ...utcPeriod(new Date(previous)), plan: 'free', id: crypto.randomUUID(), status: 'draft', legacy_total: false,
    usage_cost_micro_usd: earlier.cost_micro_usd, ledger_cost_micro_usd: earlier.cost_micro_usd, base_fee_micro_usd: 0, total_micro_usd: 0, receipts: [], payments: [] });
  const created = new Date(previous - dayMs).toISOString(); account.profile.created_at = created; account.keys[0].created_at = created; account.keys[0].last_used_at = last.requested_at;
  account.keys.push({ id: crypto.randomUUID(), prefix: 'c17ab032', label: 'Retired CI runner', status: 'revoked', created_at: created, last_used_at: earlier.requested_at, revoked_at: new Date(start).toISOString() });
  return account;
}
