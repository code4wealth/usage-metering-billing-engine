import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Activity, ArrowDownToLine, ArrowRight, Bell, Check, ChevronRight, Clock3, CreditCard, Gauge, KeyRound, Layers3, ListFilter, MoreVertical, Search, Settings, ShieldCheck, ShieldX, Terminal, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { LedgerEntry } from '../api/overview';
import { dollars, integer, planName } from '../api/overview';
import { useTenantWorkspace } from './TenantWorkspaceContext';
import { useRequest } from './ui';
import './telemetry-audit.css';
import { ledgerInspection } from '../api/bentoAnalytics';

const navigation: { name: string; href: string; icon: LucideIcon }[] = [
  { name: 'Onboarding / Key', href: '#/', icon: KeyRound },
  { name: 'Overview', href: '#/dashboard', icon: Gauge },
  { name: 'API Simulator', href: '#/playground', icon: Terminal },
  { name: 'Usage & Audit Log', href: '#/ledger', icon: Activity },
  { name: 'API Keys', href: '#/keys', icon: ShieldCheck },
  { name: 'Plans & Billing', href: '#/billing', icon: CreditCard },
  { name: 'Settings', href: '#/settings', icon: Settings },
];

function Sparkline({ values }: { values: number[] }) {
  const max = Math.max(...values, 1);
  const points = values.map((n, i) => `${i * 14},${30 - n / max * 26}`).join(' ');
  return <svg className="audit-spark" viewBox="0 0 84 34" role="img" aria-label="Accepted calls over the last seven UTC days"><polyline points={points} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" /></svg>;
}

function ProofDrawer({ row, onClose }: { row: LedgerEntry; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const node = dialog.current!;
    const overflow = document.body.style.overflow;
    node.showModal(); document.body.style.overflow = 'hidden';
    return () => { node.close(); document.body.style.overflow = overflow; previous?.focus(); };
  }, []);
  return <dialog ref={dialog} className="audit-drawer" aria-labelledby="audit-proof-title" onCancel={(event) => { event.preventDefault(); onClose(); }} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="audit-drawer-content"><header><span className="audit-eyebrow"><ShieldCheck size={15} />LEDGER INSPECTION</span><button aria-label="Close audit proof" onClick={onClose}><X size={19} /></button></header>
      <h2 id="audit-proof-title">Micro-dollar audit proof</h2><p>A committed usage record, returned by your tenant-scoped history API.</p>
      <div className="audit-proof-total"><span>Recorded cost</span><strong>{integer(row.cost_micro_usd)} µ$</strong><code>{dollars(row.cost_micro_usd)}</code></div>
      <dl>{[['Request ID', row.request_id], ['Record ID', row.id], ['Endpoint', `POST ${row.endpoint}`], ['Input tokens', integer(row.input_tokens)], ['Output tokens', integer(row.output_tokens)], ['Total tokens', integer(row.total_tokens)], ['Call count', String(row.call_count)], ['Outcome', row.status], ['Timestamp · UTC', new Date(row.requested_at).toISOString()]].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      <div className="audit-proof-note"><ShieldCheck size={18} /><p>{integer(row.input_tokens)} + {integer(row.output_tokens)} = {integer(row.total_tokens)} tokens. Money is stored as integer micro-dollars; 1 USD = 1,000,000 µ$. Usage cost is informational, not an additional charge.</p></div>
      <p>Historical pricing rates, key prefix, latency and replay metadata are not returned by this API. Exact rate-based recomputation is unavailable; current plan rates must not be substituted for historical rates.</p>
      <button className="audit-pill audit-dark" onClick={onClose}>Done <Check size={14} /></button>
    </div>
  </dialog>;
}

