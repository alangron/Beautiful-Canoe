import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  // resvg ships a native binary, so it is loaded at run time rather than bundled.
  serverExternalPackages: ["@resvg/resvg-js"],
  // The print renderer reads these fonts from disk.
  outputFileTracingIncludes: { "/api/poster/print-file": ["./src/lib/poster/fonts/**"] },
};

export default nextConfig;
