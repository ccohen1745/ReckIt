import type { NextConfig } from "next";

// When ReckIt is served through another domain (a Vercel project that
// rewrites to the Railway app), the browser's Origin is that domain, not the
// Railway host. Server Actions reject a mismatched origin unless it is listed
// here. APP_BASE_URL is the public address; read at build time.
function extraOrigins(): string[] {
  const hosts = new Set<string>();
  for (const v of [process.env.APP_BASE_URL, ...(process.env.EXTRA_ORIGINS ?? "").split(",")]) {
    if (!v?.trim()) continue;
    try {
      hosts.add(new URL(v.includes("://") ? v.trim() : `https://${v.trim()}`).host);
    } catch {
      // ignore malformed entries
    }
  }
  return [...hosts];
}

const nextConfig: NextConfig = {
  // Native/wasm packages that must not be bundled by webpack/turbopack.
  serverExternalPackages: ["@electric-sql/pglite"],
  poweredByHeader: false,
  async headers() {
    return [
      {
        // Receipt files set their own policy (a PDF can't open under
        // object-src 'none'), so they are left out here.
        source: "/:path((?!api/receipts/).*)",
        headers: [
          // Nobody may frame ReckIt (clickjacking); Plaid Link frames itself
          // inside our page, which these rules don't affect.
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
      {
        source: "/api/receipts/:id",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
    ];
  },
  experimental: {
    serverActions: { allowedOrigins: extraOrigins() },
  },
};

export default nextConfig;
