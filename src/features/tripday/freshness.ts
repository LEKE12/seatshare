export type Freshness = {
  state: "live" | "stale" | "none";
  ageSeconds: number | null;
  nearStop: string | null;
  label: string;
};

type Stop = { name: string; lat: number; lng: number };

function distanceM(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Live while the last position is at most `staleSeconds` old; otherwise "Last seen N min ago" (never "Live"). */
export function locationFreshness(
  loc: { lat: number; lng: number; recordedAt: Date } | null,
  stops: Stop[],
  now: Date,
  staleSeconds: number,
): Freshness {
  if (!loc)
    return {
      state: "none",
      ageSeconds: null,
      nearStop: null,
      label: "Waiting for the driver's location",
    };
  const ageSeconds = Math.max(
    0,
    Math.round((now.getTime() - loc.recordedAt.getTime()) / 1000),
  );
  let nearStop: string | null = null;
  let best = Infinity;
  for (const s of stops) {
    const d = distanceM(loc, s);
    if (d < best) {
      best = d;
      nearStop = s.name;
    }
  }
  const near = nearStop ? ` near ${nearStop}` : "";
  if (ageSeconds <= staleSeconds)
    return {
      state: "live",
      ageSeconds,
      nearStop,
      label: nearStop ? `Live · near ${nearStop}` : "Live",
    };
  const minutes = Math.max(1, Math.round(ageSeconds / 60));
  return {
    state: "stale",
    ageSeconds,
    nearStop,
    label: `Last seen ${minutes} min ago${near}`,
  };
}
