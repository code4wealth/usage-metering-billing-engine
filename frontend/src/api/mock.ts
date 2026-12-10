import { ApiError, freeAllowance, sampleTokens } from './contracts';
import type { MeteredCall, Registration, TenantDetails, Usage } from './contracts';
import { billingPaused, utcPeriod } from './overview';
import type { LedgerEntry, Workspace } from './overview';

export type MockAccount = Workspace & {
  rootPrefix: string; keyId: string; plan: 'free' | 'pro'; status: string; usage: Usage;
  costMicroUsd: number; month: string; rows: LedgerEntry[]; replays: Map<string, MeteredCall>;
};
const accountsByHash = new Map<string, MockAccount>();
const emails = new Set(['taken@example.com']);
const utcMonth = () => new Date().toISOString().slice(0, 7);

export function newMockAccount(name: string, id: string, rootPrefix: string): MockAccount {
  return { name, id, rootPrefix, keyId: crypto.randomUUID(), plan: 'free', status: 'active', usage: { ...freeAllowance },
    costMicroUsd: 0, month: utcMonth(), rows: [], replays: new Map() };
}

async function digest(value: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function registerMock(details: TenantDetails, signal: AbortSignal): Promise<Registration> {
  await new Promise((resolve) => setTimeout(resolve, 350));
  signal.throwIfAborted();
  const email = details.email.toLowerCase();
  if (email === 'limited@example.com') throw new ApiError(429, 'rate_limited', '60');
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const secret = btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
  const key = `ume_${crypto.randomUUID().slice(0, 8)}_${secret}`;
  const hash = await digest(key);
  signal.throwIfAborted();
  if (emails.has(email)) throw new ApiError(409, 'email_taken');
  const id = crypto.randomUUID();
  emails.add(email);
  accountsByHash.set(hash, newMockAccount(details.name, id, key.slice(4, 12)));
  return { tenant_id: id, api_key: key, plan: 'free', note: 'Store this key now; it will not be shown again.' };
}

export async function mockAccount(key: string, signal: AbortSignal) {
  const account = accountsByHash.get(await digest(key));
  signal.throwIfAborted();
  if (!account) throw new ApiError(401, 'invalid_api_key');
  rollMonth(account);
  return account;
}

export function rollMonth(account: MockAccount) {
  if (account.month !== utcMonth()) {
    account.month = utcMonth();
    account.usage = { ...account.usage, api_calls_used: 0, tokens_used: 0 };
    account.costMicroUsd = 0;
    account.replays.clear();
  }
}

export async function simulateMock(key: string, idempotencyKey: string, signal: AbortSignal) {
  return meterMock(await mockAccount(key, signal), idempotencyKey);
}

export function meterMock(account: MockAccount, idempotencyKey: string) {
  rollMonth(account);
  if (billingPaused(account.status)) throw new ApiError(402, `billing_${account.status}`);
  const replay = account.replays.get(idempotencyKey);
  if (replay) return replay;
  const { usage } = account;
  const total = sampleTokens.input_tokens + sampleTokens.output_tokens;
  const retry = String(Math.ceil((Date.parse(utcPeriod().period_end) - Date.now()) / 1000));
  if (usage.api_calls_used >= usage.api_calls_limit) throw new ApiError(429, 'quota_calls_exceeded', retry);
  if (usage.tokens_used + total > usage.tokens_limit) throw new ApiError(429, 'quota_tokens_exceeded', retry);
  usage.api_calls_used += 1;
  usage.tokens_used += total;
  // The playground sends the repository's fixed 120 / 380 example (4,100 micro-USD).
  const result = { request_id: crypto.randomUUID(), total_tokens: total, cost_micro_usd: 4_100, usage: { ...usage } };
  account.costMicroUsd += result.cost_micro_usd;
  account.rows.unshift({ id: crypto.randomUUID(), request_id: result.request_id, endpoint: '/v1/usage/simulate', requested_at: new Date().toISOString(),
    call_count: 1, ...sampleTokens, total_tokens: total, cost_micro_usd: result.cost_micro_usd, status: 'succeeded' });
  account.replays.set(idempotencyKey, result);
  return result;
}
