export type ApiMode = 'mock' | 'live';
export type Step = 1 | 2 | 3;
export type TenantDetails = { name: string; email: string };
export type FieldErrors = Partial<Record<keyof TenantDetails, string>>;
export type Registration = { tenant_id: string; api_key: string; plan: 'free'; note: string };
export type Usage = {
  api_calls_used: number; api_calls_limit: number;
  tokens_used: number; tokens_limit: number;
};
export type MeteredCall = { request_id: string; total_tokens: number; cost_micro_usd: number; usage: Usage };
export type UsageSnapshot = { usage: Usage; costMicroUsd: number };

export const freeAllowance: Readonly<Usage> = {
  api_calls_used: 0, api_calls_limit: 1_000, tokens_used: 0, tokens_limit: 100_000,
};
export const openingSnapshot: UsageSnapshot = { usage: freeAllowance, costMicroUsd: 0 };
export const sampleTokens = { input_tokens: 120, output_tokens: 380 } as const;
export const keyFormat = /^ume_[a-z0-9]{8}_[\w-]{43}$/;
export const sampleTenant: TenantDetails = { name: 'Acme Labs', email: 'dev@acme.example' };

export function validateTenant({ name, email }: TenantDetails): FieldErrors {
  const errors: FieldErrors = {};
  if (!name.trim() || [...name.trim()].length > 100 || name.includes('\0')) {
    errors.name = 'Enter a tenant name between 1 and 100 characters.';
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email.trim())) {
    errors.email = 'Enter a full work email, such as dev@acme.example.';
  }
  return errors;
}

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, readonly retryAfter: string | null = null) {
    super(code);
  }
}

export function errorMessage(error: unknown) {
  if (error instanceof DOMException && error.name === 'TimeoutError') {
    return 'Request timed out. Verify FastAPI and PostgreSQL are running and retry.';
  }
  if (error instanceof TypeError) {
    return 'Cannot reach the API backend. Ensure FastAPI is running on port 8000 (or Docker Compose is up) and try again.';
  }
  if (error instanceof ApiError) {
    if (error.status === 401) return 'That API key was not accepted. Check your saved key.';
    if (error.code === 'rate_limited') {
      return /^\d+$/.test(error.retryAfter ?? '')
        ? `Too many requests. Try again in ${error.retryAfter} seconds.`
        : 'Too many requests. Please wait a minute and try again.';
    }
    if (error.code === 'wrong_workspace') return 'Use a saved key from the workspace you just created.';
    if (error.code === 'email_taken') return 'That work email is already registered to another tenant.';
    if (error.code === 'validation_error') return 'Submitted fields or query parameters failed validation.';
    if (error.code === 'idempotency_key_reuse') return 'This Idempotency-Key was already used with a different token payload.';
    if (error.code === 'already_subscribed') return 'This workspace already has a Pro subscription.';
    if (error.code === 'not_found') return 'The requested resource was not found in this workspace.';
    if (error.code === 'quota_tokens_exceeded') return 'This request would exceed your monthly token allowance.';
    if (error.code === 'quota_calls_exceeded') return 'This workspace has reached its monthly API call limit.';
    if (error.status === 402) return 'Resolve the subscription payment before metering another call.';
    if (error.status === 502 || error.status === 503 || error.status === 504 || error.code === 'unavailable') {
      return 'Backend API or PostgreSQL is temporarily unavailable. Wait a moment and retry.';
    }
    if (error.status >= 500) return 'Server encountered an internal error. Check API logs for details.';
  }
  return 'Could not complete the request. Check the API connection and try again.';
}
