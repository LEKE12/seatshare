import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ShareView } from "@/app/share/[token]/live";

const trip = {
  driver: "Bisi L.",
  car: "silver Toyota Corolla",
  plate: "T123456XY",
  route: "Gbagada → Marina",
  status: "on_the_way" as const,
  freshness: { state: "stale" as const, ageSeconds: 400, nearStop: "Yaba", label: "Last seen 7 min ago near Yaba" },
};

describe("share view", () => {
  it("shows only the listed fields and no phone-like digit runs", () => {
    const html = renderToStaticMarkup(<ShareView trip={trip} />);
    expect(html).toContain("Bisi L.");
    expect(html).toContain("Last seen 7 min ago near Yaba");
    expect(html).toContain("T123456XY");
    expect(html).not.toMatch(/\d{7,}/);
    expect(html).not.toMatch(/Live/);
  });
});
