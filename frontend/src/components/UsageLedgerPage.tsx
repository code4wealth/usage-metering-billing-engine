import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, Download } from 'lucide-react';
import { ApiError, errorMessage } from '../api/contracts';
import { integer } from '../api/overview';
import { downloadFile } from '../api/workspace';
import type { AuditEntry, AuditPage, AuditQuery } from '../api/workspace';
import { useTenantWorkspace } from './TenantWorkspaceContext';
import { AuditProofDrawer } from './AuditProofDrawer';
import { LedgerFilterBar } from './LedgerFilterBar';
import type { LedgerFilters } from './LedgerFilterBar';
import { LedgerHeatmapStrip } from './LedgerHeatmapStrip';
import { UsageLedgerTable } from './UsageLedgerTable';
import { PanelTitle } from './WorkspaceControls';

function makeQuery(f: LedgerFilters, start: string, end: string): AuditQuery | null {
  let from = Date.parse(start), to = Date.parse(end);
  if (f.range === 'custom') { from = Date.parse(f.start); to = Date.parse(f.end) + 86400_000; }
  if (f.range === '24h' || f.range === '7d') { to = Date.now() + 1; from = to - (f.range === '7d' ? 7 : 1) * 86400_000; }
  if (!Number.isFinite(from) || !Number.isFinite(to) || from >= to) return null;
  return { from: new Date(from).toISOString(), to: new Date(to).toISOString(), prefix: f.prefix, status: f.status, limit: f.limit };
}
const columns: (keyof AuditEntry)[] = ['id', 'request_id', 'requested_at', 'endpoint', 'call_count', 'input_tokens', 'output_tokens', 'total_tokens', 'cost_micro_usd', 'status', 'tenant_id', 'api_key_prefix', 'idempotency_key', 'input_rate_micro_per_million', 'output_rate_micro_per_million'];
function csv(rows: AuditEntry[]) {
  const quote = (v: unknown) => { const s = String(v ?? ''); return `"${(/^[\s]*[=+@-]/.test(s) ? "'" : '') + s.replaceAll('"', '""')}"`; };
  return [columns.join(','), ...rows.map((row) => columns.map((k) => quote(row[k])).join(','))].join('\r\n');
}
export function UsageLedgerPage() {
  const { client, report, fail } = useTenantWorkspace(), { period_start, period_end } = report.usage;
  const [filters, setFilters] = useState<LedgerFilters>({ range: 'month', start: period_start, end: new Date().toISOString().slice(0, 10), prefix: '', status: '', limit: 20 });
  const [page, setPage] = useState<AuditPage | null>(null), [row, setRow] = useState<AuditEntry | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const query = useMemo(() => makeQuery(filters, period_start, period_end), [filters, report, period_start, period_end]);
  const controller = useRef<AbortController | null>(null), failure = useRef(fail); failure.current = fail;
  function onError(reason: unknown) { if (reason instanceof ApiError && reason.status === 401) failure.current(reason); else setError(errorMessage(reason)); }
  useEffect(() => {
    const c = new AbortController(); controller.current = c; setPage(null); setError(''); setBusy(!!query);
    const timer = setTimeout(() => { if (query) void client.audit(query, null, c.signal).then((p) => { if (!c.signal.aborted) setPage(p); })
      .catch((e) => { if (!c.signal.aborted) onError(e); }).finally(() => { if (!c.signal.aborted) setBusy(false); }); }, filters.prefix ? 160 : 0);
    return () => { clearTimeout(timer); c.abort(); };
  }, [client, query, filters.prefix]);
  async function loadOrExport(format?: 'csv' | 'json') {
    if (!page || !query || busy || !controller.current) return;
    const { signal } = controller.current; setBusy(true); setError('');
    try {
      if (!format && page.next_cursor) {
        const next = await client.audit(query, page.next_cursor, signal); signal.throwIfAborted(); setPage({ ...next, items: [...page.items, ...next.items] });
      } else if (format) {
        let items = page.items.slice(), cursor = page.next_cursor;
        while (cursor) { const next = await client.audit({ ...query, limit: 100 }, cursor, signal); signal.throwIfAborted(); items = items.concat(next.items); cursor = next.next_cursor; }
        downloadFile(`usage-${query.from.slice(0, 10)}.${format}`, format === 'json' ? JSON.stringify(items, null, 2) : csv(items), format === 'json' ? 'application/json' : 'text/csv;charset=utf-8');
      }
    } catch (e) { if (!signal.aborted) onError(e); } finally { if (!signal.aborted) setBusy(false); }
  }
  const counts = page?.counts ?? {}, total = filters.status ? counts[filters.status] ?? 0 : Object.values(counts).reduce((a, b) => a + b, 0);
  return <div className="work-page"><LedgerHeatmapStrip report={report} selectDay={(day) => setFilters({ ...filters, range: 'custom', start: day, end: day })} />
    <section className="dash-card"><PanelTitle title="Usage records" detail="Newest first. Replayed and rejected requests add no rows."><div className="inline-actions">{(['json', 'csv'] as const).map((f) => <button key={f} disabled={!page || busy} onClick={() => void loadOrExport(f)}><Download size={14} />Export {f.toUpperCase()}</button>)}</div></PanelTitle>
      <LedgerFilterBar value={filters} change={setFilters} counts={counts} />{error && <p className="inline-error" role="alert">{error}</p>}
      {page?.items.length ? <UsageLedgerTable rows={page.items} inspect={setRow} /> : <p className="empty-line">{!query ? 'Choose a valid UTC date range.' : busy ? 'Reading ledger…' : error ? 'Refresh reports to retry the ledger read.' : 'No records match these filters.'}</p>}
      <footer className="table-foot"><span>{integer(page?.items.length ?? 0)} loaded / {integer(total)} matching</span>{page?.next_cursor && <button className="dash-button secondary" disabled={busy} onClick={() => void loadOrExport()}>Load older requests <ArrowDown size={14} /></button>}</footer></section>
    {row && <AuditProofDrawer row={row} close={() => setRow(null)} />}</div>;
}
