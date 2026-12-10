import type { PeriodUsage } from './overview';

/** End-of-day cumulative totals only for the dates actually returned by the API. */
export function monthTokenSeries(usage: PeriodUsage) {
  const days = [...usage.last_seven_days].filter((day) => day.day >= usage.period_start && day.day < usage.period_end).sort((a, b) => a.day.localeCompare(b.day));
  const windowTokens = days.reduce((total, day) => total + day.input_tokens + day.output_tokens, 0);
  const opening = Math.max(0, usage.tokens_used - windowTokens);
  let cumulative = opening;
  return { opening, points: days.map((day) => {
    cumulative += day.input_tokens + day.output_tokens;
    return { day: day.day, cumulative, daily: day.input_tokens + day.output_tokens };
  }), consistent: windowTokens <= usage.tokens_used };
}

/** Money formatting remains integer based; do not use a floating USD conversion. */
export function exactMicroUsd(value: number) {
  return `$${Math.trunc(value / 1_000_000).toLocaleString('en-US')}.${String(value % 1_000_000).padStart(6, '0')}`;
}
