import { useState } from 'react';
import { ArrowRight, CreditCard, KeyRound, Play } from 'lucide-react';
import { sampleTokens } from '../api/contracts';
import type { MeteredCall } from '../api/contracts';
import { billingPaused, dollars, maskedPrefix, planName } from '../api/overview';
import type { DashboardConnection, DashboardReport, HistoryPage } from '../api/overview';
import { LedgerTable } from './OverviewDashboard';
import { useRequest } from './ui';

export function LedgerView({ first, load, onError }: { first: HistoryPage; load: DashboardConnection['history']; onError: (reason: unknown) => void }) {
  const [history, setHistory] = useState(first);
  const { run, busy } = useRequest();
  function more() {
    const cursor = history.next_cursor;
    if (!cursor) return;
    void run(async (signal) => {
      const next = await load(cursor, signal);
      if (!signal.aborted) setHistory({ items: [...history.items, ...next.items], next_cursor: next.next_cursor });
    }, onError);
  }
  return <section className="activity-panel dash-card"><header><h2>Metered requests</h2><span className="view-meta">Newest first · UTC</span></header>
    <LedgerTable rows={history.items} />
    {history.next_cursor && <div className="view-footer"><button className="dash-button secondary" onClick={more} disabled={busy}>Load older requests <ArrowRight size={14} /></button></div>}</section>;
}

export function SimulatorView({ call, onSimulate, busy }: { call: MeteredCall | null; onSimulate: () => void; busy: boolean }) {
  return <section className="dash-card workspace-view"><span className="view-meta">POST /v1/usage/simulate</span><h2>500-token test call</h2>
    <p>This preset meters 120 input tokens and 380 output tokens against your current quota.</p><pre className="request-code">{JSON.stringify(sampleTokens, null, 2)}</pre>
    <button className="dash-button primary" onClick={onSimulate} disabled={busy}><Play size={14} />Send metered call</button>
    {call && <div className="tool-result" role="status"><div className="console-label">Response <span>200 OK</span></div><pre>{JSON.stringify(call, null, 2)}</pre></div>}</section>;
}

export function KeysView({ report }: { report: DashboardReport }) {
  return <section className="dash-card workspace-view"><h2>Workspace key prefixes</h2><p>Only public prefixes are listed. The secret is shown once, when a key is issued.</p>
    <ul className="key-list">{report.keys.map((key) => <li key={key.id}><KeyRound size={16} /><div><code>{maskedPrefix(key.prefix)}</code>{key.label && <p>{key.label}</p>}</div>
      <span>{key.status}</span></li>)}</ul>{!report.keys.length && <p>No keys listed.</p>}</section>;
}

export function BillingView({ report }: { report: DashboardReport }) {
  return <section className="dash-card workspace-view"><span className="view-meta"><CreditCard size={15} />Current subscription</span><h2>{planName(report.subscription.plan)} plan · {report.subscription.status}</h2>
    <dl className="billing-breakdown"><div><dt>Monthly plan price</dt><dd>{dollars(report.monthlyPrice, true)}</dd></div><div><dt>Current period flat fee</dt><dd>{dollars(report.billing.base_fee_micro_usd)}</dd></div>
      <div><dt>Metered usage · audit only</dt><dd>{dollars(report.billing.usage_cost_micro_usd)}</dd></div></dl>
    {billingPaused(report.subscription.status) && <p>Settle the outstanding Stripe invoice for this subscription. After Stripe confirms payment, refresh reports to check your metering status.</p>}</section>;
}
