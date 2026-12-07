import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  experimental: {
    // Cache router hasil prefetch halaman dinamis selama 30 detik, supaya
    // pindah antar tab terasa instan (tanpa fetch ulang) bila baru saja dimuat.
    // Server Action (absen dll.) tetap me-revalidate path terkait.
    staleTimes: {
      dynamic: 30,
      static: 180,
    },
  },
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
