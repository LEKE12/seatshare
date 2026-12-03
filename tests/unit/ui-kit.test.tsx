import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Avatar, Button, Chip, EmptyState, RouteLine } from "@/components/ui";

describe("ui kit", () => {
  it("Avatar shows initials, fallback and photo", () => {
    expect(renderToStaticMarkup(<Avatar name="Bisi Lawal" />)).toContain("BL");
    expect(renderToStaticMarkup(<Avatar name="Bisi L." />)).toContain("BL");
    expect(renderToStaticMarkup(<Avatar name="" />)).toContain("?");
    const html = renderToStaticMarkup(<Avatar name="Bisi Lawal" photoUrl="/p.jpg" />);
    expect(html).toContain("<img");
    expect(html).toContain('alt="Bisi Lawal photo"');
  });

  it("Button renders button or link", () => {
    const b = renderToStaticMarkup(<Button>Go</Button>);
    expect(b).toContain("<button");
    expect(b).toContain('type="button"');
    const a = renderToStaticMarkup(<Button href="/x">Go</Button>);
    expect(a).toContain("<a");
    expect(a).toContain('href="/x"');
    expect(renderToStaticMarkup(<Button variant="danger">Go</Button>)).toContain("bg-danger");
  });

  it("RouteLine labels pickup and drop-off in order", () => {
    const html = renderToStaticMarkup(
      <RouteLine
        stops={[
          { name: "Ikeja" },
          { name: "Maryland", role: "pickup" },
          { name: "Marina", role: "dropoff" },
        ]}
      />,
    );
    expect(html.indexOf("Ikeja")).toBeLessThan(html.indexOf("Maryland"));
    expect(html.indexOf("Maryland")).toBeLessThan(html.indexOf("Marina"));
    expect(html).toContain("Your pickup");
    expect(html).toContain("Your drop-off");
  });

  it("Chip and EmptyState render", () => {
    expect(renderToStaticMarkup(<Chip tone="accent">Save ₦650 vs bus</Chip>)).toContain("bg-accent-soft");
    expect(renderToStaticMarkup(<EmptyState title="No bookings yet" />)).toContain("No bookings yet");
  });
});
