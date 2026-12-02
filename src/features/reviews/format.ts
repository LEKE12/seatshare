/** "4.8 · 23 trips", "5.0 · 1 trip", "3 trips" (not rated yet) or "New". */
export function reputationLabel(r: {
  avg: number | null;
  trips: number;
}): string {
  const trips = `${r.trips} trip${r.trips === 1 ? "" : "s"}`;
  if (r.avg === null) return r.trips > 0 ? trips : "New";
  return `${r.avg.toFixed(1)} · ${trips}`;
}
