import { ApiError, errorMessage, freeAllowance, sampleTokens, validateTenant } from './contracts';
import type { MeteredCall, Registration, TenantDetails, Usage } from './contracts';
import { billingPaused, utcPeriod } from './overview';
import type { PublicKey } from './overview';
import { endpoint, roundedCost, validTokens } from './workspace';
import type { AuditEntry, Composition, Exchange, Plan, Profile, Statement, Tokens, WebhookType } from './workspace';

const rates = { input_rate_micro_per_million: 2_500_000, output_rate_micro_per_million: 10_000_000 };
export const mockPlans: Plan[] = [
  { code: 'free', monthly_call_limit: 1000, monthly_token_limit: 100_000, base_price_micro_usd: 0, ...rates },
  { code: 'pro', monthly_call_limit: 50_000, monthly_token_limit: 5_000_000, base_price_micro_usd: 49_000_000, ...rates },
];
type Claim = { hash: string; response: MeteredCall; expires: number };
export type MockAccount = {
  id: string; rootPrefix: string; profile: Profile; keys: PublicKey[]; hashes: Map<string, string>;
  plan: 'free' | 'pro'; status: string; providerPeriod: { start: string; end: string } | null; providerInvoice: string | null;
  usage: Usage; costMicroUsd: number; month: string; statement: Statement; closed: Statement[];
  rows: AuditEntry[]; replays: Map<string, Claim>;
};
const registered = new Set<MockAccount>();
const nowIso = () => new Date().toISOString();
function draft(plan: 'free' | 'pro'): Statement {
  const fee = mockPlans[plan === 'free' ? 0 : 1].base_price_micro_usd;
  return { ...utcPeriod(), plan, id: null, status: 'draft', legacy_total: false, base_fee_micro_usd: fee, total_micro_usd: fee,
    usage_cost_micro_usd: 0, ledger_cost_micro_usd: 0, receipts: [], payments: [] };
}
function publicKey(prefix: string, label: string): PublicKey {
  return { id: crypto.randomUUID(), prefix, label, status: 'active', created_at: nowIso(), last_used_at: null, revoked_at: null };
}
export function newMockAccount(name: string, id: string, rootPrefix: string, email = 'dev@acme.example'): MockAccount {
  return { id, rootPrefix, profile: { tenant_id: id, name, email, created_at: nowIso() }, keys: [publicKey(rootPrefix, '')], hashes: new Map(),
    plan: 'free', status: 'active', providerPeriod: null, providerInvoice: null, usage: { ...freeAllowance }, costMicroUsd: 0,
    month: utcPeriod().period_start, statement: draft('free'), closed: [], rows: [], replays: new Map() };
}
async function digest(value: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
export const requestHash = (tokens: Tokens) => digest(`POST\n${endpoint}\n${JSON.stringify({ input_tokens: tokens.input_tokens, output_tokens: tokens.output_tokens })}`);
async function issue() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const secret = btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
  const prefix = crypto.randomUUID().slice(0, 8), key = `ume_${prefix}_${secret}`;
  return { prefix, key, hash: await digest(key) };
}
function checkEmail(email: string, except?: MockAccount) {
  if (email === 'taken@example.com' || [...registered].some((a) => a !== except && a.profile.email === email)) throw new ApiError(409, 'email_taken');
}
export async function registerMock(details: TenantDetails, signal: AbortSignal): Promise<Registration> {
  await new Promise((resolve) => setTimeout(resolve, 350));
  const email = details.email.trim().toLowerCase();
  if (email === 'limited@example.com') throw new ApiError(429, 'rate_limited', '60');
  const { prefix, key, hash } = await issue(); signal.throwIfAborted(); checkEmail(email);
  const account = newMockAccount(details.name.trim(), crypto.randomUUID(), prefix, email);
  account.hashes.set(hash, prefix); registered.add(account);
  return { tenant_id: account.id, api_key: key, plan: 'free', note: 'Store this key now; it will not be shown again.' };
}
export async function issueMock(account: MockAccount, label: string, signal: AbortSignal, caller: string) {
  const { prefix, key, hash } = await issue(); signal.throwIfAborted(); activeKey(account, caller);
  const metadata = publicKey(prefix, label.trim()); account.keys.unshift(metadata); account.hashes.set(hash, prefix);
  return { ...metadata, api_key: key };
}
export function changeProfile(account: MockAccount, changes: Partial<TenantDetails>) {
  const next = { ...account.profile, ...changes }; next.name = next.name.trim(); next.email = next.email.trim().toLowerCase();
  if (Object.keys(validateTenant(next)).length) throw new ApiError(422, 'validation_error');
  checkEmail(next.email, account); account.profile = next; return { ...next };
}
export function activeKey(account: MockAccount, prefix?: string) {
  const key = account.keys.find((k) => k.prefix === prefix && k.status === 'active');
  if (!key) throw new ApiError(401, 'invalid_api_key');
  key.last_used_at = nowIso(); return key;
}
export async function mockAccount(key: string, signal: AbortSignal, preview?: MockAccount) {
  const hash = await digest(key); signal.throwIfAborted();
  const account = preview ?? [...registered].find((a) => a.hashes.has(hash));
  if (!account) throw new ApiError(401, 'invalid_api_key');
  activeKey(account, account.hashes.get(hash)); rollMonth(account); return account;
}
export function rollMonth(account: MockAccount) {
  const month = utcPeriod().period_start;
  if (account.month === month) return;
  account.statement.id ??= crypto.randomUUID(); account.closed.unshift(account.statement);
  account.month = month; account.statement = draft(account.plan); account.usage = { ...account.usage, api_calls_used: 0, tokens_used: 0 };
  account.costMicroUsd = 0; account.providerInvoice = null;
}
export function applyWebhook(account: MockAccount, event: WebhookType): void {
  rollMonth(account);
  const statement = account.statement, pro = mockPlans[1];
  if (event === 'checkout.session.completed') {
    if (account.plan === 'pro') return;
    const start = new Date(), end = new Date(start); end.setUTCDate(1); end.setUTCMonth(end.getUTCMonth() + 1);
    const lastDay = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate();
    end.setUTCDate(Math.min(start.getUTCDate(), lastDay));
    account.providerPeriod = { start: start.toISOString(), end: end.toISOString() }; account.providerInvoice = null;
    account.plan = 'pro'; account.status = 'active'; statement.plan = 'pro';
    statement.base_fee_micro_usd = statement.total_micro_usd = pro.base_price_micro_usd;
  } else if (event === 'customer.subscription.deleted') {
    account.plan = 'free'; account.status = 'active'; account.providerPeriod = null; account.providerInvoice = null;
  } else {
    if (account.plan !== 'pro') throw new ApiError(409, 'preview_requires_pro');
    statement.id ??= crypto.randomUUID(); account.providerInvoice ??= `in_preview_${crypto.randomUUID()}`;
    let receipt = statement.receipts.find((r) => r.stripe_invoice_id === account.providerInvoice);
    if (!receipt) {
      receipt = { id: crypto.randomUUID(), stripe_invoice_id: account.providerInvoice, status: 'past_due', amount_due_micro_usd: pro.base_price_micro_usd, amount_paid_micro_usd: 0 };
      statement.receipts.push(receipt);
    }
    if (receipt.status === 'paid' && event === 'invoice.payment_failed') {
      // A failed renewal is a different invoice; a settled receipt stays paid.
      account.providerInvoice = null; return applyWebhook(account, event);
    }
    if (event === 'invoice.paid' && receipt.status !== 'paid') {
      receipt.status = 'paid'; receipt.amount_paid_micro_usd = receipt.amount_due_micro_usd;
      statement.payments.push({ id: crypto.randomUUID(), provider_invoice_id: receipt.id, status: 'paid', paid_at: nowIso(), amount_micro_usd: receipt.amount_paid_micro_usd });
    }
    account.status = event === 'invoice.paid' ? 'active' : 'past_due';
    statement.status = statement.receipts.some((r) => r.status === 'past_due') ? 'past_due' : 'paid';
  }
  const plan = account.plan === 'pro' ? pro : mockPlans[0];
  account.usage.api_calls_limit = plan.monthly_call_limit; account.usage.tokens_limit = plan.monthly_token_limit;
}
export async function mockExchange(account: MockAccount, composition: Composition, caller: string, override: string | undefined, signal: AbortSignal): Promise<Exchange> {
  const { key, tokens } = composition, id = crypto.randomUUID();
  const headers: Record<string, string> = { 'content-type': 'application/json', 'x-request-id': id };
  try {
    const prefix = override === undefined ? caller : account.hashes.get(await digest(override));
    const hash = await requestHash(tokens); signal.throwIfAborted();
    // No awaits from here to commit. Racing tasks see both counters and the replay snapshot together.
    activeKey(account, prefix); rollMonth(account);
    if (billingPaused(account.status)) throw new ApiError(402, `billing_${account.status}`);
    if (key.length < 8 || key.length > 128 || !validTokens(tokens)) throw new ApiError(422, 'validation_error');
    const claim = account.replays.get(key);
    if (claim && claim.expires > Date.now()) {
      if (claim.hash !== hash) throw new ApiError(422, 'idempotency_key_reuse');
      return { status: 200, headers: { ...headers, 'idempotency-replayed': 'true' }, body: claim.response };
    }
    const total = tokens.input_tokens + tokens.output_tokens, usage = account.usage;
    const retry = String(Math.ceil((Date.parse(utcPeriod().period_end) - Date.now()) / 1000));
    if (usage.api_calls_used + 1 > usage.api_calls_limit) throw new ApiError(429, 'quota_calls_exceeded', retry);
    if (usage.tokens_used + total > usage.tokens_limit) throw new ApiError(429, 'quota_tokens_exceeded', retry);
    const cost = roundedCost(tokens, rates); usage.api_calls_used++; usage.tokens_used += total; account.costMicroUsd += cost;
    const response = { request_id: id, total_tokens: total, cost_micro_usd: cost, usage: { ...usage } };
    account.rows.unshift({ id: crypto.randomUUID(), request_id: id, tenant_id: account.id, api_key_prefix: prefix!, idempotency_key: key,
      ...rates, ...tokens, requested_at: nowIso(), endpoint, call_count: 1, total_tokens: total, cost_micro_usd: cost, status: 'succeeded' });
    account.statement.usage_cost_micro_usd += cost; account.statement.ledger_cost_micro_usd += cost;
    account.replays.set(key, { hash, response, expires: Date.now() + 86400_000 });
    return { status: 200, headers, body: response };
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    if (error.retryAfter) headers['retry-after'] = error.retryAfter;
    const message = error.code === 'idempotency_key_reuse' ? 'Idempotency key was used for a different request' : errorMessage(error);
    return { status: error.status, headers, body: { error: { code: error.code, message, request_id: id } } };
  }
}
export async function simulateMock(key: string, idempotencyKey: string, signal: AbortSignal) {
  const exchange = await mockExchange(await mockAccount(key, signal), { key: idempotencyKey, tokens: sampleTokens }, key.slice(4, 12), undefined, signal);
  if ('error' in exchange.body) throw new ApiError(exchange.status, exchange.body.error.code, exchange.headers['retry-after']);
  return exchange.body;
}
