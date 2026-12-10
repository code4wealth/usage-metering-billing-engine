import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Activity, ArrowDownUp, ArrowRight, Bell, Check, ChevronRight, Clock3, Coins, CreditCard, Grid2X2, KeyRound, Layers3, Plus, Settings, ShieldAlert, ShieldCheck, Terminal, X } from 'lucide-react';
import { billingPaused, integer, percent, percentLabel, planName, resetClock } from '../api/overview';
import { exactMicroUsd, monthTokenSeries } from '../api/tokenAnalytics';
import { useTenantWorkspace } from './TenantWorkspaceContext';
import './token-cost-overview.css';

function UtilityDialog({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const node = ref.current!; node.showModal();
    const overflow = document.body.style.overflow; document.body.style.overflow = 'hidden';
    return () => { node.close(); document.body.style.overflow = overflow; previous?.focus(); };
  }, []);
  return <dialog ref={ref} className="token-utility-dialog" aria-labelledby={id} onCancel={(event) => { event.preventDefault(); close(); }} onClick={(event) => { if (event.target === event.currentTarget) close(); }}><header><h2 id={id}>{title}</h2><button aria-label="Close workspace dialog" onClick={close}><X size={18} /></button></header>{children}</dialog>;
}

function TokenChart() {
  const { report } = useTenantWorkspace();
  const { points, opening, consistent } = useMemo(() => monthTokenSeries(report.usage), [report.usage]);
  const [hover, setHover] = useState<number | null>(null);
  const gradientId = useId().replaceAll(':', '');
  const reduced = useReducedMotion();
  const max = Math.max(1, report.usage.tokens_limit, ...points.map((point) => point.cumulative));
  const coords = points.map((point, i) => ({ x: 54 + i * 472 / Math.max(1, points.length - 1), y: 220 - point.cumulative / max * 188 }));
  const line = coords.map((point, i) => {
    if (!i) return `M${point.x},${point.y}`;
    const previous = coords[i - 1], middle = (previous.x + point.x) / 2;
    return `C${middle},${previous.y} ${middle},${point.y} ${point.x},${point.y}`;
  }).join(' ');
  const area = coords.length ? `${line} L${coords.at(-1)!.x},220 L${coords[0].x},220 Z` : '';
  const active = hover !== null && points[hover] ? hover : Math.max(0, points.length - 1);
  const selected = points[active];
  return <article className="token-chart-card token-card"><div className="token-card-heading"><div><p>Current UTC month · reported daily window</p><h2>Tokens usage</h2></div><span className="token-tag"><i />Cumulative</span></div>
    <div className="token-chart-wrapper"><svg viewBox="0 0 550 258" role="group" aria-label="Cumulative month-to-date tokens for reported dates">
      <defs><linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#f43f5e" stopOpacity=".32" /><stop offset="100%" stopColor="#f43f5e" stopOpacity=".015" /></linearGradient></defs>
      {[0, .25, .5, .75, 1].map((ratio) => <g key={ratio}><line x1="54" x2="526" y1={220 - ratio * 188} y2={220 - ratio * 188} stroke="#edf0f4" strokeDasharray="4 5" /><text x="43" y={224 - ratio * 188} textAnchor="end" fill="#9da4b1" fontSize="9">{integer(Math.round(max * ratio))}</text></g>)}
      {!!coords.length && <><motion.path d={area} fill={`url(#${gradientId})`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: reduced ? 0 : .3 }} /><motion.path d={line} fill="none" stroke="#f43f5e" strokeWidth="2.5" strokeLinejoin="round" initial={{ opacity: .4 }} animate={{ opacity: 1 }} transition={{ duration: reduced ? 0 : .25 }} /></>}
      {coords.map((point, i) => <g key={points[i].day}><circle cx={point.x} cy={point.y} r={i === active ? 4 : 2.5} fill="#f43f5e" stroke="white" strokeWidth="2" /><circle cx={point.x} cy={point.y} r="14" fill="transparent" tabIndex={0} role="button" aria-label={`${points[i].day} UTC: ${integer(points[i].cumulative)} cumulative tokens`} onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} onClick={() => setHover(i)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setHover(i); } }} /></g>)}
      {points.length > 0 && <><text x="54" y="245" fill="#959eac" fontSize="9">{points[0].day.slice(5)}</text><text x="526" y="245" textAnchor="end" fill="#959eac" fontSize="9">{points.at(-1)!.day.slice(5)}</text></>}
    </svg></div>
    {selected ? <div className="token-chart-tooltip" aria-live="polite"><span>{selected.day} UTC</span><strong>{integer(selected.cumulative)} tokens</strong><small>+{integer(selected.daily)} that day</small></div> : <p className="token-chart-empty">No daily samples are available.</p>}
    <p className="token-chart-note">{points.length} reported days · opening month balance: {integer(opening)} tokens. Older daily history is not supplied by this endpoint. {!consistent && 'Reported totals are inconsistent; refresh before relying on this chart.'}</p>
  </article>;
}

