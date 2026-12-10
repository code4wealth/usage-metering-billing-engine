import { checkout, request, simulate } from './client';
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
  const profile = await request<{ tenant_id: string; name: string }>('/tenants/me', signal, { headers });
  if (expected && profile.tenant_id !== expected.id) throw new ApiError(403, 'wrong_workspace');
  const workspace = { id: profile.tenant_id, name: profile.name, rootPrefix: expected?.rootPrefix };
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
        request<{ code: string; base_price_micro_usd: number }[]>('/plans', signal),
      ]);
      const plan = plans.find((p) => p.code === subscription.plan);
      if (!plan || !Array.isArray(usage.last_seven_days)) throw new ApiError(200, 'unexpected_response');
      return { usage, subscription, billing, monthlyPrice: plan.base_price_micro_usd, history: recent,
        keys: keys.map(({ id, prefix, label, status }) => ({ id, prefix, label, status })) };
    },
    simulate: (attempt, signal) => simulate('live', key, attempt, signal),
    upgrade: (signal) => checkout('live', key, workspace.id, signal),
  };
}
