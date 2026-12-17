import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Uploads are resized client-side (images ~<1 MB) or capped at 4 MB (PDFs); stay under Vercel's ~4.5 MB request cap.
  experimental: { serverActions: { bodySizeLimit: '4.5mb' } },
  // The push service worker must never be served stale, and may only load our own scripts (Next PWA guide).
  async headers() {
    return [
      {
        source: '/sw.js',
        headers: [
          { key: 'Content-Type', value: 'application/javascript; charset=utf-8' },
          { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
          { key: 'Content-Security-Policy', value: "default-src 'self'; script-src 'self'" },
        ],
      },
    ];
  },
  // Dev only (ignored in production builds): lets a phone open the app through `pnpm phone`'s Cloudflare tunnel.
  allowedDevOrigins: ['*.trycloudflare.com'],
  // Required for Tailwind v4 under Turbopack (from create-next-app).
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
