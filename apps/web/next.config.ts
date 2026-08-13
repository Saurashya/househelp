import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Traced standalone build keeps the runtime image small (§22, 250 MB budget).
  output: "standalone",
  // Monorepo: trace from the repo root or workspace deps are left out.
  outputFileTracingRoot: path.join(__dirname, "../../"),
};

export default nextConfig;
