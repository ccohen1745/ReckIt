import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Native/wasm packages that must not be bundled by webpack/turbopack.
  serverExternalPackages: ["@electric-sql/pglite"],
  // Letterhead statement templates are read from disk at runtime — make sure
  // they ship with the serverless function bundle.
  outputFileTracingIncludes: {
    "/api/statement-xlsx": ["./templates/statements/**/*"],
  },
};

export default nextConfig;
