import path from "node:path";
import type { NextConfig } from "next";

const apiOrigin = process.env.API_INTERNAL_URL ?? "http://localhost:3001";

const nextConfig: NextConfig = {
  // Traced standalone build keeps the runtime image small (§22, 250 MB budget).
  output: "standalone",
  // Monorepo: trace from the repo root or workspace deps are left out.
  outputFileTracingRoot: path.join(__dirname, "../../"),
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${apiOrigin}/:path*` }];
  },
};

export default nextConfig;
