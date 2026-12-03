/**
 * A Google Static Maps image. Renders nothing without the browser key (dev and test). A plain <img> is used because the
 * URL is an external, per-request image, so next/image optimisation and remotePatterns config would add nothing.
 * The referrer policy is "origin": the browser key is restricted by HTTP referrer, so Google needs the origin, while the
 * path (the share token) is never sent. It overrides the page-level no-referrer on /share/[token].
 */
export function StaticMap({ lat, lng, apiKey = process.env.NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY, label = "Map of the driver's last location", className = '' }: {
  lat: number; lng: number; apiKey?: string; label?: string; className?: string;
}) {
  if (!apiKey) return null;
  const at = `${lat},${lng}`;
  const q = new URLSearchParams({ center: at, zoom: '15', size: '600x300', scale: '2', markers: at, key: apiKey });
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={`https://maps.googleapis.com/maps/api/staticmap?${q}`} alt={label} width={600} height={300}
      className={`h-auto w-full rounded-2xl ${className}`} loading="lazy" referrerPolicy="origin" />
  );
}
