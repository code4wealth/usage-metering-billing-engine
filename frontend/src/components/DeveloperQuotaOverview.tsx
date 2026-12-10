import { useMemo, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { Activity, ArrowRight, Bell, BookOpen, ChevronRight, Code2, CreditCard, Gauge, KeyRound, Layers3, PanelLeftClose, Plus, Settings, ShieldCheck, Sun, Terminal, Webhook, X } from 'lucide-react';
import { dollars, integer, percent, percentLabel, planName } from '../api/overview';
import { monthTokenSeries } from '../api/tokenAnalytics';
import { activityCalendar } from '../api/developerAnalytics';
import { useTenantWorkspace } from './TenantWorkspaceContext';
import { LightCreateKeyModal } from './LightCreateKeyModal';
import { useRequest } from './ui';
import './developer-quota.css';

const journey = [
  { title: 'Onboarding', href: '#/', icon: KeyRound }, { title: 'Overview', href: '#/dashboard', icon: Gauge },
  { title: 'API Simulator', href: '#/playground', icon: Terminal }, { title: 'Usage Ledger', href: '#/ledger', icon: Activity },
  { title: 'API Keys', href: '#/keys', icon: KeyRound }, { title: 'Plans & Billing', href: '#/billing', icon: CreditCard },
];
function Ticks({ used, limit, label }: { used?: number; limit?: number; label: string }) {
  const ratio = used !== undefined && limit !== undefined ? percent(used, limit) : null;
  return <div className={`dev-ticks ${ratio !== null && ratio >= 80 ? 'amber' : ''}`} role="img" aria-label={ratio === null ? `${label}: no spend budget configured` : `${label}: ${percentLabel(ratio)}`}>
    {Array.from({ length: 40 }, (_, i) => <i key={i} className={ratio !== null && i < Math.ceil(Math.min(100, ratio) * .4) ? 'filled' : ''} />)}
  </div>;
}

export function DeveloperQuotaOverview({ mock = false, onAnalytics }: { mock?: boolean; onAnalytics: () => void }) {
  const context = useTenantWorkspace();
  const { report, connection } = context;
  const { usage, billing, subscription } = report;
  const [collapsed, setCollapsed] = useState(false);
  const [notice, setNotice] = useState('');
  const [keyModal, setKeyModal] = useState(false);
  const [webhookInfo, setWebhookInfo] = useState(false);
  const [day, setDay] = useState<string | null>(null);
  const [range, setRange] = useState<'7d' | 'month'>('7d');
  const { busy, run } = useRequest();
  const reduced = useReducedMotion();
  const activeKeys = report.keys.filter((key) => key.status === 'active').length;
  const initials = connection.workspace.name.split(/\s+/).slice(0, 2).map((word) => word[0]).join('').toUpperCase();
  const known = new Map(usage.last_seven_days.map((sample) => [sample.day, sample]));
  const window = useMemo(() => activityCalendar(usage.period_end), [usage.period_end]);
  const peak = usage.last_seven_days.reduce<(typeof usage.last_seven_days)[number] | null>((previous, current) => !previous || current.input_tokens + current.output_tokens > previous.input_tokens + previous.output_tokens ? current : previous, null);
  const samples = range === '7d' ? usage.last_seven_days : usage.last_seven_days.filter((sample) => sample.day >= usage.period_start && sample.day < usage.period_end);
  const total = samples.reduce((sum, sample) => sum + sample.input_tokens + sample.output_tokens, 0);
  const inputTotal = range === '7d' ? samples.reduce((sum, sample) => sum + sample.input_tokens, 0) : usage.input_tokens;
  const outputTotal = range === '7d' ? samples.reduce((sum, sample) => sum + sample.output_tokens, 0) : usage.output_tokens;
  const max = Math.max(1, ...usage.last_seven_days.map((sample) => sample.input_tokens + sample.output_tokens));
  let cumulative = 0;
  const trend = samples.map((sample, i) => { cumulative += sample.input_tokens + sample.output_tokens; return { x: 15 + i * 370 / Math.max(1, samples.length - 1), value: cumulative, day: sample.day }; });
  const trendMax = Math.max(1, ...trend.map((point) => point.value));
  const path = trend.map((point, i) => {
    const y = 125 - point.value / trendMax * 100;
    if (!i) return `M${point.x},${y}`;
    const prev = trend[i - 1], mid = (prev.x + point.x) / 2;
    return `C${mid},${125 - prev.value / trendMax * 100} ${mid},${y} ${point.x},${y}`;
  }).join(' ');
  const selectedDay = day ? known.get(day) : undefined;
  const offer = report.proOffer;
  function upgrade() {
    if (busy || context.writesPaused) return;
    void run(async (signal) => {
      const url = await connection.upgrade(signal); signal.throwIfAborted();
      if (!url) { setNotice('Mock Checkout only. No Stripe session, payment or Pro activation was created.'); return; }
      const target = new URL(url); if (target.protocol !== 'https:') throw new Error('Invalid Checkout URL');
      globalThis.window.location.assign(target.href);
    }, context.onError);
  }
  function exportReport() {
    const snapshot = { exported_at: new Date().toISOString(), tenant: connection.workspace, usage, billing, subscription, scope: 'Current report, not full ledger or complete six-month activity' };
    const url = URL.createObjectURL(new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a'); link.href = url; link.download = 'developer-quota-report.json'; link.click();
    globalThis.window.setTimeout(() => URL.revokeObjectURL(url), 1000); setNotice('Exported current usage/billing report. No API secret or full ledger is included.');
  }
  const alerts = () => setNotice(`Subscription: ${subscription.status}. Call quota ${percentLabel(percent(usage.api_calls_used, usage.api_calls_limit))}; token quota ${percentLabel(percent(usage.tokens_used, usage.tokens_limit))}. 402 blocks metering for billing issues; 429 identifies quota/rate rejection. Delivery/rejection history is not exposed here.`);
  return <section className={`dev-workspace ${collapsed ? 'collapsed' : ''}`}><header className="dev-topbar"><div><button aria-label="Toggle developer sidebar" aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)}><PanelLeftClose size={16} /></button><a href="#/keys">{connection.workspace.name} · {planName(subscription.plan)} Tier <ChevronRight size={11} /></a></div><div><button aria-label="Quota and billing alerts" onClick={alerts}><Bell size={14} /></button><button aria-label="Theme information" onClick={() => setNotice('Warm-stone theme selected. Use Analytics View below to switch overview design; a global theme setting is not configured.')}><Sun size={14} /></button><button aria-label="Documentation location" onClick={() => setNotice('API documentation: open /docs on your backend URL (for the review instance: http://localhost:18000/docs). Do not put keys in documentation URLs.')}><BookOpen size={14} /></button><button className="dev-dark" onClick={exportReport}>Export Report</button></div></header>
    <div className="dev-layout"><aside className="dev-icon-rail"><a href="#/dashboard" aria-label="UME overview"><Layers3 size={20} /></a><nav aria-label="Developer quick navigation">{journey.map(({ title, href, icon: Icon }) => <a href={href} key={title} aria-label={title} title={title} aria-current={title === 'Overview' ? 'page' : undefined}><Icon size={16} /></a>)}</nav><span>{initials || 'T'}</span></aside>
      <aside className="dev-sidebar"><div><span className="dev-category">CORE PRODUCT</span><nav aria-label="Developer workspace navigation">{journey.slice(1, 5).map(({ title, href, icon: Icon }) => <a href={href} key={title} aria-current={title === 'Overview' ? 'page' : undefined}><Icon size={13} />{title}<small>{title === 'API Keys' ? `${activeKeys} / ${report.keys.length}` : title === 'Usage Ledger' ? `${integer(usage.api_calls_used)} calls/mo` : ''}</small></a>)}</nav><span className="dev-category">BILLING</span><a className="dev-side-link" href="#/billing"><CreditCard size={13} />Plans &amp; Billing <b>{dollars(billing.usage_cost_micro_usd)}</b></a><span className="dev-category">SETTINGS</span><a className="dev-side-link" href="#/settings"><Settings size={13} />Tenant &amp; Security</a><button className="dev-side-link" onClick={() => setNotice(`Tenant: ${connection.workspace.name} · ${connection.workspace.id}. Profile identity comes from the verified connection. To edit profile use PATCH /tenants/me.`)}><Settings size={13} />Tenant Profile</button><button className="dev-side-link" onClick={() => setNotice('The documented default idempotency TTL is 24h; the configured runtime TTL is not returned by the public API.')}><KeyRound size={13} />Idempotency TTL <small>Not reported</small></button><button className="dev-side-link" onClick={() => setNotice(`Configured per-key limit: ${usage.rate_limit_per_minute} requests/minute. Limits are in-memory per API process.`)}><Gauge size={13} />Rate Limits <small>{usage.rate_limit_per_minute}/m</small></button></div><div>{offer && subscription.plan === 'free' && <div className="dev-pro-card"><strong>More room with Pro</strong><p>{integer(offer.monthly_call_limit)} calls &amp; {integer(offer.monthly_token_limit)} tokens / month</p><button disabled={busy || context.writesPaused} onClick={upgrade}>Upgrade <ArrowRight size={11} /></button></div>}<button className="dev-analytics-switch" onClick={onAnalytics}>Analytics View <ArrowRight size={12} /></button></div></aside>
      <main className="dev-main"><div className="dev-page-title"><h1>Overview</h1><span>{mock ? 'MOCK WORKSPACE' : 'TENANT-SCOPED REPORTS'}</span></div>{notice && <div className="dev-notice" role="status">{notice}<button aria-label="Dismiss developer notice" onClick={() => setNotice('')}><X size={13} /></button></div>}
        <div className="dev-kpi-grid">{[
          { title: 'COST & BILLING', href: '#/billing', value: dollars(billing.usage_cost_micro_usd), limit: `${dollars(billing.base_fee_micro_usd)} base`, detail: `${integer(billing.usage_cost_micro_usd)} µ$ audit · no spend budget configured`, used: undefined, cap: undefined, foot: 'UTC close schedule: day 1 at 00:00:05Z' },
          { title: 'MONTHLY API CALLS', href: '#/playground', value: integer(usage.api_calls_used), limit: `${integer(usage.api_calls_limit)} calls`, detail: `${integer(Math.max(0, usage.api_calls_limit - usage.api_calls_used))} calls remaining before 429`, used: usage.api_calls_used, cap: usage.api_calls_limit, foot: percentLabel(percent(usage.api_calls_used, usage.api_calls_limit)) },
          { title: 'MONTHLY TOKEN ALLOWANCE', href: '#/ledger', value: integer(usage.tokens_used), limit: `${integer(usage.tokens_limit)} tokens`, detail: `${integer(usage.input_tokens)} in · ${integer(usage.output_tokens)} out`, used: usage.tokens_used, cap: usage.tokens_limit, foot: `${integer(Math.max(0, usage.tokens_limit - usage.tokens_used))} left` },
        ].map((card, i) => <motion.article className="dev-card dev-kpi" key={card.title} initial={{ opacity: 0, y: reduced ? 0 : 5 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: reduced ? 0 : i * .04 }}><a href={card.href}>{card.title}<ChevronRight size={12} /></a><div><strong>{card.value}</strong><span>/ {card.limit}</span></div><Ticks used={card.used} limit={card.cap} label={card.title} /><p>{card.detail}</p><small>{card.foot}</small></motion.article>)}</div>
        <section className="dev-card dev-activity"><header><h2>Activity</h2><span>{window.first} — {window.end} UTC</span></header><p>{peak ? `Peak in reported window: ${integer(peak.input_tokens + peak.output_tokens)} tokens (${peak.day} UTC)` : 'No reported daily samples'}</p><div className="dev-heatmap-scroll"><div className="dev-heatmap"><div className="dev-weekdays">{['Mon', '', 'Wed', '', 'Fri', '', 'Sun'].map((label, i) => <span key={i}>{label}</span>)}</div><div className="dev-heatmap-cells">{window.days.map((date, i) => {
          const sample = date ? known.get(date) : undefined;
          const tokens = sample ? sample.input_tokens + sample.output_tokens : null;
          const intensity = tokens === null ? -1 : tokens === 0 ? 0 : Math.max(1, Math.ceil(tokens / max * 4));
          return date ? <button key={date} className={`level-${Math.min(4, intensity)}`} aria-label={`${date} UTC: ${sample ? `${integer(tokens!)} tokens, ${sample.calls} calls, ${sample.cost_micro_usd} micro-dollars` : 'not reported'}`} title={`${date}: ${sample ? `${integer(tokens!)} tokens · ${sample.calls} calls · ${integer(sample.cost_micro_usd)} µ$` : 'Not reported (not zero)'}`} onClick={() => setDay(date)} /> : <i key={`blank-${i}`} />;
        })}</div></div></div><div className="dev-activity-footer"><span>{day ? selectedDay ? `${day} UTC: ${integer(selectedDay.input_tokens + selectedDay.output_tokens)} tokens · ${selectedDay.calls} calls · ${integer(selectedDay.cost_micro_usd)} µ$` : `${day} UTC: no daily data supplied` : `${usage.last_seven_days.length} daily samples supplied. Older cells are unknown, not zero.`}</span><span><i className="dev-unknown-swatch" />Not reported <i className="dev-known-swatch" />Reported</span></div></section>
        <div className="dev-analytics-grid"><section className="dev-card dev-trend"><header><h2>Token Consumption</h2><div className="dev-time-pills"><button onClick={() => setNotice('All-time token analytics are not supplied by the reporting API.')}>All</button><button aria-pressed={range === '7d'} onClick={() => setRange('7d')}>7d</button><button aria-pressed={range === 'month'} onClick={() => setRange('month')}>UTC Mo</button></div></header><p>Avg {integer(samples.length ? Math.round(total / samples.length) : 0)} / reported day · cumulative reported samples</p><svg viewBox="0 0 400 160" role="img" aria-label="Cumulative token trend for reported dates"><line x1="15" x2="385" y1="125" y2="125" stroke="#ebe7e1" /><line x1="15" x2="385" y1="65" y2="65" stroke="#ebe7e1" strokeDasharray="3 4" /><path d={path} stroke="#c99b68" strokeWidth="2" fill="none" />{trend.map((point) => <circle key={point.day} tabIndex={0} role="button" aria-label={`${point.day}: ${point.value} cumulative reported tokens`} cx={point.x} cy={125 - point.value / trendMax * 100} r="3" fill="#faf9f6" stroke="#c99b68" onFocus={() => setDay(point.day)} onMouseEnter={() => setDay(point.day)} onClick={() => setDay(point.day)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setDay(point.day); } }} />)}<text x="15" y="151">{samples[0]?.day.slice(5)}</text><text x="385" y="151" textAnchor="end">{samples.at(-1)?.day.slice(5)}</text></svg><small>UTC Mo filters daily samples to the month; it does not add unavailable older dates.</small></section>
          <section className="dev-card dev-breakdown"><header><h2>Usage by Component</h2><span>{range === '7d' ? '7 reported days' : 'UTC month totals'}</span></header><p>Token counts · current rates are not historical cost allocations</p><div className="dev-component-bars">{[{ title: 'Input', value: inputTotal, rate: report.pricing?.input_rate_micro_per_million }, { title: 'Output', value: outputTotal, rate: report.pricing?.output_rate_micro_per_million }, { title: 'Replayed', value: null }, { title: '429 Blocked', value: null }].map((item) => <div key={item.title}><strong>{item.value === null ? '—' : integer(item.value)}</strong><span className={`dev-bar-track ${item.value === null ? 'unknown' : ''}`}><i style={{ height: item.value === null ? 0 : `${Math.max(2, item.value / Math.max(1, inputTotal, outputTotal) * 100)}%` }} /></span><b>{item.title}</b><small>{item.value === null ? 'Not reported' : item.rate !== undefined ? `${integer(item.rate)} µ$/1M now` : 'Rate unavailable'}</small></div>)}</div><small>Replays and rejected requests are not separate ledger rows; their counts are unavailable.</small></section></div>
        <section className="dev-card dev-quick-actions"><strong>Quick Actions</strong><a href="#/ledger">View Logs <ChevronRight size={12} /></a><a href="#/playground"><Code2 size={12} />Open playground <ChevronRight size={12} /></a><button onClick={() => { if (context.previewQuota) { context.previewQuota(); setNotice('Isolated mock exhausted quota selected. Open the playground to send a request and inspect 429. The preview picker also offers Past Due (402).'); } else setNotice('For live accounts, inspect current quota/billing state without forcing failure. Use the simulator’s isolated mock scenarios for 429/402 demonstrations.'); }}>Test 429 / 402 Guardrails <ChevronRight size={12} /></button><button className="dev-dark" disabled={busy || context.writesPaused} onClick={() => setKeyModal(true)}><Plus size={12} />Create API Key</button></section>
        <div className="dev-integration-grid"><section className="dev-card"><header><h2><CreditCard size={14} />Stripe Billing &amp; Checkout</h2><span className="dev-status-pill">{subscription.status}</span></header><p>{mock ? 'Mock integration · no provider session' : 'Test-mode integration · provider connectivity not probed'}</p><div className="dev-integration-row"><ShieldCheck size={14} /><span>{planName(subscription.plan)} subscription<br /><small>Keys and provider health are not exposed by this API.</small></span>{subscription.plan === 'free' ? <button disabled={busy || context.writesPaused} onClick={upgrade}>Upgrade</button> : <a href="#/billing">Manage Subscription</a>}</div></section><section className="dev-card"><header><h2><Webhook size={14} />Stripe Webhook Listener</h2><span className="dev-status-pill">Status unavailable</span></header><p>Signature verification is a server-side contract, not a listener health probe.</p><button className="dev-inspect-webhooks" aria-expanded={webhookInfo} onClick={() => setWebhookInfo(!webhookInfo)}>Inspect Webhook Events <ChevronRight size={12} /></button>{webhookInfo && <p className="dev-webhook-note">Event inbox history and listener status are not available through this tenant API. Use Stripe Dashboard/CLI for actual signed deliveries. No signing secret belongs in the browser.</p>}</section></div>
        <footer className="dev-footer">UTC month {usage.period_start} → {usage.period_end} · Usage costs are audit-only · {monthTokenSeries(usage).points.length} current-month daily samples available.</footer>
      </main></div>
    {keyModal && <LightCreateKeyModal workspace={connection.workspace} plan={subscription.plan} callLimit={usage.api_calls_limit} tokenLimit={usage.tokens_limit} rateLimit={usage.rate_limit_per_minute} createKey={connection.createKey} mock={mock} onClose={() => setKeyModal(false)} onCreated={() => { setNotice('Credential issued. Refreshing safe key metadata; no secret is included in reports.'); void run(context.syncUsage, context.onError); }} />}
  </section>;
}
