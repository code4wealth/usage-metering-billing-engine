import { ApiError } from './contracts';

export type PipelineStep = { title: string; description: string; contract: string; output: string; invariant: string };
export type NodeState = 'idle' | 'running' | 'passed' | 'stopped' | 'skipped' | 'unknown';
export const meteringSteps: PipelineStep[] = [
  { title: 'X-API-Key Authentication', description: 'SHA-256 hash lookup by prefix + constant-time digest verification. Per-key rate limiting follows authentication.', contract: 'tenant_id comes from the verified key, never the request body.', output: 'Credential / 401 invalid_api_key', invariant: 'I2 · I3' },
  { title: 'Subscription Billing Gate', description: 'Read the current subscription before metering; recheck eligibility under the tenant lock inside the write transaction.', contract: "past_due / unpaid → 402 on metered endpoints only", output: 'Eligible / 402 billing_past_due or billing_unpaid', invariant: 'I6 · I9' },
  { title: 'Idempotency Key Claim', description: 'A unique tenant/key claim shares the usage transaction. Concurrent duplicates wait, then replay the committed snapshot.', contract: 'INSERT ... ON CONFLICT (tenant_id, idem_key) DO NOTHING', output: 'New owner / 200 replay / 422 key reuse', invariant: 'I5' },
  { title: 'Atomic Quota UPDATE', description: 'One conditional UPDATE reserves call and token quotas together. A denied reservation rolls back the usage transaction.', contract: 'UPDATE usage_counters ... WHERE calls + 1 <= :limit AND tokens + :tokens <= :limit RETURNING ...', output: 'Reserved / 429 with Retry-After', invariant: 'I4 · I10' },
  { title: 'Append Ledger & µ$ Cost', description: 'Price using integer half-up rounding once; append usage and complete the replay snapshot in the same transaction.', contract: '(input × input_rate + output × output_rate + 500000) // 1000000', output: 'Committed usage + response snapshot', invariant: 'I1 · I5 · I7' },
];
export const webhookSteps: PipelineStep[] = [
  { title: 'Verify Raw Signature', description: 'Verify Stripe-Signature against the exact raw request bytes before trusting the event.', contract: 'stripe.Webhook.construct_event(raw, signature, secret)', output: 'Verified event / 400 invalid_signature', invariant: 'I8 · I11' },
  { title: 'Durable Event Inbox', description: 'Persist the provider event with a unique event ID. A finished duplicate is acknowledged without repeating effects.', contract: 'UNIQUE (provider, event_id)', output: 'Stored / already finished', invariant: 'I8' },
  { title: 'Fetch Provider State', description: 'Reconcile authoritative subscription state and payment receipts. Network calls occur outside the database transaction.', contract: 'Stripe SDK through asyncio.to_thread', output: 'Authoritative snapshot / delivery retry', invariant: 'I6 · I8' },
  { title: 'Tenant-Bound Reconciliation', description: 'Lock the inbox/tenant, recheck bindings and apply state-based monotonic transitions. Unknown event kinds are ignored safely.', contract: 'No subscription reactivation from stale or foreign events', output: 'Processed / ignored / failed for retry', invariant: 'I3 · I8' },
  { title: 'Mirror Actual Receipts', description: 'Handled invoice events preserve provider invoices and their actual payments beneath the UTC monthly statement.', contract: 'Keep actual provider payment allocations; no usage overage charge', output: '200 acknowledgement after handling', invariant: 'I1 · I8 · I13' },
];

/** These are response-derived illustrations, not measured server execution spans. */
export function responseNodeStates(replayed: boolean, error?: unknown): NodeState[] {
  if (!error) return replayed ? ['passed', 'passed', 'passed', 'skipped', 'skipped'] : ['passed', 'passed', 'passed', 'passed', 'passed'];
  if (!(error instanceof ApiError)) return Array<NodeState>(5).fill('unknown');
  const stage = error.status === 401 || error.code === 'rate_limited' ? 0
    : error.status === 402 ? 1
    : error.status === 422 && error.code === 'idempotency_key_reuse' ? 2
    : error.status === 429 && error.code.startsWith('quota_') ? 3 : -1;
  return Array.from({ length: 5 }, (_, i): NodeState => stage < 0 ? 'unknown' : i < stage ? 'passed' : i === stage ? 'stopped' : 'skipped');
}

export function previewNodeStates(failedAt: number): NodeState[] {
  return Array.from({ length: 5 }, (_, i) => i < failedAt ? 'passed' : i === failedAt ? 'stopped' : 'skipped');
}
