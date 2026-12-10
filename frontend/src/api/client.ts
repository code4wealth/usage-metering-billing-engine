import { ApiError, keyFormat, sampleTokens } from './contracts';
import type { ApiMode, MeteredCall, Registration, TenantDetails, Usage, UsageSnapshot } from './contracts';
import { mockAccount, registerMock, simulateMock } from './mock';

const apiBase = '/api';
export const simulateUrl = `${window.location.origin}${apiBase}/v1/usage/simulate`;

export async function request<T>(path: string, signal: AbortSignal, options: RequestInit = {}, expected = 200): Promise<T> {
  const response = await fetch(`${apiBase}${path}`, {
    ...options, signal, cache: 'no-store', credentials: 'omit', redirect: 'error',
  });
  const data = await response.json().catch(() => null);
  if (response.status !== expected || data == null) {
    throw new ApiError(response.status, data?.error?.code ?? 'unexpected_response', response.headers.get('Retry-After'));
  }
  return data as T;
}

export async function register(mode: ApiMode, details: TenantDetails, signal: AbortSignal): Promise<Registration> {
  if (mode === 'mock') return registerMock(details, signal);
  const result = await request<Registration>('/tenants', signal, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(details),
  }, 201);
  if (result.plan !== 'free' || typeof result.tenant_id !== 'string' || typeof result.note !== 'string'
      || !keyFormat.test(result.api_key)) throw new ApiError(201, 'unexpected_response');
  return result;
}

export async function verifyWorkspace(mode: ApiMode, key: string, tenantId: string, signal: AbortSignal) {
  const id = mode === 'mock' ? (await mockAccount(key, signal)).id
    : (await request<{ tenant_id: string }>('/tenants/me', signal, { headers: { 'X-API-Key': key } })).tenant_id;
  if (id !== tenantId) throw new ApiError(403, 'wrong_workspace');
}

export async function checkout(mode: ApiMode, key: string, tenantId: string, signal: AbortSignal): Promise<string | null> {
  // The reveal was discarded. Verify that the newly supplied key belongs to this workspace.
  await verifyWorkspace(mode, key, tenantId, signal);
  if (mode === 'mock') return null;
  const { checkout_url } = await request<{ checkout_url: string }>('/subscriptions', signal, {
    method: 'POST', headers: { 'X-API-Key': key, 'Content-Type': 'application/json' }, body: JSON.stringify({ plan: 'pro' }),
  }, 201);
  const url = new URL(checkout_url);
  if (url.protocol !== 'https:') throw new ApiError(201, 'invalid_checkout_url');
  return url.href;
}

export async function currentSnapshot(mode: ApiMode, key: string, signal: AbortSignal): Promise<UsageSnapshot> {
  if (mode === 'mock') {
    const account = await mockAccount(key, signal);
    return { usage: { ...account.usage }, costMicroUsd: account.costMicroUsd };
  }
  const headers = { 'X-API-Key': key };
  const [usage, summary] = await Promise.all([
    request<Usage>('/usage', signal, { headers }),
    request<{ usage_cost_micro_usd: number }>('/billing/summary', signal, { headers }),
  ]);
  return { usage, costMicroUsd: summary.usage_cost_micro_usd };
}

export async function simulate(mode: ApiMode, key: string, idempotencyKey: string, signal: AbortSignal) {
  if (mode === 'mock') return simulateMock(key, idempotencyKey, signal);
  return request<MeteredCall>('/v1/usage/simulate', signal, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-API-Key': key, 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify(sampleTokens),
  });
}

/** Preserve the provider's replay header; never infer a replay from a 200 body. */
export async function executeMetered(key: string, attempt: string, tokens: { input_tokens: number; output_tokens: number }, signal: AbortSignal): Promise<{ call: MeteredCall; replayed: boolean }> {
  const response = await fetch(`${apiBase}/v1/usage/simulate`, {
    method: 'POST', signal, cache: 'no-store', credentials: 'omit', redirect: 'error',
    headers: { 'X-API-Key': key, 'Idempotency-Key': attempt, 'Content-Type': 'application/json' },
    body: JSON.stringify(tokens),
  });
  const data = await response.json().catch(() => null);
  if (response.status !== 200 || !data) throw new ApiError(response.status, data?.error?.code ?? 'unexpected_response', response.headers.get('Retry-After'));
  return { call: data as MeteredCall, replayed: response.headers.get('Idempotency-Replayed') === 'true' };
}
