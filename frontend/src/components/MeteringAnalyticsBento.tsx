import { useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { ArrowLeft, ArrowRight, ChevronUp, Lightbulb, MoreHorizontal, Sparkles } from 'lucide-react';
import { useTenantWorkspace } from './TenantWorkspaceContext';
import { dollars, integer, percent, percentLabel } from '../api/overview';
import { bentoSeries } from '../api/bentoAnalytics';
import './metering-analytics-bento.css';

function Menu({ title }: { title: string }) {
  return <details className="bento-menu"><summary aria-label={`${title} options`}><MoreHorizontal size={15} /></summary><div><a href="#/ledger">Inspect usage ledger</a><a href="#/playground">Open simulator</a><a href="#/billing">Plans &amp; billing</a><a href="#/settings">Tenant settings</a></div></details>;
}
function Dots({ values, color }: { values: number[]; color: string }) {
  const max = Math.max(1, ...values), reduced = useReducedMotion();
  return <div className="bento-dots" role="img" aria-label={`Reported daily values: ${values.map(integer).join(', ') || 'none'}`}>
    {values.map((value, i) => <div key={i}>{Array.from({length: 5}, (_, j) => <motion.i key={j} animate={{ opacity: j < Math.ceil(value / max * 5) ? 1 : .1 }} transition={{duration: reduced ? 0 : .35}} style={{background:color}} />)}</div>)}
  </div>;
}
export function MeteringAnalyticsBento({ onBack }: { onBack: () => void }) {
  const { report, connection } = useTenantWorkspace();
  const { usage, billing, proOffer } = report;
  const [active, setActive] = useState(2), [slide, setSlide] = useState(0);
  const [inspection, setInspection] = useState<'429' | 'replayed'>('429');
  const reduced = useReducedMotion();
  const { days, quota, consistent } = bentoSeries(usage);
  const ratio = percent(usage.api_calls_used, usage.api_calls_limit);
  const points = consistent ? quota : [];
  const scale = Math.max(100, ...points.map(p => p.percent));
  const step = points.map((p,i) => `${i ? 'H' : 'M'}${12 + i * 216 / Math.max(1, points.length - 1)}${i ? 'V' : ','}${170 - p.percent / scale * 140}`).join(' ');
  const peakDay = (kind: 'calls' | 'tokens') => {
    const peak = days.reduce<(typeof days)[number] | null>((a,b) => !a || (kind === 'calls' ? b.calls > a.calls : b.input_tokens + b.output_tokens > a.input_tokens + a.output_tokens) ? b : a, null);
    return peak ? new Date(`${peak.day}T00:00:00Z`).toLocaleDateString('en-US', {weekday:'short', timeZone:'UTC'}) : '—';
  };
  const stages = ['Incoming Requests', 'Auth & Billing OK', 'Metered & Billed', 'Idempotent Replays', '429 / 402 Rejected'];
  const rate = (n?: number) => n === undefined ? 'rate unavailable' : `${integer(n)} µ$/1M`;
  const costs = [
    {label:`Output Tokens (${rate(report.pricing?.output_rate_micro_per_million)})`, value:'Not allocated', color:'#22C55E', width:0},
    {label:`Input Tokens (${rate(report.pricing?.input_rate_micro_per_million)})`, value:'Not allocated', color:'#2563EB', width:0},
    {label:'Plan Flat Fee', value:`${integer(billing.base_fee_micro_usd)} µ$`, color:'#EC4899', width:billing.base_fee_micro_usd ? 100 : 0},
  ];
  return <section className="metering-bento min-h-screen p-5" aria-label="Metering analytics bento">
    <div className="bento-toolbar"><button onClick={onBack}><ArrowLeft size={13}/> Analytics View</button><span>{connection.workspace.name} · UTC month · tenant-scoped</span><a href="#/playground">Simulator <ArrowRight size={12}/></a></div>
    <div className="bento-grid grid gap-4 lg:grid-cols-12">
      <article className="bento-card bento-pipeline lg:col-span-8 rounded-2xl border border-slate-200/70 bg-white shadow-2xs"><header><h2>Metering Pipeline</h2><Menu title="Metering Pipeline"/></header>
        <div className="bento-funnel" role="group" aria-label="Reported metering stages">
          <div className="bento-axis"><span>100%</span><span>50%</span><span>0</span></div>
          {stages.map((name,i) => <button key={name} className={`bento-stage ${active === i ? 'active' : ''}`} onClick={() => setActive(i)} onMouseEnter={() => setActive(i)} onFocus={() => setActive(i)} aria-pressed={active === i}>
            <span>{name}</span><strong>{i === 2 ? integer(usage.api_calls_used) : '—'}</strong>
            <div className="bento-stage-track"><motion.div className={`bento-funnel-bar ${i !== 2 ? 'unreported' : ''}`} animate={{height:i === 2 ? `${Math.max(2, Math.min(100,ratio))}%` : '4%'}} transition={{duration: reduced ? 0 : .55}}/>
            {active === i && <span className="bento-funnel-tip">{i === 2 ? `${integer(usage.api_calls_used)} requests | Quota: ${percentLabel(ratio)} | Blocked: not reported` : 'Not reported by usage API'}</span>}</div>
          </button>)}
        </div>
        <div className="bento-explorer"><label htmlFor="bento-inspect"><Sparkles size={12}/> What would you like to inspect next? <ChevronUp size={12}/></label><div><a id="bento-inspect" href={`#/ledger?inspect=${inspection}`}>Show me requests that triggered <mark>{inspection === '429' ? '/429 quota_calls_exceeded' : 'Idempotent Replays'}</mark><span aria-hidden="true"> |</span></a><select aria-label="Ledger inspection" value={inspection} onChange={e => setInspection(e.target.value as '429' | 'replayed')}><option value="429">429</option><option value="replayed">Replayed</option></select></div></div>
      </article>
      <article className="bento-card bento-cost lg:col-span-4 rounded-2xl border border-slate-200/70 bg-white shadow-2xs"><header><h2>Accrued Cost (µ$)</h2><Menu title="Accrued Cost"/></header><div className="bento-money"><strong>{dollars(billing.usage_cost_micro_usd)}</strong><span title="Previous UTC period is not returned by the API">Δ not reported</span></div><p className="bento-micro">{integer(billing.usage_cost_micro_usd)} µ$ · audit usage, not extra charges</p><div className="bento-cost-bars">{costs.map(row => <div key={row.label}><div><span>{row.label}</span><strong>{row.value}</strong></div><div className="bento-cost-track"><motion.i style={{backgroundColor:row.color}} animate={{width:`${row.width}%`}} transition={{duration:reduced ? 0 : .5}}/></div></div>)}</div><small>API returns total cost, not historical directional allocations.</small></article>
      <article className="bento-card bento-quota lg:col-span-3 rounded-2xl border border-slate-200/70 bg-white shadow-2xs"><header><h2>Quota Usage</h2><Menu title="Quota Usage"/></header><div className="bento-quota-plot"><span className="bento-quota-pill">{percentLabel(ratio)}</span><svg viewBox="0 0 240 200" role="img" aria-label="Cumulative call quota across reported UTC days"><defs><pattern id="bento-pink-lines" width="6" height="200" patternUnits="userSpaceOnUse"><path d="M1 0V200" stroke="#E11D48" strokeOpacity=".16"/></pattern></defs>{step && <><path d={`${step} V190 H12 Z`} fill="url(#bento-pink-lines)"/><motion.path animate={{d:step}} transition={{duration:reduced ? 0 : .45}} fill="none" stroke="#E11D48" strokeWidth="2.5"/></>}</svg></div><footer>{points.length ? `${points[0].day} – ${points.at(-1)!.day} UTC` : 'Daily curve unavailable'}</footer><small>{integer(usage.api_calls_used)} / {integer(usage.api_calls_limit)} calls · reported days only</small></article>
      <div className="bento-stack lg:col-span-5">{[{title:'Tokens Metered', value:usage.tokens_used, color:'#22C55E', values:days.map(d=>d.input_tokens+d.output_tokens), pill:`Peak: ${peakDay('tokens')}`}, {title:'API Calls',value:usage.api_calls_used,color:'#2563EB',values:days.map(d=>d.calls),pill:`Highest: ${peakDay('calls')}`}].map(card=><article className="bento-card bento-matrix rounded-2xl border border-slate-200/70 bg-white shadow-2xs" key={card.title}><header><h2>{card.title}</h2><Menu title={card.title}/></header><div className="bento-matrix-body"><strong>{integer(card.value)}</strong><div><span className="bento-peak">{card.pill}</span><Dots values={card.values} color={card.color}/></div><p>vs last UTC period<strong>Not reported</strong></p></div></article>)}</div>
      <article className="bento-card bento-insights lg:col-span-4 rounded-2xl"><div className="bento-light-streak"/><span className="bento-insight-label"><Lightbulb size={12}/> Insights</span><motion.div key={slide} initial={{opacity:reduced ? 1 : 0}} animate={{opacity:1}} className="bento-insight-content"><strong>{slide === 0 ? '—' : proOffer ? `${Number((proOffer.monthly_call_limit / Math.max(1,usage.api_calls_limit)).toFixed(1))}×` : '—'}</strong><h2>{slide === 0 ? 'Idempotency protects against duplicate charges.' : 'More room for your next release.'}</h2><p>{slide === 0 ? `Accuracy and collision counts are not reported. ${integer(billing.usage_cost_micro_usd)} µ$ accrued across ${integer(usage.api_calls_used)} metered calls this UTC month.` : 'Configured Pro call allowance vs your current plan. Checkout alone does not activate Pro.'}</p><a href={slide === 0 ? '#/ledger?inspect=replayed' : '#/billing'}>{slide === 0 ? 'Inspect ledger' : 'Explore Pro & Stripe Checkout'} <ArrowRight size={12}/></a></motion.div><div className="bento-carousel" role="group" aria-label="Insights slides">{['Idempotency Health','Pro Upgrade Headroom'].map((label,i)=><button key={label} aria-label={label} aria-pressed={slide === i} onClick={()=>setSlide(i)}/>)}</div></article>
    </div>
  </section>;
}
