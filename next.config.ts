import type { NextConfig } from "next";

const nextConfig: NextConfig = {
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
