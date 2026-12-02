import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Selfie uploads go through server actions (default limit is 1 MB).
  experimental: { serverActions: { bodySizeLimit: '6mb' } },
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
