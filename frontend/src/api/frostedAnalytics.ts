import { integer, planName } from './overview';
import type { LedgerEntry } from './overview';

export type FrostedFilter = 'all' | 'succeeded' | 'replayed' | 'blocked';

export interface EphemeralSessionEvent {
  id: string;
  requestId: string;
  endpoint: string;
  detail: string;
  requestedAt: string;
  keyPrefix: string | null;
  statusKind: 'replayed' | '429' | '402';
  label: string;
}

export interface FrostedRequestRow {
  id: string;
  requestId: string;
  shortId: string;
  keyPrefix: string | null;
  endpoint: string;
  detail: string;
  requestedAt: string;
  status: string;
  tone: 'blue' | 'amber' | 'rose';
  sessionOnly: boolean;
  ledgerEntry?: LedgerEntry;
}

function trimZero(value: number): string {
  return Number.isInteger(value) ? String(value) : String(value);
}

/** Format token counts compactly without ever rounding upward past a limit. */
export function compactTokens(value: number): string {
  if (!Number.isFinite(value) || value < 0) return '0';
  if (value >= 1_000_000) return `${trimZero(Math.floor(value / 100_000) / 10)}M`;
  if (value >= 1_000) return `${trimZero(Math.floor(value / 100) / 10)}K`;
  return integer(Math.trunc(value));
}

export function utcBillingSubtitle(periodStart: string, plan: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(periodStart)) {
    const parsed = new Date(`${periodStart}T00:00:00Z`);
    if (!Number.isNaN(parsed.getTime())) {
      const monthYear = parsed.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
      return `UTC Billing Period — ${monthYear} (${planName(plan)} Tier)`;
    }
  }
  return `UTC Billing Period — ${periodStart} (${planName(plan)} Tier)`;
}

export function shortRequestCode(requestId: string): string {
  const clean = requestId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 4).toUpperCase();
  return `#REQ-${clean || '0000'}`;
}

export function safeKeyPrefixLabel(prefix: string | null | undefined): string | null {
  return prefix && /^[a-z0-9]{8}$/.test(prefix) ? `ume_${prefix.slice(0, 4)}` : null;
}

export function relativeUtcAge(isoTimestamp: string, nowMs = Date.now()): string {
  const parsed = Date.parse(isoTimestamp);
  if (Number.isNaN(parsed)) return isoTimestamp.slice(0, 10);
  const diffSeconds = Math.max(0, Math.floor((nowMs - parsed) / 1000));
  if (diffSeconds < 60) return 'Just now';
  const mins = Math.floor(diffSeconds / 60);
  if (mins < 60) return `${mins} ${mins === 1 ? 'min' : 'mins'} ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} ${hrs === 1 ? 'hr' : 'hrs'} ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days} ${days === 1 ? 'day' : 'days'} ago`;
  return isoTimestamp.slice(0, 10);
}

export function filterFrostedRequests(
  historyItems: LedgerEntry[],
  options: {
    filter: FrostedFilter;
    query: string;
    sessionPrefixes: ReadonlyMap<string, string>;
    sessionEvents: readonly EphemeralSessionEvent[];
  },
): FrostedRequestRow[] {
  const needle = options.query.trim().toLowerCase();
  const matches = (fields: Array<string | null | undefined>) =>
    !needle || fields.some((value) => value?.toLowerCase().includes(needle));

  if (options.filter === 'replayed' || options.filter === 'blocked') {
    return options.sessionEvents
      .filter((event) => options.filter === 'replayed' ? event.statusKind === 'replayed' : event.statusKind !== 'replayed')
      .map((event): FrostedRequestRow => ({
        id: event.id,
        requestId: event.requestId,
        shortId: shortRequestCode(event.requestId),
        keyPrefix: safeKeyPrefixLabel(event.keyPrefix),
        endpoint: event.endpoint,
        detail: event.detail,
        requestedAt: event.requestedAt,
        status: event.label,
        tone: event.statusKind === 'replayed' ? 'amber' : 'rose',
        sessionOnly: true,
      }))
      .filter((row) => matches([row.requestId, row.shortId, row.endpoint, row.status, row.keyPrefix, row.detail]));
  }

  return historyItems
    .filter((entry) => options.filter === 'all' || entry.status === 'succeeded')
    .map((entry): FrostedRequestRow => {
      const prefix = safeKeyPrefixLabel(options.sessionPrefixes.get(entry.request_id));
      const statusLabel = entry.status === 'succeeded' ? 'Succeeded' : 'Failed';
      return {
        id: entry.id,
        requestId: entry.request_id,
        shortId: shortRequestCode(entry.request_id),
        keyPrefix: prefix,
        endpoint: `POST ${entry.endpoint}`,
        detail: `${integer(entry.input_tokens)} in · ${integer(entry.output_tokens)} out · ${integer(entry.cost_micro_usd)} µ$`,
        requestedAt: entry.requested_at,
        status: statusLabel,
        tone: entry.status === 'succeeded' ? 'blue' : 'rose',
        sessionOnly: false,
        ledgerEntry: entry,
      };
    })
    .filter((row) => matches([row.requestId, row.shortId, row.endpoint, row.status, row.keyPrefix, row.detail]));
}
