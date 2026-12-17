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
  experimental: {
    serverActions: { allowedOrigins: extraOrigins() },
  },
};

export default nextConfig;
