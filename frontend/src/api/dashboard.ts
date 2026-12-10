import { checkout, request } from './client';
import { ApiError, keyFormat } from './contracts';
import type { ApiMode } from './contracts';
import { mockConnection } from './dashboardMock';
import { mockAccount } from './mock';
import type { BillingSummary, DashboardConnection, HistoryPage, PeriodUsage, PublicKey, Subscription, Workspace } from './overview';
import { endpoint } from './workspace';
import type { AuditPage, Exchange, IssuedKey, Plan, Profile, Statement } from './workspace';

export async function connectWorkspace(mode: ApiMode, key: string, expected: Workspace | null, signal: AbortSignal): Promise<DashboardConnection> {
  if (mode === 'mock') {
    const account = await mockAccount(key, signal);
    if (expected && account.id !== expected.id) throw new ApiError(403, 'wrong_workspace');
    return mockConnection(account, key.slice(4, 12));
  }
  const headers = { 'X-API-Key': key };
  const get = <T>(path: string, signal: AbortSignal) => request<T>(path, signal, { headers });
  const json = (method: string, data: unknown) => ({ method, headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
  const profile = await get<Profile>('/tenants/me', signal);
  if (expected && profile.tenant_id !== expected.id) throw new ApiError(403, 'wrong_workspace');
  const workspace = { id: profile.tenant_id, name: profile.name, rootPrefix: expected?.rootPrefix };
  return {
    workspace, keyPrefix: key.slice(4, 12),
    async report(signal) {
      const [usage, subscription, billing, keys, history, plans, profile] = await Promise.all([
        get<PeriodUsage>('/usage?overview=true', signal), get<Subscription>('/subscriptions/current', signal), get<BillingSummary>('/billing/summary', signal),
        get<PublicKey[]>('/api-keys?details=true', signal), get<HistoryPage>('/usage/history?limit=5&audit=true', signal), request<Plan[]>('/plans', signal), get<Profile>('/tenants/me', signal),
      ]);
      const plan = plans.find((p) => p.code === subscription.plan);
      if (!plan || !Array.isArray(usage.last_seven_days)) throw new ApiError(200, 'unexpected_response');
      return { usage, subscription, billing, keys, history, monthlyPrice: plan.base_price_micro_usd, plans, profile };
    },
    audit(query, cursor, signal) {
      const params = new URLSearchParams({ from: query.from, to: query.to, limit: String(query.limit), audit: 'true' });
      if (query.prefix) params.set('prefix', query.prefix); if (query.status) params.set('status', query.status); if (cursor) params.set('cursor', cursor);
      return get<AuditPage>(`/usage/history?${params}`, signal);
    },
    async checkCredential(credential, signal) {
      if (credential === key || !keyFormat.test(credential)) return;
      try {
        const owner = await request<Profile>('/tenants/me', signal, { headers: { 'X-API-Key': credential } });
        if (owner.tenant_id !== workspace.id) throw new ApiError(403, 'wrong_workspace');
      } catch (error) {
        // Invalid and revoked keys still go through the metering endpoint for their actual 401.
        if (!(error instanceof ApiError && error.status === 401)) throw error;
      }
    },
    async send({ tokens, key: attempt }, override, signal) {
      const response = await fetch(`/api${endpoint}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-API-Key': override ?? key, 'Idempotency-Key': attempt },
        body: JSON.stringify(tokens), credentials: 'omit', cache: 'no-store', redirect: 'error', signal });
      const body: Exchange['body'] = await response.json();
      if (response.status === 200 ? !('usage' in body) : !('error' in body)) throw new ApiError(response.status, 'unexpected_response');
      return { status: response.status, body, headers: Object.fromEntries(response.headers) };
    },
    createKey: (label, signal) => request<IssuedKey>('/api-keys', signal, json('POST', { label }), 201),
    revokeKey: (id, signal) => request<void>(`/api-keys/${encodeURIComponent(id)}`, signal, { headers, method: 'DELETE' }, 204),
    updateProfile: (changes, signal) => request<Profile>('/tenants/me', signal, json('PATCH', changes)),
    invoices: (signal) => get<Statement[]>('/billing/invoices', signal),
    upgrade: (signal) => checkout('live', key, workspace.id, signal),
    async portal(signal) {
      const { portal_url } = await request<{ portal_url: string }>('/billing/portal', signal, { headers, method: 'POST' }, 201);
      const url = new URL(portal_url); if (url.protocol !== 'https:') throw new ApiError(201, 'invalid_portal_url'); return url.href;
    },
  };
}
