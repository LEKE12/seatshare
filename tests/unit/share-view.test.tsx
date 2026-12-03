import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ShareView } from "@/app/share/[token]/live";

const trip = {
  driver: "Bisi L.",
  car: "silver Toyota Corolla",
  plate: "T123456XY",
  route: "Gbagada → Marina",
  status: "on_the_way" as const,
  freshness: { state: "stale" as const, ageSeconds: 400, nearStop: "Yaba", label: "Last seen 7 min ago near Yaba" },
  location: null,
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

  it("shows no map without a location or a browser key", () => {
    expect(renderToStaticMarkup(<ShareView trip={trip} />)).not.toContain("staticmap");
    expect(renderToStaticMarkup(<ShareView trip={{ ...trip, location: { lat: 6.5, lng: 3.4 } }} />)).not.toContain("staticmap");
  });

  it("shows the map for the last location when a browser key is set", () => {
    vi.stubEnv("NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY", "BROWSER");
    const html = renderToStaticMarkup(<ShareView trip={{ ...trip, location: { lat: 6.5, lng: 3.4 } }} />);
    expect(html).toContain("maps.googleapis.com/maps/api/staticmap");
    expect(html).toContain("center=6.5%2C3.4");
  });
  afterEach(() => vi.unstubAllEnvs());
});
