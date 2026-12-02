import { describe, expect, it } from "vitest";
import { locationFreshness } from "@/features/tripday/freshness";

const stops = [
  { name: "Gbagada Phase 2", lat: 6.5527, lng: 3.3871 },
  { name: "Yaba (Sabo)", lat: 6.5158, lng: 3.3811 },
  { name: "Marina", lat: 6.4505, lng: 3.3958 },
];
const now = new Date("2026-12-03T06:00:00Z");
const near = { lat: 6.5165, lng: 3.3815 };

describe("locationFreshness", () => {
  it("30 s old is live and names the nearest stop", () => {
    const f = locationFreshness(
      { ...near, recordedAt: new Date(now.getTime() - 30_000) },
      stops,
      now,
      120,
    );
    expect(f.state).toBe("live");
    expect(f.ageSeconds).toBe(30);
    expect(f.nearStop).toBe("Yaba (Sabo)");
    expect(f.label).toBe("Live · near Yaba (Sabo)");
  });
  it("240 s old with stale 120 is stale, never Live", () => {
    const f = locationFreshness(
      { ...near, recordedAt: new Date(now.getTime() - 240_000) },
      stops,
      now,
      120,
    );
    expect(f.state).toBe("stale");
    expect(f.label).toBe("Last seen 4 min ago near Yaba (Sabo)");
  });
  it("exactly the stale limit is still live; one second more is stale", () => {
    const at = (s: number) =>
      locationFreshness(
        { ...near, recordedAt: new Date(now.getTime() - s * 1000) },
        stops,
        now,
        120,
      ).state;
    expect(at(120)).toBe("live");
    expect(at(121)).toBe("stale");
  });
  it("no location is none", () => {
    const f = locationFreshness(null, stops, now, 120);
    expect(f).toEqual({
      state: "none",
      ageSeconds: null,
      nearStop: null,
      label: "Waiting for the driver's location",
    });
  });
});
