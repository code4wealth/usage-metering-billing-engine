import type { MeteredCall, TenantDetails } from './contracts';
import type { LedgerEntry, PublicKey } from './overview';

export const endpoint = '/v1/usage/simulate';
export type Tokens = { input_tokens: number; output_tokens: number };
export type Rates = { input_rate_micro_per_million: number; output_rate_micro_per_million: number };
export type Plan = Rates & { code: string; monthly_call_limit: number; monthly_token_limit: number; base_price_micro_usd: number };
export type Profile = TenantDetails & { tenant_id: string; created_at: string };
export type IssuedKey = Pick<PublicKey, 'id' | 'prefix' | 'label' | 'status'> & { api_key: string };
export type AuditEntry = LedgerEntry & { tenant_id: string; api_key_prefix: string; idempotency_key: string | null;
  input_rate_micro_per_million: number | null; output_rate_micro_per_million: number | null };
export type AuditQuery = { from: string; to: string; prefix: string; status: string; limit: number };
export type AuditPage = { items: AuditEntry[]; next_cursor: string | null; counts: Record<string, number> };
export type Receipt = { id: string; stripe_invoice_id: string; status: string; amount_due_micro_usd: number; amount_paid_micro_usd: number };
export type Payment = { id: string; provider_invoice_id: string | null; amount_micro_usd: number; status: string; paid_at: string | null };
export type Statement = { id: string | null; period_start: string; period_end: string; plan: string; status: string; legacy_total: boolean;
  usage_cost_micro_usd: number; ledger_cost_micro_usd: number; base_fee_micro_usd: number; total_micro_usd: number; receipts: Receipt[]; payments: Payment[] };
export const webhookTypes = ['checkout.session.completed', 'invoice.paid', 'invoice.payment_failed', 'customer.subscription.deleted'] as const;
export type WebhookType = typeof webhookTypes[number];
export type ErrorBody = { error: { code: string; message: string; request_id: string } };
export type Exchange = { status: number; headers: Record<string, string>; body: MeteredCall | ErrorBody };
export type Run = Exchange & { id: string; at: string; latency: number; key: string; tokens: Tokens; credential: string };
export type Composition = { key: string; tokens: Tokens };

export function roundedCost(tokens: Tokens, rates: Rates) {
  const numerator = BigInt(tokens.input_tokens) * BigInt(rates.input_rate_micro_per_million)
    + BigInt(tokens.output_tokens) * BigInt(rates.output_rate_micro_per_million);
  return Number((numerator + 500_000n) / 1_000_000n);
}

export const validTokens = (t: Tokens) => [t.input_tokens, t.output_tokens].every((n) => Number.isInteger(n) && n >= 0 && n <= 1_000_000)
  && t.input_tokens + t.output_tokens > 0;
export const replayed = (x: Exchange) => x.headers['idempotency-replayed'] === 'true';
export const wrote = (x: Exchange) => x.status === 200 && !replayed(x);
export const utcStamp = (value: string) => new Date(value).toISOString().replace('T', ' ').slice(0, 19);

export function downloadFile(name: string, body: string, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([body], { type }));
  const link = document.createElement('a'); link.href = url; link.download = name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
