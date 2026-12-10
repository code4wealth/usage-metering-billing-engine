/** Six UTC calendar months ending at the exclusive current-period boundary. */
export function activityCalendar(periodEnd: string) {
  const end = new Date(`${periodEnd}T00:00:00Z`);
  const first = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - 6, 1));
  const leading = (first.getUTCDay() + 6) % 7;
  const days: (string | null)[] = Array(leading).fill(null);
  for (let at = first.getTime(); at < end.getTime(); at += 86400_000) days.push(new Date(at).toISOString().slice(0, 10));
  return { first: first.toISOString().slice(0, 7), end: new Date(end.getTime() - 86400_000).toISOString().slice(0, 7), days };
}
