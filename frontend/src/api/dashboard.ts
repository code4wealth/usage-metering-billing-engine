import { checkout, request, simulate, executeMetered, withTimeout } from './client';
import { ApiError } from './contracts';
import type { ApiMode } from './contracts';
import { mockConnection } from './dashboardMock';
import { mockAccount } from './mock';
import type { BillingSummary, DashboardConnection, HistoryPage, PeriodUsage, PublicKey, Subscription, Workspace } from './overview';

export async function connectWorkspace(mode: ApiMode, key: string, expected: Workspace | null, signal: AbortSignal): Promise<DashboardConnection> {
  const headers = { 'X-API-Key': key };
  if (mode === 'mock') {
    const account = await mockAccount(key, signal);
    if (expected && account.id !== expected.id) throw new ApiError(403, 'wrong_workspace');
    return mockConnection(account);
  }
  const profile = await request<{ tenant_id: string; name: string; email?: string; created_at?: string }>('/tenants/me', signal, { headers });
  if (expected && profile.tenant_id !== expected.id) throw new ApiError(403, 'wrong_workspace');
  const workspace: Workspace = {
    id: profile.tenant_id, name: profile.name, email: profile.email,
    createdAt: profile.created_at, rootPrefix: expected?.rootPrefix,
  };
  const history = (cursor: string, signal: AbortSignal) => {
    const query = new URLSearchParams({ limit: '5' });
    if (cursor) query.set('cursor', cursor);
    return request<HistoryPage>(`/usage/history?${query}`, signal, { headers });
  };
  return {
    workspace, keyPrefix: key.slice(4, 12), history,
    async report(signal) {
      const [usage, subscription, billing, keys, recent, plans] = await Promise.all([
        request<PeriodUsage>('/usage?overview=true', signal, { headers }),
        request<Subscription>('/subscriptions/current', signal, { headers }),
        request<BillingSummary>('/billing/summary', signal, { headers }),
        request<PublicKey[]>('/api-keys', signal, { headers }), history('', signal),
        request<{ code: string; base_price_micro_usd: number; input_rate_micro_per_million: number; output_rate_micro_per_million: number; monthly_call_limit: number; monthly_token_limit: number }[]>('/plans', signal),
      ]);
      const plan = plans.find((p) => p.code === subscription.plan);
      if (!plan || !Array.isArray(usage.last_seven_days)) throw new ApiError(200, 'unexpected_response');
      const pro = plans.find((p) => p.code === 'pro');
      const proOffer = pro && [pro.base_price_micro_usd, pro.monthly_call_limit, pro.monthly_token_limit].every(Number.isSafeInteger) ? pro : undefined;
      const pricing = Number.isSafeInteger(plan.input_rate_micro_per_million) && Number.isSafeInteger(plan.output_rate_micro_per_million) ? { input_rate_micro_per_million: plan.input_rate_micro_per_million, output_rate_micro_per_million: plan.output_rate_micro_per_million } : undefined;
      return { pricing, proOffer, plans, usage, subscription, billing, monthlyPrice: plan.base_price_micro_usd, history: recent,
        keys: keys.map(({ id, prefix, label, status }) => ({ id, prefix, label, status })) };
    },
    execute: (attempt, tokens, signal) => executeMetered(key, attempt, tokens, signal),
    createKey: (label, signal) => request<PublicKey & { api_key: string }>('/api-keys', signal, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ label }) }, 201),
    async revokeKey(keyId, signal) {
      const timed = withTimeout(signal);
      try {
        const response = await fetch(`/api/api-keys/${encodeURIComponent(keyId)}`, {
          method: 'DELETE', signal: timed.signal, cache: 'no-store', credentials: 'omit', redirect: 'error', headers,
        });
        if (response.status === 204) return;
        const data = await response.json().catch(() => null);
        throw new ApiError(response.status, data?.error?.code ?? 'unexpected_response', response.headers.get('Retry-After'));
      } finally {
        timed.cleanup();
      }
    },
    async updateProfile(patch, signal) {
      const updated = await request<{ tenant_id: string; name: string; email: string; created_at?: string }>('/tenants/me', signal, {
        method: 'PATCH', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(patch),
      });
      workspace.name = updated.name;
      workspace.email = updated.email;
      if (updated.created_at) workspace.createdAt = updated.created_at;
      return { name: updated.name, email: updated.email };
    },
    simulate: (attempt, signal) => simulate('live', key, attempt, signal),
    upgrade: (signal) => checkout('live', key, workspace.id, signal),
  };
}
