export type BackendHealthStatus = 'checking' | 'ready' | 'db_unavailable' | 'offline';

export interface BackendHealth {
  status: BackendHealthStatus;
  label: string;
  detail: string;
}

export function classifyHealthResponse(status: number, body: unknown): BackendHealth {
  const data = (typeof body === 'object' && body !== null ? body : {}) as { status?: string; database?: string };
  if (status === 200 && data.status === 'ready' && data.database === 'ok') {
    return {
      status: 'ready',
      label: 'Live API & PostgreSQL ready',
      detail: 'Connected to FastAPI (/health/ready) and PostgreSQL 16.',
    };
  }
  if (status === 503 && data.status === 'unavailable') {
    const dbState = data.database === 'not_configured' ? 'not configured' : 'unreachable';
    return {
      status: 'db_unavailable',
      label: `Database ${dbState} (503)`,
      detail: 'FastAPI is running, but PostgreSQL cannot be reached. Start metering-db and check DATABASE_URL.',
    };
  }
  return {
    status: 'offline',
    label: 'Backend API unreachable',
    detail: 'Start FastAPI/Docker Compose on port 8000 or switch API mode to Mock API for offline preview.',
  };
}

export async function probeBackendHealth(signal: AbortSignal): Promise<BackendHealth> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(new DOMException('Health check timed out', 'TimeoutError')), 5_000);
  const onAbort = () => controller.abort(signal.reason);
  if (signal.aborted) {
    globalThis.clearTimeout(timer);
    controller.abort(signal.reason);
  } else {
    signal.addEventListener('abort', onAbort, { once: true });
  }
  try {
    const response = await fetch('/api/health/ready', {
      method: 'GET',
      signal: controller.signal,
      cache: 'no-store',
      credentials: 'omit',
      headers: { Accept: 'application/json' },
    });
    const body = await response.json().catch(() => null);
    return classifyHealthResponse(response.status, body);
  } catch {
    return classifyHealthResponse(0, null);
  } finally {
    globalThis.clearTimeout(timer);
    signal.removeEventListener('abort', onAbort);
  }
}

export type CheckoutNoticeKind = 'success' | 'cancel' | null;

export function parseCheckoutNotice(hash: string, search = ''): CheckoutNoticeKind {
  const queryText = hash.includes('?') ? hash.split('?')[1] : search.startsWith('?') ? search.slice(1) : search;
  if (!queryText) return null;
  const value = new URLSearchParams(queryText).get('checkout');
  if (value === 'success' || value === 'cancel') return value;
  return null;
}

export function checkoutNoticeCopy(kind: CheckoutNoticeKind): string {
  if (kind === 'success') {
    return 'Returned from Stripe Checkout. Plan activation occurs once Stripe delivers the signed webhook; checking your live subscription now.';
  }
  if (kind === 'cancel') {
    return 'Stripe Checkout was cancelled. No charge was taken and your workspace remains on its current plan.';
  }
  return '';
}
