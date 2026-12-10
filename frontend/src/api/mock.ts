import { ApiError, freeAllowance, sampleTokens, validateTenant } from './contracts';
import type { MeteredCall, Registration, TenantDetails, Usage } from './contracts';
import { billingPaused, utcPeriod } from './overview';
import type { LedgerEntry, PublicKey, Workspace } from './overview';

export type MockAccount = Workspace & {
  rootPrefix: string; keyId: string; email: string; createdAt: string; plan: 'free' | 'pro'; status: string; usage: Usage;
  costMicroUsd: number; month: string; rows: LedgerEntry[]; keys: PublicKey[]; replays: Map<string, MeteredCall>; payloads: Map<string, string>;
};
const accountsByHash = new Map<string, MockAccount>();
const emails = new Set(['taken@example.com']);
const utcMonth = () => new Date().toISOString().slice(0, 7);

export function newMockAccount(name: string, id: string, rootPrefix: string, email = 'dev@acme.example'): MockAccount {
  const keyId = crypto.randomUUID();
  return {
    name, id, rootPrefix, keyId, email, createdAt: new Date().toISOString(), plan: 'free', status: 'active',
    usage: { ...freeAllowance }, costMicroUsd: 0, month: utcMonth(), rows: [],
    keys: [{ id: keyId, prefix: rootPrefix, label: '', status: 'active' }],
    replays: new Map(), payloads: new Map(),
  };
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
  accountsByHash.set(hash, newMockAccount(details.name.trim(), id, key.slice(4, 12), details.email.trim()));
  return { tenant_id: id, api_key: key, plan: 'free', note: 'Store this key now; it will not be shown again.' };
}

export function updateMockProfile(account: MockAccount, patch: { name?: string; email?: string }) {
  if (patch.name === undefined && patch.email === undefined) throw new ApiError(422, 'validation_error');
  const nextName = patch.name !== undefined ? patch.name.trim() : account.name;
  const nextEmail = patch.email !== undefined ? patch.email.trim() : account.email;
  const invalid = validateTenant({ name: nextName, email: nextEmail });
  if ((patch.name !== undefined && invalid.name) || (patch.email !== undefined && invalid.email)) {
    throw new ApiError(422, 'validation_error');
  }
  const prevLower = account.email.toLowerCase();
  const nextLower = nextEmail.toLowerCase();
  if (patch.email !== undefined && nextLower !== prevLower && emails.has(nextLower)) {
    throw new ApiError(409, 'email_taken');
  }
  if (patch.email !== undefined && nextLower !== prevLower) {
    emails.delete(prevLower);
    emails.add(nextLower);
  }
  account.name = nextName;
  account.email = nextEmail;
  return { name: account.name, email: account.email };
}

export function revokeMockKey(account: MockAccount, keyId: string) {
  const row = account.keys.find((item) => item.id === keyId);
  if (!row) throw new ApiError(404, 'not_found');
  row.status = 'revoked';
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
    account.replays.clear(); account.payloads.clear();
  }
}

export async function simulateMock(key: string, idempotencyKey: string, signal: AbortSignal) {
  return meterMock(await mockAccount(key, signal), idempotencyKey);
}

export function meterMock(account: MockAccount, idempotencyKey: string, tokens: { input_tokens: number; output_tokens: number } = sampleTokens) {
  rollMonth(account);
  if (billingPaused(account.status)) throw new ApiError(402, `billing_${account.status}`);
  const replay = account.replays.get(idempotencyKey);
  const payload = JSON.stringify([tokens.input_tokens, tokens.output_tokens]);
  if (replay) {
    if (account.payloads.get(idempotencyKey) !== payload) throw new ApiError(422, 'idempotency_key_reuse');
    return replay;
  }
  const { usage } = account;
  const total = tokens.input_tokens + tokens.output_tokens;
  const retry = String(Math.ceil((Date.parse(utcPeriod().period_end) - Date.now()) / 1000));
  if (usage.api_calls_used >= usage.api_calls_limit) throw new ApiError(429, 'quota_calls_exceeded', retry);
  if (usage.tokens_used + total > usage.tokens_limit) throw new ApiError(429, 'quota_tokens_exceeded', retry);
  usage.api_calls_used += 1;
  usage.tokens_used += total;
  // Integer half-up at the demo rates, once per ledger entry.
  const result = { request_id: crypto.randomUUID(), total_tokens: total, cost_micro_usd: Math.floor((tokens.input_tokens * 2_500_000 + tokens.output_tokens * 10_000_000 + 500_000) / 1_000_000), usage: { ...usage } };
  account.costMicroUsd += result.cost_micro_usd;
  account.rows.unshift({ id: crypto.randomUUID(), request_id: result.request_id, endpoint: '/v1/usage/simulate', requested_at: new Date().toISOString(),
    call_count: 1, ...tokens, total_tokens: total, cost_micro_usd: result.cost_micro_usd, status: 'succeeded' });
  account.replays.set(idempotencyKey, result); account.payloads.set(idempotencyKey, payload);
  return result;
}
