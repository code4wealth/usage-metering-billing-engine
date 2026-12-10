import { CalendarDays, CheckCheck, CircleAlert } from 'lucide-react';
import { dollars, integer } from '../api/overview';
import type { DashboardReport } from '../api/overview';

export function LedgerHeatmapStrip({ report, selectDay }: { report: DashboardReport; selectDay: (day: string) => void }) {
  const { usage } = report, start = Date.parse(usage.period_start), end = Date.parse(usage.period_end);
  const daily = new Map(usage.month_days.map((d) => [d.day, d]));
  const days = Array.from({ length: (end - start) / 86400_000 }, (_, i) => new Date(start + i * 86400_000).toISOString().slice(0, 10));
  const peak = days.reduce((best, day) => (daily.get(day)?.calls ?? 0) > (daily.get(best)?.calls ?? 0) ? day : best, days[0]);
  const peakCalls = daily.get(peak)?.calls ?? 0, today = new Date().toISOString().slice(0, 10);
  const totals = usage.month_days.reduce((t, d) => ({ calls: t.calls + d.calls, input: t.input + d.input_tokens, output: t.output + d.output_tokens, cost: t.cost + d.cost_micro_usd }), { calls: 0, input: 0, output: 0, cost: 0 });
  const agrees = totals.calls === usage.api_calls_used && totals.input + totals.output === usage.tokens_used
    && totals.cost === report.billing.usage_cost_micro_usd;
  return <section className="dash-card heat-panel"><header className="panel-title"><div><span className="panel-marker"><CalendarDays size={14} />UTC calendar month</span><h2>{new Date(start).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })}</h2></div>
    <span className="count-label">{peakCalls ? `Peak ${peak.slice(5)} · ${integer(peakCalls)} calls` : 'No calls this month'}</span></header>
    <div className="heat-strip" aria-label="Daily recorded calls">{days.map((day) => {
      const n = daily.get(day)?.calls ?? 0, title = `${day} UTC: ${integer(n)} calls`;
      return <button key={day} title={title} aria-label={title} onClick={() => selectDay(day)} disabled={day > today} data-level={n ? Math.max(1, Math.ceil(4 * n / peakCalls)) : 0} data-today={day === today}><span>{day.slice(-2)}</span></button>;
    })}</div><dl className="audit-metrics">{[['Recorded calls', integer(totals.calls)], ['Input tokens', integer(totals.input)], ['Output tokens', integer(totals.output)], ['Ledger cost', dollars(totals.cost)]].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    <footer className="reconcile-line">{agrees ? <CheckCheck size={15} /> : <CircleAlert size={15} />}<span>{agrees ? 'Ledger matches quota counters and billing summary' : 'Reports differ; refresh to reconcile'} · {integer(usage.api_calls_used)} calls / {integer(usage.tokens_used)} tokens · {integer(report.billing.usage_cost_micro_usd)} µ$ on summary</span></footer></section>;
}
