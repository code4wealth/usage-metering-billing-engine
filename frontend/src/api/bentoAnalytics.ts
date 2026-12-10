import type { PeriodUsage } from './overview';
/** Never infer unreported ingress, replay, rejection or historical comparisons. */
export function bentoSeries(usage: PeriodUsage) {
  const days = usage.last_seven_days.filter(d => d.day >= usage.period_start && d.day < usage.period_end).slice().sort((a,b) => a.day.localeCompare(b.day));
  const sum = days.reduce((n,d) => n + d.calls, 0);
  const consistent = sum <= usage.api_calls_used;
  let running = Math.max(0, usage.api_calls_used - sum);
  return { days, consistent, quota: days.map(d => { running += d.calls; return { day: d.day, value: running, percent: usage.api_calls_limit > 0 ? running / usage.api_calls_limit * 100 : 100 }; }) };
}
export function ledgerInspection(hash: string): '429' | 'replayed' | 'all' {
  const value = new URLSearchParams(hash.split('?')[1] ?? '').get('inspect');
  return value === '429' || value === 'replayed' ? value : 'all';
}
