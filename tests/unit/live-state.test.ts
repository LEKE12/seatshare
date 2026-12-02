import { describe, expect, it } from "vitest";
import { applyLocation, shouldSubscribe } from "@/features/tripday/live-state";
import { locationFreshness } from "@/features/tripday/freshness";

describe("live view state", () => {
  it("subscribes while scheduled or in progress, only for live bookings", () => {
    expect(shouldSubscribe(true, "scheduled")).toBe(true);
    expect(shouldSubscribe(true, "in_progress")).toBe(true);
    expect(shouldSubscribe(true, "completed")).toBe(false);
    expect(shouldSubscribe(false, "scheduled")).toBe(false);
  });
  it("a location arriving after mount flips scheduled to in_progress and renders Live", () => {
    const s0 = { instanceStatus: "scheduled", loc: null };
    const at = new Date("2026-12-03T05:50:00Z");
    const s1 = applyLocation(s0, {
      lat: 6.5165,
      lng: 3.3815,
      recordedAt: at.toISOString(),
    });
    expect(s1.instanceStatus).toBe("in_progress");
    const f = locationFreshness(
      { ...s1.loc!, recordedAt: new Date(s1.loc!.recordedAt) },
      [{ name: "Yaba (Sabo)", lat: 6.5158, lng: 3.3811 }],
      new Date(at.getTime() + 10_000),
      120,
    );
    expect(f.label).toBe("Live · near Yaba (Sabo)");
  });
  it("ignores an older event", () => {
    const s = applyLocation(
      {
        instanceStatus: "in_progress",
        loc: { lat: 1, lng: 1, recordedAt: "2026-12-03T05:51:00Z" },
      },
      { lat: 2, lng: 2, recordedAt: "2026-12-03T05:50:00Z" },
    );
    expect(s.loc!.lat).toBe(1);
  });
});
