import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // headless Chromium for server-side PDF export must not be bundled
  // `next upgrade --agent` defaults to security-only upgrades for this app
  experimental: {
    agentUpgrade: "security",
    // the browser keeps each visited page for 60 s (5 min when loaded ahead on hover), so going back to a page is
    // instant; switching client and every change (server actions call revalidatePath) clears it
    staleTimes: { dynamic: 60, static: 300 },
  },
  serverExternalPackages: ["@sparticuz/chromium", "puppeteer-core"],
  // @sparticuz/chromium loads its compressed browser from bin/ at runtime; file tracing can't see
  // that dynamic path, so include it explicitly for the PDF functions (report export, integration setup guides).
  outputFileTracingIncludes: {
    "/api/report/pdf": ["./node_modules/@sparticuz/chromium/bin/**"],
    "/api/org/guides/*": ["./node_modules/@sparticuz/chromium/bin/**"],
  },
  // Every page is per-user and reads auth cookies, so Cache Components /
  // partial prefetching (enabled by the scaffold) are intentionally off.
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
