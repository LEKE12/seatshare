import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Uploads are resized client-side (images ~<1 MB) or capped at 4 MB (PDFs); stay under Vercel's ~4.5 MB request cap.
  experimental: { serverActions: { bodySizeLimit: '4.5mb' } },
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
