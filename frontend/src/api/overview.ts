import type { MeteredCall, Usage } from './contracts';

export type Workspace = { id: string; name: string; email?: string; createdAt?: string; rootPrefix?: string };
export type DailyUsage = { day: string; calls: number; input_tokens: number; output_tokens: number; cost_micro_usd: number };
export type PeriodUsage = Usage & {
  period_start: string; period_end: string; input_tokens: number; output_tokens: number;
  last_seven_days: DailyUsage[]; rate_limit_per_minute: number;
};
export type Subscription = { plan: string; status: string };
export type BillingSummary = { base_fee_micro_usd: number; usage_cost_micro_usd: number };
export type PublicKey = { id: string; prefix: string; label: string; status: 'active' | 'revoked' };
export type LedgerEntry = {
  id: string; request_id: string; endpoint: string; requested_at: string; call_count: number;
  input_tokens: number; output_tokens: number; total_tokens: number; cost_micro_usd: number; status: string;
};
export type HistoryPage = { items: LedgerEntry[]; next_cursor: string | null };
export type PlanSummary = {
  code: string;
  base_price_micro_usd: number;
  monthly_call_limit: number;
  monthly_token_limit: number;
  input_rate_micro_per_million: number;
  output_rate_micro_per_million: number;
};
export type DashboardReport = {
  usage: PeriodUsage; subscription: Subscription; billing: BillingSummary; monthlyPrice: number;
  keys: PublicKey[]; history: HistoryPage;
  pricing?: { input_rate_micro_per_million: number; output_rate_micro_per_million: number };
  proOffer?: { base_price_micro_usd: number; monthly_call_limit: number; monthly_token_limit: number };
  plans?: PlanSummary[];
};
// Only the mounted workspace holds this connection. Reports and routing state are credential-free.
export interface DashboardConnection {
  workspace: Workspace;
  keyPrefix: string;
  report(signal: AbortSignal): Promise<DashboardReport>;
  history(cursor: string, signal: AbortSignal): Promise<HistoryPage>;
  simulate(attempt: string, signal: AbortSignal): Promise<MeteredCall>;
  execute(attempt: string, tokens: { input_tokens: number; output_tokens: number }, signal: AbortSignal): Promise<{ call: MeteredCall; replayed: boolean }>;
  createKey(label: string, signal: AbortSignal): Promise<PublicKey & { api_key: string }>;
  revokeKey(keyId: string, signal: AbortSignal): Promise<void>;
  updateProfile(patch: { name?: string; email?: string }, signal: AbortSignal): Promise<{ name: string; email: string }>;
  upgrade(signal: AbortSignal): Promise<string | null>;
}

export const previewStates = { healthy: 'Healthy 64%', warning: 'Warning 84%', exhausted: '429 Exhausted', past_due: '402 Past Due' } as const;
export type PreviewState = keyof typeof previewStates;
export const integer = (value: number) => value.toLocaleString('en-US');
export const percent = (used: number, limit: number) => limit > 0 ? 100 * used / limit : 100;
export const percentLabel = (value: number) => `${(Math.floor((value + 1e-10) * 10) / 10).toLocaleString('en-US')}%`;
export const quotaTone = (value: number) => value >= 100 ? 'exhausted' : value >= 80 ? 'warning' : 'healthy';
export const planName = (code: string) => code === 'pro' ? 'Pro' : 'Free';
export const billingPaused = (status: string) => status === 'past_due' || status === 'unpaid';

export function dollars(micro: number, base = false) {
  const fraction = String(micro % 1_000_000).padStart(6, '0');
  return `$${integer(Math.trunc(micro / 1_000_000))}.${base && fraction.endsWith('0000') ? fraction.slice(0, 2) : fraction}`;
}

export function utcPeriod(now = new Date()) {
  const boundary = (offset: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1)).toISOString().slice(0, 10);
  return { period_start: boundary(0), period_end: boundary(1) };
}

export function resetClock(end: string, now: number) {
  const seconds = Math.max(0, Math.ceil((Date.parse(`${end}T00:00:00Z`) - now) / 1000));
  const pad = (n: number) => String(n).padStart(2, '0');
  const short = `${Math.floor(seconds / 86400)}d ${pad(Math.floor(seconds / 3600) % 24)}h`;
  return { short, full: `${short} ${pad(Math.floor(seconds / 60) % 60)}m ${pad(seconds % 60)}s` };
}

export function maskedPrefix(prefix: string) {
  // A malformed response must never turn a secret into a label or tooltip.
  return /^[a-z0-9]{8}$/.test(prefix) ? `ume_${prefix}_••••••••` : 'Prefix unavailable';
}