type SortField = 'input' | 'output' | 'cost' | 'share';

export function TokenCostOverview({ onDeveloper, onBento, onFrosted }: { onDeveloper?: () => void; onBento?: () => void; onFrosted?: () => void }) {
  const { report, connection } = useTenantWorkspace();
  const { usage, subscription, billing, pricing, proOffer } = report;
  const [now, setNow] = useState(Date.now());
  const [utility, setUtility] = useState<'alerts' | 'settings' | null>(null);
  const [notice, setNotice] = useState('');
  const [sort, setSort] = useState<{ field: SortField; direction: 1 | -1 }>({ field: 'input', direction: -1 });
  const reduced = useReducedMotion();
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
  const callsRatio = percent(usage.api_calls_used, usage.api_calls_limit);
  const tokensRatio = percent(usage.tokens_used, usage.tokens_limit);
  const paused = billingPaused(subscription.status);
  const reset = resetClock(usage.period_end, now);
  const alerts = [
    ...(paused ? [`402 billing_${subscription.status}: metered endpoints are paused. Reports remain readable.`] : []),
    ...(callsRatio >= 100 ? ['Monthly call quota exhausted: a new call is rejected with 429.'] : callsRatio >= 80 ? ['Monthly call quota is at or above 80%.'] : []),
    ...(tokensRatio >= 100 ? ['Monthly token quota exhausted: a new call is rejected with 429.'] : tokensRatio >= 80 ? ['Monthly token quota is at or above 80%.'] : []),
  ];
  const guardrail = paused ? 'metering paused for billing' : Math.max(callsRatio, tokensRatio) >= 100 ? 'quota exhausted' : Math.max(callsRatio, tokensRatio) >= 80 ? 'approaching quota limit' : 'within quota';
  const tabs = [
    { title: 'Overview', href: '#/dashboard', icon: Grid2X2 }, { title: 'Simulator', href: '#/playground', icon: Terminal },
    { title: 'Logs', href: '#/ledger', icon: Activity }, { title: 'API Keys', href: '#/keys', icon: KeyRound }, { title: 'Billing & Plans', href: '#/billing', icon: CreditCard },
  ];
  const rows: { id: string; name: string; note: string; input: number | null; output: number | null; cost: number | null; share: number | null }[] = [
    { id: 'input', name: 'Input Tokens', note: pricing ? `${integer(pricing.input_rate_micro_per_million)} µ$ / 1M · current rate` : 'Current rate unavailable', input: usage.input_tokens, output: null, cost: null, share: null },
    { id: 'output', name: 'Output Tokens', note: pricing ? `${integer(pricing.output_rate_micro_per_million)} µ$ / 1M · current rate` : 'Current rate unavailable', input: null, output: usage.output_tokens, cost: null, share: null },
    { id: 'total', name: 'Metered audit total', note: 'Reported ledger aggregate · not an amount due', input: usage.input_tokens, output: usage.output_tokens, cost: billing.usage_cost_micro_usd, share: null },
  ];
  rows.sort((a, b) => {
    const x = a[sort.field], y = b[sort.field];
    if (x === null) return y === null ? a.id.localeCompare(b.id) : 1;
    if (y === null) return -1;
    return (x - y) * sort.direction || a.id.localeCompare(b.id);
  });
  function changeSort(field: SortField) { setSort((previous) => ({ field, direction: previous.field === field && previous.direction === -1 ? 1 : -1 })); }
  return <div className="token-overview-frame"><section className="token-overview">
    <header className="token-topnav"><a href="#/dashboard" className="token-logo" aria-label="UME overview"><Layers3 size={20} /></a><nav aria-label="Token analytics navigation">{tabs.map(({ title, href, icon: Icon }) => <a key={title} href={href} aria-current={href === '#/dashboard' ? 'page' : undefined}>{href === '#/dashboard' && <motion.span layoutId="activeNavPill" className="token-nav-active" transition={{ type: 'spring', stiffness: 380, damping: 32 }} />}<Icon size={13} /><span>{title}</span></a>)}</nav><div className="token-utilities"><button aria-label={`Workspace alerts (${alerts.length})`} onClick={() => setUtility('alerts')}><Bell size={16} />{alerts.length > 0 && <i />}</button><button aria-label="Tenant workspace settings" onClick={() => setUtility('settings')}><Settings size={16} /></button></div></header>
    <div className="token-overview-body"><motion.div initial={{ opacity: 0, y: reduced ? 0 : 7 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .2 }}>
      <section className="token-greeting"><div><span className="token-eyebrow">YOUR WORKSPACE, IN FOCUS</span><h1>Welcome back, {connection.workspace.name}</h1><p>{planName(subscription.plan)} Plan · <span>{integer(usage.tokens_used)} / {integer(usage.tokens_limit)}</span> tokens used this UTC month · {guardrail}</p></div><div className="token-greeting-actions">{onFrosted && <button className="token-dev-link" onClick={onFrosted}>Frosted Workspace</button>}{onBento && <button className="token-dev-link" onClick={onBento}>Bento Analytics</button>}{onDeveloper && <button className="token-dev-link" onClick={onDeveloper}>Developer View</button>}<div className="token-timeframe" role="group" aria-label="Analytics timeframe">{['24h', 'UTC Month', '90d', 'All'].map((range) => <button key={range} aria-pressed={range === 'UTC Month'} onClick={() => setNotice(range === 'UTC Month' ? 'Showing the current UTC month. The chart includes the reported daily window only.' : `${range} analytics are not available from the current reporting API. The current UTC month remains selected.`)}>{range}</button>)}</div><a className="token-simulate" href="#/playground"><Plus size={14} />Simulate Call</a></div></section>
      <AnimatePresence>{notice && <motion.div className="token-notice" role="status" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>{notice}<button aria-label="Dismiss analytics notice" onClick={() => setNotice('')}><X size={14} /></button></motion.div>}</AnimatePresence>
      <section className="token-metrics" aria-label="Monthly usage metrics">{[
        { title: 'Monthly Call Quota', value: integer(usage.api_calls_used), limit: integer(usage.api_calls_limit), badge: `${planName(subscription.plan)} Tier`, detail: `${integer(Math.max(0, usage.api_calls_limit - usage.api_calls_used))} calls remaining before 429`, icon: Activity },
        { title: 'Monthly Token Quota', value: integer(usage.tokens_used), limit: integer(usage.tokens_limit), badge: percentLabel(tokensRatio), detail: `${integer(Math.max(0, usage.tokens_limit - usage.tokens_used))} tokens remaining`, icon: Layers3 },
        { title: 'Metered Audit Total', value: `${integer(billing.usage_cost_micro_usd)} µ$`, badge: 'BIGINT µ$', detail: `Exact USD: ${exactMicroUsd(billing.usage_cost_micro_usd)}`, icon: Coins },
        { title: 'Next UTC Period Reset', value: reset.short, badge: 'UTC', detail: `Resets ${usage.period_end} at 00:00:00Z`, icon: Clock3 },
      ].map(({ title, value, limit, badge, detail, icon: Icon }, i) => <motion.article className="token-metric" key={title} initial={{ opacity: 0, y: reduced ? 0 : 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: reduced ? 0 : i * .035 }}><header><h2>{title}</h2><span className="token-tag">{badge}</span></header><div className="token-metric-value"><motion.strong key={value} initial={{ opacity: .5 }} animate={{ opacity: 1 }}>{value}</motion.strong>{limit && <span>/ {limit}</span>}</div><p><Icon size={11} />{detail}</p></motion.article>)}</section>
      <div className="token-content-grid"><TokenChart /><article className="token-card token-cost-card"><div className="token-card-heading"><div><p>Across metered requests · current UTC month</p><h2>What it’s costing</h2></div><Coins size={17} /></div><div className="token-cost-hero"><strong>{exactMicroUsd(billing.usage_cost_micro_usd)}</strong><span>{integer(billing.usage_cost_micro_usd)} µ$</span></div><p className="token-cost-source"><Check size={12} />Reported ledger aggregate · per-request half-up rounding</p>
        <div className="token-cost-scroll"><table className="token-cost-table"><thead><tr><th>TYPE / RATE TIER</th>{([['input', 'INPUT'], ['output', 'OUTPUT'], ['cost', 'PERIOD COST'], ['share', 'SHARE']] as const).map(([field, title]) => <th key={field} aria-sort={sort.field === field ? sort.direction === 1 ? 'ascending' : 'descending' : 'none'}><button onClick={() => changeSort(field)}>{title}<ArrowDownUp size={10} /></button></th>)}</tr></thead><tbody>{rows.map((row) => <motion.tr layout={!reduced} key={row.id}><td><strong>{row.name}</strong><small>{row.note}</small></td><td>{row.input === null ? '—' : integer(row.input)}</td><td>{row.output === null ? '—' : integer(row.output)}</td><td>{row.cost === null ? <span className="token-unallocated">Not allocated</span> : `${integer(row.cost)} µ$`}</td><td>—</td></motion.tr>)}</tbody></table></div>
        <p className="token-allocation-note">Input/output cost shares are not reported. Because each request is rounded once, multiplying monthly tokens by current rates does not prove historical ledger costs.</p>
        {proOffer && <a className="token-pro-offer" href="#/billing"><span><strong>Pro plan {subscription.plan === 'pro' ? 'details' : 'upgrade preview'}</strong><small>{integer(proOffer.monthly_call_limit)} calls / {integer(proOffer.monthly_token_limit)} tokens · {exactMicroUsd(proOffer.base_price_micro_usd)} / month</small></span><ArrowRight size={16} /></a>}
      </article></div>
      <section className="token-quota-strip" aria-label="Quota breakdown">{[{ title: 'API Calls Quota', used: usage.api_calls_used, limit: usage.api_calls_limit }, { title: 'Token Allowance', used: usage.tokens_used, limit: usage.tokens_limit }].map(({ title, used, limit }) => <div key={title}><header><strong>{title}</strong><span>{percentLabel(percent(used, limit))}</span></header><progress aria-label={title} value={Math.min(used, limit)} max={limit} /><small>{integer(used)} / {integer(limit)} · {percent(used, limit) >= 100 ? 'Quota exhausted' : percent(used, limit) >= 80 ? 'Approaching limit' : 'Within limit'}</small></div>)}<a href="#/ledger">Inspect usage records <ChevronRight size={14} /></a></section>
      <footer className="token-overview-footer"><ShieldCheck size={13} />Usage cost is informational. Your flat fee is separate: {exactMicroUsd(billing.base_fee_micro_usd)} this UTC month.<a href="#/billing">Billing summary <ArrowRight size={12} /></a></footer>
    </motion.div></div>
    {utility === 'alerts' && <UtilityDialog title="Workspace alerts" close={() => setUtility(null)}>{alerts.length ? alerts.map((alert) => <p className="token-alert-line" key={alert}><ShieldAlert size={16} />{alert}</p>) : <p>No current billing or monthly-quota warnings. Per-key rate limits still apply.</p>}<a href="#/billing" onClick={() => setUtility(null)}>Open billing &amp; plans <ArrowRight size={13} /></a></UtilityDialog>}
    {utility === 'settings' && <UtilityDialog title="Tenant workspace" close={() => setUtility(null)}><p>Identity loaded from the verified workspace connection.</p><dl><dt>Workspace</dt><dd>{connection.workspace.name}</dd><dt>Tenant ID</dt><dd><code>{connection.workspace.id}</code></dd><dt>Subscription</dt><dd>{planName(subscription.plan)} · {subscription.status}</dd><dt>Rate limit</dt><dd>{integer(usage.rate_limit_per_minute)} requests / minute</dd></dl><a href="#/settings" onClick={() => setUtility(null)}>Tenant &amp; Security Settings <ArrowRight size={13} /></a><a href="#/" title="Returning to onboarding disconnects the current workspace">Open onboarding &amp; key setup <ArrowRight size={13} /></a><small>Returning to onboarding disconnects this workspace. Keep your saved key private.</small></UtilityDialog>}
  </section></div>;
}
