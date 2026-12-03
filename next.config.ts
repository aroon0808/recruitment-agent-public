import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // profile.md is read with fs at runtime, so it must be traced into the serverless bundle.
  outputFileTracingIncludes: { "/api/**": ["./profile.md"] },
  // No cacheComponents / partial prerendering: a nonce-based CSP needs every page rendered per request.
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Frame-Options", value: "DENY" },
        ],
      },
    ];
  },
};

export default nextConfig;
