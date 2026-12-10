import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, CalendarDays, CreditCard, FlaskConical, ReceiptText } from 'lucide-react';
import { dollars, integer, planName } from '../api/overview';
import { utcStamp, webhookTypes } from '../api/workspace';
import type { Statement, WebhookType } from '../api/workspace';
import { useTenantWorkspace } from './TenantWorkspaceContext';
import { BillingReceiptDrawer } from './BillingReceiptDrawer';
import { PanelTitle, WorkspaceDialog } from './WorkspaceControls';

export function PlansBillingPage() {
  const { mode, client, report, perform, reloadAfterWrite, openProvider, busy, stale, fail } = useTenantWorkspace();
  const { usage, subscription: sub, billing, plans } = report;
  const [rows, setRows] = useState<Statement[] | null>(null), [receiptPeriod, setReceiptPeriod] = useState(''), [downgrade, setDowngrade] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [event, setEvent] = useState<WebhookType>('checkout.session.completed'), [delivery, setDelivery] = useState('');
  const error = useRef(fail); error.current = fail;
  useEffect(() => {
    const c = new AbortController(); setUnavailable(false);
    void client.invoices(c.signal).then((statements) => {
      if (c.signal.aborted) return;
      if (!statements.some((s) => s.period_start === usage.period_start)) {
        const ledger = usage.month_days.reduce((n, d) => n + d.cost_micro_usd, 0);
        statements.unshift({ id: null, period_start: usage.period_start, period_end: usage.period_end, plan: billing.statement_plan, status: 'draft', legacy_total: false,
          base_fee_micro_usd: billing.base_fee_micro_usd, usage_cost_micro_usd: billing.usage_cost_micro_usd, ledger_cost_micro_usd: ledger, total_micro_usd: billing.base_fee_micro_usd, receipts: [], payments: [] });
      }
      setRows(statements);
    }).catch((reason) => { if (!c.signal.aborted) { setRows(null); setUnavailable(true); error.current(reason); } }); return () => c.abort();
  }, [client, report, usage, billing]);
  function deliver(type: WebhookType) {
    if (!client.previewWebhook) return;
    perform(async (signal) => {
      await client.previewWebhook!(type, signal); setDowngrade(false); setDelivery(type); await reloadAfterWrite(signal);
    });
  }
  const selected = rows?.find((s) => s.period_start === receiptPeriod), hasPro = sub.plan === 'pro';
  const requiresPro = event !== 'checkout.session.completed' && !hasPro;
  return <div className="work-page"><section className="dash-card entitlement"><PanelTitle title={`${planName(sub.plan)} plan · ${sub.status}`} detail="Current entitlement"><CreditCard size={20} /></PanelTitle>
    <div className="entitlement-grid"><div><span className="panel-marker"><CalendarDays size={13} />Quota window · UTC</span><strong>{usage.period_start} → {usage.period_end}</strong>
      <p>{integer(usage.api_calls_used)} / {integer(usage.api_calls_limit)} calls · {integer(usage.tokens_used)} / {integer(usage.tokens_limit)} tokens</p></div>
      <div><span className="panel-marker"><CreditCard size={13} />Stripe billing period</span><strong>{hasPro && sub.current_period_start && sub.current_period_end ? `${utcStamp(sub.current_period_start).slice(0, 10)} → ${utcStamp(sub.current_period_end).slice(0, 10)}` : 'No recurring Stripe period'}</strong>
      <p>{dollars(report.monthlyPrice, true)}/month · Quotas reset on the first of the UTC month.</p></div></div></section>
    <section className="dash-card"><PanelTitle title="Plan comparison" detail="Stored prices and hard monthly allowances." /><div className="billing-plans">{plans.map((p) => <article key={p.code} data-current={p.code === sub.plan}>
      <header><h3>{planName(p.code)}</h3>{p.code === sub.plan && <span className="status-chip">Current plan</span>}</header><div className="plan-price">{dollars(p.base_price_micro_usd, true)}<small>/month</small></div>
      <dl className="detail-list"><div><dt>Monthly calls</dt><dd>{integer(p.monthly_call_limit)}</dd></div><div><dt>Monthly tokens</dt><dd>{integer(p.monthly_token_limit)}</dd></div>
        <div><dt>1M input tokens · audit</dt><dd>{dollars(p.input_rate_micro_per_million, true)}</dd></div><div><dt>1M output tokens · audit</dt><dd>{dollars(p.output_rate_micro_per_million, true)}</dd></div></dl>
      {p.code === sub.plan ? <button className="dash-button secondary" disabled>Current plan</button> : p.code === 'pro' ? <button className="dash-button primary" disabled={busy} onClick={() => openProvider('checkout')}>Upgrade with Stripe <ArrowUpRight size={14} /></button>
        : <button className="dash-button secondary" disabled={busy} onClick={() => mode === 'mock' ? setDowngrade(true) : openProvider('portal')}>Downgrade to Free →</button>}</article>)}</div></section>
    <section className="dash-card"><PanelTitle title="Monthly statements" detail="UTC periods. The audit total includes usage; the Stripe payment is recorded separately."><ReceiptText size={17} /></PanelTitle>
      {rows ? <div className="work-table-wrap"><table className="work-table invoice-table"><thead><tr>{['Period / plan', 'Base fee', 'Audited usage', 'Audit total', 'Provider paid', 'Status', 'Receipt'].map((x) => <th key={x} scope="col">{x}</th>)}</tr></thead><tbody>{rows.map((s) => <tr key={s.period_start}>
        <td data-col="Period / plan"><b>{s.period_start.slice(0, 7)}</b><small>{planName(s.plan)} · UTC</small></td><td data-col="Base fee">{dollars(s.base_fee_micro_usd, true)}</td><td data-col="Audited usage">{dollars(s.usage_cost_micro_usd)}</td>
        <td data-col="Audit total"><b>{dollars(s.base_fee_micro_usd + s.usage_cost_micro_usd)}</b></td><td data-col="Provider paid">{s.receipts.length ? dollars(s.receipts.reduce((n, r) => n + r.amount_paid_micro_usd, 0), true) : 'No receipt'}</td>
        <td data-col="Status"><span className="status-chip">{s.period_end <= usage.period_start ? 'Closed' : 'Draft'}</span>{s.status !== 'draft' && <small>{s.status}</small>}</td><td data-col="Receipt"><button className="inspect-row" onClick={() => setReceiptPeriod(s.period_start)}>View receipt</button></td></tr>)}</tbody></table></div> : <p className="empty-line">{unavailable ? 'Statements unavailable. Refresh reports to retry.' : 'Reading monthly statements…'}</p>}</section>
    <section className="dash-card"><PanelTitle title="Webhook preview" detail={mode === 'mock' ? 'Apply a local event to this mock workspace.' : 'Live entitlements update from signed Stripe events.'}><FlaskConical size={18} /></PanelTitle>
      {mode === 'mock' ? <div className="webhook-form"><label className="work-field">Local Stripe event<select value={event} onChange={(e) => setEvent(e.target.value as WebhookType)}>{webhookTypes.map((v) => <option key={v}>{v}</option>)}</select></label>
        <button className="dash-button secondary" disabled={busy || stale || requiresPro} onClick={() => deliver(event)}>Apply local event</button>{requiresPro && <p>Preview checkout.session.completed to activate Pro first.</p>}
        {delivery && <p role="status">Applied locally: <code>{delivery}</code> · {planName(sub.plan)} / {sub.status}</p>}</div> : <p className="empty-line">Switch to a mock workspace to preview events. Refresh reports after returning from Stripe.</p>}</section>
    {downgrade && <WorkspaceDialog title="Preview downgrade to Free?" close={() => setDowngrade(false)} locked={busy}><p>This applies customer.subscription.deleted locally. Existing usage stays on the ledger and Free limits take effect immediately.</p>
      <button className="dash-button secondary" disabled={busy} onClick={() => deliver('customer.subscription.deleted')}>Confirm local downgrade</button></WorkspaceDialog>}
    {selected && <BillingReceiptDrawer statement={selected} close={() => setReceiptPeriod('')} />}</div>;
}
