import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { Activity, ArrowRight, ArrowUpRight, Blocks, Check, Clock3, Coins, Copy, KeyRound, Layers, List, Play, Radio, ShieldCheck, Terminal } from 'lucide-react';
import { billingPaused, dollars, integer, maskedPrefix, percent, percentLabel, planName, quotaTone } from '../api/overview';
import type { DashboardReport, LedgerEntry, Workspace } from '../api/overview';
import { DashboardTime, workspaceHref } from './DashboardShell';

function Sparkline({ values, label }: { values: number[]; label: string }) {
  const max = Math.max(...values, 1);
  const points = values.map((value, i) => `${2 + i * 11},${22 - value / max * 18}`);
  return <svg className="sparkline" viewBox="0 0 70 25" role="img" aria-label={label}><title>{label}</title>
    <polygon points={`2,25 ${points.join(' ')} 68,25`} fill="currentColor" opacity=".08" />
    <polyline points={points.join(' ')} fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinejoin="round" strokeLinecap="round" /></svg>;
}

function Metric({ title, icon, value, limit, badge, detail, chart, chartLabel, tone, billingLink }: {
  title: string; icon: ReactNode; value: string; limit?: string; badge?: string; detail: string; chart: number[]; chartLabel: string; tone?: string; billingLink?: boolean;
}) {
  const reduced = useReducedMotion();
  return <article className="metric-card bg-white rounded-xl border border-slate-200 p-5 shadow-2xs" data-tone={tone}>
    <div className="metric-name">{icon}<h3>{title}</h3></div>
    <div className="metric-line"><motion.strong key={value} initial={{ opacity: .5, y: reduced ? 0 : 3 }} animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reduced ? 0 : .2 }}>{value}</motion.strong>{limit && <span>/ {limit}</span>}
      {badge && <span className="metric-badge">{badge}</span>}</div>
    <div className="metric-foot">{billingLink ? <a href={workspaceHref('billing')} aria-label={`${detail}. View billing breakdown`}>{detail} <ArrowUpRight size={11} /></a> : <span>{detail}</span>}<Sparkline values={chart} label={chartLabel} /></div>
  </article>;
}

function QuotaGauge({ title, used, limit, unit, plan, code }: {
  title: string; used: number; limit: number; unit: string; plan: string; code: string;
}) {
  const ratio = percent(used, limit), tone = quotaTone(ratio), reduced = useReducedMotion();
  return <div className="quota-gauge" data-tone={tone}><div className="gauge-title"><h3>{title}</h3><span className="gauge-pct">{percentLabel(ratio)}</span></div>
    <div className="gauge-reading"><strong>{integer(used)}</strong><span>/ {integer(limit)} {unit}</span></div>
    <div className="segmented-meter" role="progressbar" aria-label={title} aria-valuemin={0} aria-valuemax={limit} aria-valuenow={Math.min(used, limit)}
      aria-valuetext={`${integer(used)} of ${integer(limit)} ${unit}, ${percentLabel(ratio)}`}><motion.div initial={{ width: reduced ? `${Math.min(100, ratio)}%` : 0 }}
        animate={{ width: `${Math.min(100, ratio)}%` }} transition={{ duration: reduced ? 0 : .42, ease: 'easeOut' }} /></div>
    <div className="gauge-foot"><span>{integer(Math.max(0, limit - used))} {unit} left</span><span className="tone-badge">{tone === 'exhausted' ? `429 ${code}` : tone === 'warning' ? `Approaching ${plan} limit` : 'Within limit'}</span></div>
  </div>;
}

export function LedgerTable({ rows }: { rows: LedgerEntry[] }) {
  const [feedback, setFeedback] = useState<{ id: string; text: string } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  async function copy(id: string) {
    let text = 'Copied';
    try { await navigator.clipboard.writeText(id); } catch { text = id; }
    clearTimeout(timer.current); setFeedback({ id, text });
    timer.current = setTimeout(() => setFeedback(null), text === 'Copied' ? 2000 : 12000);
  }
  return <div className="ledger-scroll" role="region" tabIndex={0} aria-label="Metered activity table"><table className="ledger-table"><thead><tr>
    {['Timestamp (UTC)', 'Request ID', 'Endpoint', 'Tokens (In / Out / Total)', 'Cost (µ$)', 'Status'].map((h) => <th scope="col" key={h}>{h}</th>)}</tr></thead>
    <tbody>{rows.map((row) => <tr key={row.id}>
      <td className="ledger-time"><time dateTime={row.requested_at}>{new Date(row.requested_at).toISOString().replace('T', ' ').slice(0, 19)}</time><span className="mobile-unit" aria-hidden="true"> UTC</span></td>
      <td className="ledger-id"><button className="copy-id" title={row.request_id} aria-label={`Copy request ID: ${row.request_id}`} onClick={() => void copy(row.request_id)}>
        {feedback?.id === row.request_id ? feedback.text : `${row.request_id.slice(0, 8)}…`}{feedback?.id === row.request_id && feedback.text === 'Copied' ? <Check size={12} /> : <Copy size={12} />}</button></td>
      <td className="ledger-endpoint"><code>{row.endpoint}</code></td><td className="ledger-tokens"><span aria-hidden="true" className="mobile-unit">In / out / total<br /></span>{integer(row.input_tokens)} <i>/</i> {integer(row.output_tokens)} <i>/</i> <b>{integer(row.total_tokens)}</b></td>
      <td className="ledger-cost"><span aria-hidden="true" className="mobile-unit">Cost<br /></span>{integer(row.cost_micro_usd)}<span aria-hidden="true" className="mobile-unit"> µ$</span></td><td className="ledger-status"><span className="row-status"><i />{row.status}</span></td></tr>)}</tbody></table>
    {!rows.length && <div className="ledger-empty"><List size={18} />Your first metered request will appear here.</div>}
    <span className="sr-only" aria-live="polite">{feedback?.text === 'Copied' ? 'Request ID copied.' : ''}</span></div>;
}