export function TelemetryAuditLogView() {
  const { report, connection, onError } = useTenantWorkspace();
  const [older, setOlder] = useState<LedgerEntry[]>([]);
  const [cursor, setCursor] = useState(report.history.next_cursor);
  const [query, setQuery] = useState('');
  const [endpoint, setEndpoint] = useState('all');
  const [status, setStatus] = useState<string>(() => ledgerInspection(window.location.hash));
  useEffect(() => {
    const apply = () => { setStatus(ledgerInspection(window.location.hash)); document.querySelector('.audit-log')?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }); };
    apply(); window.addEventListener('hashchange', apply);
    return () => window.removeEventListener('hashchange', apply);
  }, []);
  const [period, setPeriod] = useState('month');
  const [selected, setSelected] = useState<LedgerEntry | null>(null);
  const [notice, setNotice] = useState('');
  const search = useRef<HTMLInputElement>(null);
  const { busy, run } = useRequest();
  const reduced = useReducedMotion();
  // Reset the pagination chain if a new first page arrives after a meter/refresh.
  const firstSignature = report.history.items.map((row) => row.id).join(',');
  const latestSignature = useRef(firstSignature);
  latestSignature.current = firstSignature;
  useEffect(() => { setOlder([]); setCursor(report.history.next_cursor); }, [firstSignature, report.history.next_cursor]);
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); search.current?.focus(); }
    }
    document.addEventListener('keydown', shortcut);
    return () => document.removeEventListener('keydown', shortcut);
  }, []);
  const all = useMemo(() => [...new Map([...report.history.items, ...older].map((row) => [row.id, row])).values()], [report.history.items, older]);
  const filtered = all.filter((row) => {
    const date = row.requested_at.slice(0, 10);
    return row.request_id.toLowerCase().includes(query.trim().toLowerCase()) && (endpoint === 'all' || endpoint === row.endpoint) && (status === 'all' || status === row.status) && (period === 'all' || date >= report.usage.period_start && date < report.usage.period_end);
  });
  function more() {
    if (!cursor) return;
    const signature = firstSignature;
    void run(async (signal) => {
      const next = await connection.history(cursor, signal);
      if (!signal.aborted && latestSignature.current === signature) { setOlder((rows) => [...rows, ...next.items]); setCursor(next.next_cursor); }
    }, onError);
  }
  function download() {
    const payload = { scope: 'filtered loaded records only', tenant_id: connection.workspace.id, exported_at: new Date().toISOString(), filters: { query, endpoint, status, period }, items: filtered };
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'usage-ledger-loaded.json'; anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setNotice(`Exported ${filtered.length} filtered, loaded records. This is not a full-ledger export.`);
  }
  const values = report.usage.last_seven_days.map((day) => day.calls);
  const kpis: { label: string; value: string; detail: string; badge: string; icon: LucideIcon; tone: string; chart?: boolean }[] = [
    { label: 'Accepted requests', value: integer(report.usage.api_calls_used), detail: `/ ${integer(report.usage.api_calls_limit)} monthly call limit`, badge: 'Current UTC month', icon: Activity, tone: 'mint', chart: true },
    { label: 'Metered tokens', value: integer(report.usage.tokens_used), detail: `/ ${integer(report.usage.tokens_limit)} token allowance`, badge: 'Committed usage only', icon: Layers3, tone: 'mint' },
    { label: 'Blocked · 429 / 402', value: '—', detail: 'Structured logs · not usage records', badge: 'Not reported by API', icon: ShieldX, tone: 'rose' },
    { label: 'Idempotent replays', value: '—', detail: 'Retries do not add ledger entries', badge: 'Count unavailable', icon: ShieldCheck, tone: 'amber' },
  ];
  return <div className="audit-frame"><div className="audit-workspace">
    <aside className="audit-rail"><a href="#/dashboard" className="audit-logo" aria-label="UME overview"><Layers3 size={22} /></a><nav aria-label="Linear tenant workflow">{navigation.map(({ name, href, icon: Icon }) => <a key={name} href={href} aria-label={name} title={href === '#/' ? 'Return to onboarding (disconnects the workspace)' : name} aria-current={href === '#/ledger' ? 'page' : undefined}><Icon size={19} /></a>)}</nav><span className="audit-rail-bottom" title="Tenant-scoped reports"><LockIcon /></span></aside>
    <div className="audit-main"><header className="audit-topbar"><div className="audit-breadcrumb"><a href="#/dashboard">Dashboard</a><ChevronRight size={13} /><span>Usage &amp; Audit Log</span></div><button className="audit-top-search" onClick={() => search.current?.focus()}><Search size={14} />Search ledger<kbd>⌘ K</kbd></button><div className="audit-utilities"><button className="audit-pill" onClick={() => { setPeriod('month'); search.current?.focus(); }}><Clock3 size={13} />Current UTC Month</button><button className="audit-pill" onClick={download}><ArrowDownToLine size={14} />Download</button><button className="audit-bell" aria-label="Notification availability" onClick={() => setNotice('Notifications are not connected. Billing and metering errors appear in the workspace.') }><Bell size={17} /></button><span className="audit-tenant"><i />{connection.workspace.name} · {planName(report.subscription.plan)} Tier</span></div></header>
    <motion.div initial={{ opacity: 0, y: reduced ? 0 : 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .2 }}>
      <section className="audit-title"><div><span className="audit-eyebrow">OBSERVABILITY / TENANT LEDGER</span><h1>Usage &amp; Audit Log</h1><p>Committed metered requests, quota impact, and exact micro-dollar cost.</p></div><div className="audit-title-actions"><a className="audit-pill" href="#/dashboard">Quota Breakdown <ArrowRight size={14} /></a><button className="audit-pill audit-dark" onClick={download}><ArrowDownToLine size={14} />Export Ledger</button></div></section>
      <section className="audit-kpis" aria-label="Usage telemetry">{kpis.map(({ label, value, detail, badge, icon: Icon, tone, chart }, i) => <motion.article key={label} className="audit-kpi" initial={{ opacity: 0, y: reduced ? 0 : 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: reduced ? 0 : i * .04 }}><div className="audit-kpi-top"><span><Icon size={17} /></span>{chart && <Sparkline values={values} />}</div><h2>{label}</h2><strong>{value}</strong><p>{detail}</p><span className={`audit-badge ${tone}`}>{badge}</span></motion.article>)}</section>
      <section className="audit-log"><header className="audit-log-header"><div><h2>Request ledger <span className="audit-badge">APPEND-ONLY</span></h2><p>{integer(filtered.length)} shown · {integer(all.length)} records loaded{cursor ? ' · more available' : ''}</p></div><span className="audit-data-note"><i />Tenant-scoped · UTC timestamps</span></header>
        <div className="audit-filters"><label className="audit-search"><Search size={15} /><input ref={search} aria-label="Search loaded request IDs" placeholder="Search loaded request IDs…" value={query} onChange={(e) => setQuery(e.target.value)} /><kbd>⌘ K</kbd></label><label><span className="sr-only">Endpoint filter</span><select value={endpoint} onChange={(e) => setEndpoint(e.target.value)}><option value="all">All Endpoints</option>{[...new Set(all.map((row) => row.endpoint))].map((path) => <option key={path}>{path}</option>)}</select></label><label><span className="sr-only">Status filter</span><select value={status} onChange={(e) => setStatus(e.target.value)}><option value="all">All Statuses</option><option value="succeeded">Succeeded</option><option value="failed">Failed</option><option value="429">429 · not recorded</option><option value="replayed">Replayed · not recorded</option></select></label><label><span className="sr-only">UTC period filter</span><select value={period} onChange={(e) => setPeriod(e.target.value)}><option value="month">Current UTC Month</option><option value="all">All Loaded Periods</option></select></label></div>
        <p className="audit-filter-note"><ListFilter size={12} />Filters and export apply to loaded rows. Blocked requests and replay attempts do not create separate ledger records. {(status === '429' || status === 'replayed') && <strong>This inspection has no records: attempt telemetry is not exposed by the ledger API.</strong>}</p>
        <div className="audit-table-scroll"><table className="audit-table"><thead><tr>{['Request ID & Endpoint', 'Token Split', 'Key Prefix', 'Cost (µ$)', 'Outcome Status', 'Timestamp (UTC)', 'Actions'].map((title) => <th key={title}>{title}</th>)}</tr></thead><tbody><AnimatePresence initial={false}>{filtered.map((row) => <motion.tr key={row.id} layout={!reduced} initial={{ opacity: 0, y: reduced ? 0 : -5 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: reduced ? 0 : .18 }}><td><button className="audit-request" title={row.request_id} onClick={() => setSelected(row)}>{row.request_id.slice(0, 12)}…</button><small>POST {row.endpoint}</small></td><td><code>{integer(row.input_tokens)} in · {integer(row.output_tokens)} out</code><small>{integer(row.total_tokens)} total tokens</small></td><td><span className="audit-unavailable" title="History API does not expose key prefixes">Not reported</span></td><td><code>{integer(row.cost_micro_usd)} µ$</code><small>{dollars(row.cost_micro_usd)}</small></td><td><span className={`audit-badge ${row.status === 'succeeded' ? 'mint' : 'rose'}`}><i />{row.status === 'succeeded' ? 'Succeeded' : 'Failed'}</span></td><td><code>{new Date(row.requested_at).toISOString().slice(11, 19)}Z</code><small>{row.requested_at.slice(0, 10)}</small></td><td><button className="audit-row-action" aria-label={`Inspect request ${row.request_id}`} onClick={() => setSelected(row)}><MoreVertical size={17} /></button></td></motion.tr>)}</AnimatePresence></tbody></table></div>
        {!filtered.length && <div className="audit-empty"><Search size={24} /><h3>No matching loaded requests</h3><p>Change the filters, load older records, or send a request in the simulator.</p><a href="#/playground">Open simulator <ArrowRight size={14} /></a></div>}
        <footer className="audit-log-footer"><span>UTC month: {report.usage.period_start} → {report.usage.period_end} (exclusive)</span>{cursor && <button className="audit-pill" disabled={busy} onClick={more}>{busy ? 'Loading…' : 'Load older requests'}</button>}</footer>
      </section>
      <p className="audit-footnote"><ShieldCheck size={13} />Money stays integer. Tenant scope comes from your verified API key, never the filters.</p>
    </motion.div>
    {notice && <div className="audit-notice" role="status">{notice}<button aria-label="Dismiss notice" onClick={() => setNotice('')}><X size={15} /></button></div>}
    </div>
    {selected && <ProofDrawer row={selected} onClose={() => setSelected(null)} />}
  </div></div>;
}
function LockIcon() { return <ShieldCheck size={19} />; }
