import { useEffect, useRef } from 'react';
import { Search } from 'lucide-react';
import { integer } from '../api/overview';

export type LedgerFilters = { range: string; start: string; end: string; prefix: string; status: string; limit: number };
export function LedgerFilterBar({ value, change, counts }: { value: LedgerFilters; change: (value: LedgerFilters) => void; counts: Record<string, number> }) {
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const shortcut = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && !document.querySelector('dialog[open]')) { e.preventDefault(); search.current?.focus(); } };
    window.addEventListener('keydown', shortcut); return () => window.removeEventListener('keydown', shortcut);
  }, []);
  const update = (patch: Partial<LedgerFilters>) => change({ ...value, ...patch });
  return <div className="ledger-filters"><label className="work-field">UTC range<select value={value.range} onChange={(e) => update({ range: e.target.value })}>
    <option value="month">Current UTC month</option><option value="24h">Last 24 hours</option><option value="7d">Last 7 days</option><option value="custom">Custom dates</option></select></label>
    <label className="work-field search-field">Request ID or idempotency-key prefix<span><Search size={14} /><input ref={search} type="search" maxLength={128} value={value.prefix} placeholder="Search by prefix" onChange={(e) => update({ prefix: e.target.value })} /><kbd>⌘K</kbd></span></label>
    <label className="work-field">Status<select value={value.status} onChange={(e) => update({ status: e.target.value })}><option value="">All ({integer(Object.values(counts).reduce((a, b) => a + b, 0))})</option>
      {['succeeded', 'failed'].map((s) => <option key={s} value={s}>{s} ({integer(counts[s] ?? 0)})</option>)}</select></label>
    <label className="work-field">Page size<select value={value.limit} onChange={(e) => update({ limit: Number(e.target.value) })}>{[20, 50, 100].map((n) => <option key={n}>{n}</option>)}</select></label>
    {value.range === 'custom' && <div className="date-fields"><label className="work-field">From (UTC)<input type="date" value={value.start} onChange={(e) => update({ start: e.target.value })} /></label>
      <label className="work-field">Through (UTC)<input type="date" value={value.end} onChange={(e) => update({ end: e.target.value })} /></label></div>}</div>;
}