interface OverviewProps {
  report: DashboardReport; workspace: Workspace; keyPrefix: string; busy: boolean; onSimulate: () => void;
}

export function OverviewDashboard({ report, workspace, keyPrefix, busy, onSimulate }: OverviewProps) {
  const { usage, billing, subscription, history } = report;
  const plan = planName(subscription.plan), days = usage.last_seven_days;
  const calls = percent(usage.api_calls_used, usage.api_calls_limit), tokens = percent(usage.tokens_used, usage.tokens_limit);
  const cost = billing.base_fee_micro_usd + billing.usage_cost_micro_usd;
  const root = workspace.rootPrefix ?? (report.keys.length === 1 ? report.keys[0].prefix : undefined);
  const activeRoot = report.keys.find((key) => key.prefix === root && key.status === 'active');
  const activeKey = activeRoot ?? report.keys.find((key) => key.prefix === keyPrefix && key.status === 'active');
  const reduced = useReducedMotion();
  const row = { hidden: { opacity: reduced ? 1 : 0, y: reduced ? 0 : 8 }, visible: { opacity: 1, y: 0, transition: { duration: reduced ? 0 : .24 } } };
  return <motion.div className="overview-grid" initial="hidden" animate="visible" variants={{ visible: { transition: { staggerChildren: reduced ? 0 : .04 } } }}>
    <motion.section className="metrics-grid" aria-labelledby="summary-heading" variants={row}>
      <h2 id="summary-heading" className="sr-only">Monthly summary</h2>
      <Metric title="Current plan" icon={<Layers />} value={plan} badge={subscription.status} tone={billingPaused(subscription.status) ? subscription.status === 'unpaid' ? 'exhausted' : 'warning' : 'healthy'}
        detail={`${dollars(report.monthlyPrice, true)}/mo`} billingLink chart={Array(7).fill(report.monthlyPrice)} chartLabel="Current monthly base fee reference" />
      <Metric title="Monthly API calls" icon={<Activity />} value={integer(usage.api_calls_used)} limit={integer(usage.api_calls_limit)} badge={percentLabel(calls)} tone={quotaTone(calls)}
        detail="Last 7 days" chart={days.map((d) => d.calls)} chartLabel={`Daily calls: ${days.map((d) => d.calls).join(', ')}`} />
      <Metric title="Monthly tokens consumed" icon={<Blocks />} value={integer(usage.tokens_used)} limit={integer(usage.tokens_limit)} badge={percentLabel(tokens)} tone={quotaTone(tokens)}
        detail={`${integer(usage.input_tokens)} in · ${integer(usage.output_tokens)} out`} chart={days.map((d) => d.input_tokens + d.output_tokens)} chartLabel="Token volume over the last 7 UTC days" />
      <Metric title="Current period cost" icon={<Coins />} value={dollars(cost)} detail="Flat fee + metered audit total" badge={`${integer(cost)} µ$`}
        billingLink chart={days.map((d) => d.cost_micro_usd)} chartLabel="Metered audit cost over the last 7 UTC days" />
    </motion.section>
    <motion.section className="quota-panel dash-card" variants={row} aria-labelledby="quota-heading">
      <header className="quota-header"><div><div className="panel-marker"><Radio size={13} />Enforcement</div><h2 id="quota-heading">Monthly quota limits</h2></div>
        <span className="quota-endpoint"><span>GET</span> /usage</span></header>
      <div className="gauge-grid grid grid-cols-1 lg:grid-cols-2 gap-6">
        <QuotaGauge title="API Calls Quota" used={usage.api_calls_used} limit={usage.api_calls_limit} unit="calls" plan={plan} code="quota_calls_exceeded" />
        <QuotaGauge title="Token Allowance" used={usage.tokens_used} limit={usage.tokens_limit} unit="tokens" plan={plan} code="quota_tokens_exceeded" /></div>
      <footer className="quota-reset"><Clock3 size={14} /><DashboardTime format="full" end={usage.period_end} /><span className="reset-tag">Retry-After</span></footer>
    </motion.section>
    <motion.section className="quick-strip bg-white border border-slate-200 rounded-xl p-4" aria-labelledby="access-heading" variants={row}>
      <h2 id="access-heading" className="sr-only">Developer quick access</h2>
      <div><h3><KeyRound />{activeRoot ? 'Active root key' : 'Connected API key'}</h3><code>{activeKey ? maskedPrefix(activeKey.prefix) : 'No active key'}</code><a className="text-action" href={workspaceHref('keys')}>Manage Keys <ArrowUpRight size={13} /></a></div>
      <div><h3><ShieldCheck />Rate limit guardrail</h3><strong>{integer(usage.rate_limit_per_minute)} <small>req/min</small></strong><p>Rolling window per API key</p></div>
      <div><h3><Terminal />Quick simulation preset</h3><button className="preset-button" disabled={busy} onClick={onSimulate}><Play size={13} />Run 500-Token Test Call</button><p>120 input · 380 output</p></div>
    </motion.section>
    <motion.section className="activity-panel dash-card" variants={row} aria-labelledby="recent-heading"><header><h2 id="recent-heading">Recent metered activity</h2>
      <a className="text-action" href={workspaceHref('ledger')}>View Full Ledger <ArrowRight size={14} /></a></header><LedgerTable rows={history.items} /></motion.section>
  </motion.div>;
}
