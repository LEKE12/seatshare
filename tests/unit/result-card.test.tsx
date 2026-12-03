import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ResultCard } from "@/app/search/result-card";
import { reputationLabel } from "@/features/reviews/format";
import type { SearchResult } from "@/features/search/search";

const base: SearchResult = {
  instanceId: "i1", tripId: "t1", driverName: "Bisi L.", driverPhotoUrl: null, car: "Toyota Camry",
  pickupName: "Ikeja", pickupPosition: 0, pickupAt: new Date("2026-12-04T05:45:00Z"),
  dropoffName: "Marina", dropoffPosition: 2, seatsLeft: 2, segmentM: 30000, seatPriceKobo: 150000, bookingFeeKobo: 10000,
  busSavingKobo: 65000, womenOnly: true, flags: [], bookingMode: "approve", rating: { avg: null, trips: 0 },
  visibility: "public", companyName: null,
};

describe("ResultCard", () => {
  it("shows saving, reputation, initials, mode and women-only", () => {
    const html = renderToStaticMarkup(<ResultCard r={base} />);
    expect(html).toContain("Save ₦650 vs bus");
    expect(html).toContain(reputationLabel(base.rating));
    expect(html).toContain("BL");
    expect(html).toContain("Driver approves");
    expect(html).toContain("Women only");
    expect(html).toContain("View ride");
    expect(html).toContain("+ ₦100 booking fee at checkout");
  });

  it("hides the saving chip when null", () => {
    expect(renderToStaticMarkup(<ResultCard r={{ ...base, busSavingKobo: null }} />)).not.toContain("vs bus");
  });

  it("shows a brand company badge and no fee on a member's group trip", () => {
    const html = renderToStaticMarkup(<ResultCard r={{ ...base, visibility: "group", companyName: "Acme Ltd", bookingFeeKobo: 0 }} />);
    expect(html).toContain("Acme Ltd staff");
    expect(html).toContain("No booking fee for company staff");
    expect(html).not.toContain("booking fee at checkout");
  });

  it("shows no company badge to a non-member on a both trip", () => {
    const html = renderToStaticMarkup(<ResultCard r={{ ...base, visibility: "both", companyName: null }} />);
    expect(html).not.toContain("staff</span>");
    expect(html).toContain("+ ₦100 booking fee at checkout");
  });
});
