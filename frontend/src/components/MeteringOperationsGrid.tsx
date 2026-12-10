import { useEffect, useMemo, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { Activity, ArrowRight, Bell, CalendarDays, Check, CreditCard, Filter, Layers3, LoaderCircle, MoreHorizontal, Plus, RotateCcw, Search, ShieldCheck, Terminal, X } from 'lucide-react';
import { ApiError, errorMessage } from '../api/contracts';
import type { LedgerEntry } from '../api/overview';
import { dollars, integer, planName } from '../api/overview';
import { useTenantWorkspace } from './TenantWorkspaceContext';
import { useRequest } from './ui';
import './metering-operations.css';

type Attempt = { key: string; tokens: { input_tokens: number; output_tokens: number } };
type FilterName = 'All' | 'Succeeded (200)' | 'Replayed' | 'Active Quota' | 'Blocked (429/402)';
const filters: FilterName[] = ['All', 'Succeeded (200)', 'Replayed', 'Active Quota', 'Blocked (429/402)'];

export function MeteringOperationsGrid({ mock = false, onCommandHub }: { mock?: boolean; onCommandHub: () => void }) {
  const context = useTenantWorkspace();
  const { report, connection } = context;
  const [filter, setFilter] = useState<FilterName>('Active Quota');
  const [query, setQuery] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [selection, setSelection] = useState<string | null>(null);
  const [older, setOlder] = useState<LedgerEntry[]>([]);
  const [cursor, setCursor] = useState(report.history.next_cursor);
  const [notice, setNotice] = useState('');
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [lastStatus, setLastStatus] = useState('');
  const sessionAttempts = useRef(new Map<string, Attempt>());
  const pending = useRef<Attempt | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const { busy, run } = useRequest();
  const reduced = useReducedMotion();
  const signature = report.history.items.map((row) => row.id).join(',');
  const currentSignature = useRef(signature); currentSignature.current = signature;
  useEffect(() => { setOlder([]); setCursor(report.history.next_cursor); }, [signature, report.history.next_cursor]);
  useEffect(() => { sessionAttempts.current.clear(); pending.current = null; setSelection(null); setOlder([]); setUncertain(false); setRefreshFailed(false); setLastStatus(''); }, [connection]);
  const rows = useMemo(() => [...new Map([...report.history.items, ...older].map((row) => [row.id, row])).values()], [report.history.items, older]);
  const displayed = rows.filter((row) => (filter !== 'Active Quota' || row.requested_at.slice(0, 10) >= report.usage.period_start && row.requested_at.slice(0, 10) < report.usage.period_end) && (filter !== 'Succeeded (200)' || row.status === 'succeeded') && row.request_id.toLowerCase().includes(query.trim().toLowerCase()));
  const selected = displayed.find((row) => row.request_id === selection) ?? displayed[0];
  const replayable = selected ? sessionAttempts.current.has(selected.request_id) : false;
  const disabled = busy || context.writesPaused || refreshFailed;

  function selectFilter(value: FilterName) {
    if (value === 'Replayed' || value === 'Blocked (429/402)') {
      setNotice(value === 'Replayed' ? 'Replay attempts do not create separate ledger rows. History does not expose replay metadata. Use Replay Key for a request created in this grid session.' : '402/429 rejections are structured logs, not usage_records. This history API cannot list or count them.'); return;
    }
    setFilter(value);
  }
  async function synchronize(signal: AbortSignal) {
    try { await context.syncUsage(signal); if (!signal.aborted) setRefreshFailed(false); }
    catch (error) { if (!signal.aborted) { setRefreshFailed(true); setNotice('Usage reports could not refresh. Retry reports only; accepted writes must not be submitted again.'); context.onError(error); } }
  }
  function fire(replay = false) {
    if (disabled) return;
    const saved = selected && sessionAttempts.current.get(selected.request_id);
    if (replay && !saved) { setNotice('Historical Idempotency-Key values are not exposed. Replay is available only for a request generated in this grid session.'); return; }
    const attempt = pending.current ?? (replay ? saved! : { key: crypto.randomUUID(), tokens: { input_tokens: 120, output_tokens: 380 } });
    pending.current = attempt;
    setNotice(''); setLastStatus('Sending…');
    void run(async (signal) => {
      try {
        const result = await connection.execute(attempt.key, attempt.tokens, signal);
        signal.throwIfAborted();
        sessionAttempts.current.set(result.call.request_id, attempt); pending.current = null; setUncertain(false);
        setSelection(result.call.request_id); setFilter('Active Quota'); setQuery('');
        setLastStatus(result.replayed ? '200 REPLAYED · no new usage' : '200 OK · metered');
        setNotice(`${integer(result.call.cost_micro_usd)} µ$ (${dollars(result.call.cost_micro_usd)})${result.replayed ? ' is the original recorded cost, not a new charge.' : ' recorded for 500 tokens.'}`);
      } catch (error) {
        signal.throwIfAborted();
        const unknown = !(error instanceof ApiError) || error.status >= 500;
        pending.current = unknown ? attempt : null; setUncertain(unknown);
        setLastStatus(error instanceof ApiError ? `${error.status} ${error.code}` : 'Outcome unknown');
        setNotice(`${errorMessage(error)}${error instanceof ApiError && error.retryAfter ? ` Retry-After: ${error.retryAfter}s.` : ''}${unknown ? ' Keep this grid open and retry the same retained key/payload.' : ''}`);
        if (error instanceof ApiError && error.status === 401) { context.onError(error); return; }
      }
      await synchronize(signal);
    }, context.onError);
  }
  function upgrade() {
    if (disabled || uncertain) return;
    void run(async (signal) => {
      const url = await connection.upgrade(signal); signal.throwIfAborted();
      if (url) { const target = new URL(url); if (target.protocol !== 'https:') throw new Error('Invalid Checkout URL'); window.location.assign(target.href); }
      else setNotice('Mock Checkout: no Stripe session or payment was created. Your plan is unchanged.');
    }, (error) => { setNotice(errorMessage(error)); context.onError(error); });
  }
  function more() {
    if (!cursor || busy) return;
    const version = signature;
    void run(async (signal) => {
      const page = await connection.history(cursor, signal);
      if (!signal.aborted && currentSignature.current === version) { setOlder((previous) => [...previous, ...page.items]); setCursor(page.next_cursor); }
    }, context.onError);
  }
  const offer = report.proOffer;
  const alert = () => setNotice(`Subscription: ${report.subscription.status}. Calls: ${integer(report.usage.api_calls_used)}/${integer(report.usage.api_calls_limit)}. Webhook delivery logs are not exposed by this API; inspect signed event deliveries through Stripe CLI/Dashboard.`);
  const jumps = [['Onboarding', '#/'], ['Overview', '#/dashboard'], ['Operations Grid', '#/playground'], ['Ledger', '#/ledger'], ['API Keys', '#/keys'], ['Billing', '#/billing']];
  const shortId = (row: LedgerEntry) => `#REQ-${row.request_id.slice(0, 6).toUpperCase()}`;
  return <section className="ops-workspace"><header className="ops-topbar"><a className="ops-brand" href="#/dashboard"><Layers3 size={23} /><strong>UME <span>// Ops</span></strong></a><nav aria-label="Operations tenant journey">{jumps.map(([name, href], i) => <a key={name} href={href} aria-current={i === 2 ? 'page' : undefined} title={i === 0 ? 'Onboarding disconnects the workspace' : name}>{name}</a>)}</nav><div className="ops-utilities"><button aria-label="Search operations requests" onClick={() => { setShowFilters(true); window.setTimeout(() => search.current?.focus(), 0); }}><Search size={16} /></button><button aria-label="Webhook and quota information" onClick={alert}><Bell size={16} /></button><span className="ops-tenant"><i />{connection.workspace.name}<small>{planName(report.subscription.plan)} Tier</small></span></div></header>
    <div className="ops-body"><section className="ops-heading"><div><h1>Metered Requests</h1><span className="ops-counter">{integer(report.usage.api_calls_used)} / {integer(report.usage.api_calls_limit)}</span></div><div className="ops-filter-tabs" role="group" aria-label="Operations request filters">{filters.map((name) => <button key={name} aria-pressed={name === filter} onClick={() => selectFilter(name)}>{name === filter && <motion.span layoutId="opsFilterPill" transition={{ type: 'spring', stiffness: 380, damping: 32 }} />}<b>{name}</b></button>)}</div><div className="ops-heading-tools"><button aria-label="Current UTC period" onClick={() => setNotice(`UTC month: ${report.usage.period_start} → ${report.usage.period_end}, end exclusive. Active Quota filters loaded rows to this period.`)}><CalendarDays size={16} /></button><button aria-label="Toggle request filters" aria-expanded={showFilters} onClick={() => setShowFilters(!showFilters)}><Filter size={16} /></button></div></section>
      {showFilters && <div className="ops-search"><Search size={14} /><input ref={search} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search loaded request IDs…" aria-label="Search loaded operations IDs" /><span>{displayed.length} shown / {rows.length} loaded</span></div>}
      {notice && <div className="ops-notice" role="status">{notice}<button aria-label="Dismiss operations notice" onClick={() => setNotice('')}><X size={14} /></button></div>}
      <div className="ops-split"><div className="ops-grid-column"><div className="ops-request-grid">{displayed.map((row, i) => <motion.button key={row.id} className={`ops-request-card ${selected?.request_id === row.request_id ? 'selected' : ''}`} aria-label={`Inspect ${row.request_id}`} aria-pressed={selected?.request_id === row.request_id} onClick={() => setSelection(row.request_id)} initial={{ opacity: 0, y: reduced ? 0 : 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .18, delay: reduced ? 0 : Math.min(i, 5) * .025 }}><header><code>{shortId(row)}</code><span className="ops-route-track"><i /><b /><i /></span><span><Activity size={10} />{integer(row.total_tokens)} TOK</span></header><dl><div><dt>Endpoint</dt><dd>POST {row.endpoint}</dd></div><div><dt>Key Prefix</dt><dd className="ops-unavailable">Not reported</dd></div><div><dt>Exact Cost</dt><dd>{integer(row.cost_micro_usd)} µ$<small>{dollars(row.cost_micro_usd)}</small></dd></div></dl><footer><time dateTime={row.requested_at}>UTC · {row.requested_at.slice(11, 19)}Z<small>{row.requested_at.slice(0, 10)}</small></time><span className={`ops-status ${row.status === 'succeeded' ? 'success' : 'failed'}`}><i />{row.status === 'succeeded' ? 'Succeeded' : 'Failed'}</span></footer></motion.button>)}
        {offer && report.subscription.plan === 'free' && <motion.article className="ops-upgrade-card" initial={{ opacity: 0 }} animate={{ opacity: 1 }}><div><span>MORE ROOM TO BUILD</span><h2>Upgrade to<br />Pro</h2><p>{integer(offer.monthly_call_limit)} calls &amp; {integer(offer.monthly_token_limit)} tokens per UTC month. {dollars(offer.base_price_micro_usd, true)} / month flat fee.</p><button disabled={disabled || uncertain} onClick={upgrade}>Go Pro via Stripe <ArrowRight size={12} /></button><small>{mock ? 'Mock preview · no payment' : 'Hosted Checkout · test mode'}</small></div><div className="ops-isometric" aria-hidden="true"><div className="ops-stack back" /><div className="ops-stack middle" /><div className="ops-stack front"><Layers3 size={38} /><i /><i /><i /></div><div className="ops-stack-tile"><CreditCard size={22} /></div></div></motion.article>}
      </div>{!displayed.length && <div className="ops-empty"><Search size={25} /><h2>No matching loaded requests</h2><p>Change the filter or simulate your first call. Blocked/replay attempts are not separate ledger entries.</p></div>}<div className="ops-grid-footer"><span>{displayed.length} shown · {rows.length} loaded{cursor ? ' · more available' : ''}<br />History rows are committed usage—not all HTTP attempts.</span>{cursor && <button disabled={busy} onClick={more}>{busy ? 'Loading…' : 'Load older requests'}<ArrowRight size={12} /></button>}</div></div>
        <aside className="ops-inspector"><div><header><h2>Request Inspector</h2><button aria-label="Inspector data limitations" onClick={() => setNotice('History does not expose per-row key prefixes, idempotency keys, replay flags or historical pricing snapshots. Token cost allocation and rounding drift cannot be proven from these records.')}><MoreHorizontal size={17} /></button></header><label className="ops-select-label">Request ID<select aria-label="Selected operations request" value={selected?.request_id ?? ''} onChange={(e) => setSelection(e.target.value)}>{!displayed.length && <option value="">No request selected</option>}{displayed.map((row) => <option key={row.id} value={row.request_id}>{shortId(row)} · {row.request_id}</option>)}</select></label><div className="ops-metadata"><div><span>Method</span><strong>{selected ? 'POST /v1' : '—'}</strong></div><div><span>Idempotency</span><strong>{replayable ? 'Session key saved' : 'Not reported'}</strong></div><div><span>Status</span><strong>{selected?.status ?? '—'}</strong></div></div>
          <div className="ops-line-items"><div><span>IN-TOKENS</span><strong>{selected ? integer(selected.input_tokens) : '—'} <small>tokens</small></strong><small>{report.pricing ? `${integer(report.pricing.input_rate_micro_per_million)} µ$/1M now` : 'Current rate unavailable'}</small></div><div><span>OUT-TOKENS</span><strong>{selected ? integer(selected.output_tokens) : '—'} <small>tokens</small></strong><small>{report.pricing ? `${integer(report.pricing.output_rate_micro_per_million)} µ$/1M now` : 'Current rate unavailable'}</small></div><div><span>LEDGER COST</span><strong>{selected ? `${integer(selected.cost_micro_usd)} µ$` : '—'}</strong><small>Combined half-up once · recorded value</small></div><div><span>CALL-QUOTA</span><strong>{integer(report.usage.api_calls_used)} / {integer(report.usage.api_calls_limit)}</strong><small>{integer(Math.max(0, report.usage.api_calls_limit - report.usage.api_calls_used))} left · current UTC month</small></div></div><p className="ops-inspector-note">Input/output costs are not allocated by this API. Current rates are informational, not historical pricing proof. Only requests created here retain a replay key in memory.</p>{selected && <code className="ops-full-id">{selected.request_id}</code>}
        </div><div className="ops-inspector-bottom"><div className="ops-totals"><div><span>Calls Used</span><strong>{integer(report.usage.api_calls_used)}</strong><small>/ {integer(report.usage.api_calls_limit)}</small></div><div><span>Tokens Used</span><strong>{integer(report.usage.tokens_used)}</strong><small>/ {integer(report.usage.tokens_limit)}</small></div><div><span>Audit Cost</span><strong>{dollars(report.billing.usage_cost_micro_usd)}</strong><small>{integer(report.billing.usage_cost_micro_usd)} µ$</small></div></div>{lastStatus && <p className="ops-last-status" role="status">{lastStatus.startsWith('200') ? <Check size={12} /> : <Activity size={12} />}{lastStatus}</p>}<div className="ops-secondary-actions"><button disabled={disabled || uncertain || !replayable} onClick={() => fire(true)} title={replayable ? 'Replay the exact key and payload saved in this grid session' : 'History does not expose Idempotency-Key; create a request here first'}><RotateCcw size={12} />Replay Key</button><a href="#/billing"><CreditCard size={12} />Stripe Billing</a></div><button className="ops-primary" disabled={disabled} onClick={() => fire()}>{busy ? <LoaderCircle size={14} className="spinner" /> : <Plus size={14} />}{uncertain ? 'Retry Same Key & Payload' : 'Simulate Metered Call'}</button><small className="ops-call-hint">120 input + 380 output · one call per new key. Actual price comes from the server.</small>{refreshFailed && <button className="ops-refresh-only" disabled={busy} onClick={() => void run(synchronize, context.onError)}>Refresh reports only · no write</button>}<button className="ops-command-link" onClick={onCommandHub}><Terminal size={12} />Open command launcher <ArrowRight size={12} /></button></div>
        </aside></div><footer className="ops-footer"><ShieldCheck size={12} />{mock ? 'Isolated mock workspace' : 'Tenant-scoped live reports'} · Integer micro-dollars · Usage cost is audit-only · New request updates are shared across workspace screens</footer>
    </div>
  </section>;
}
