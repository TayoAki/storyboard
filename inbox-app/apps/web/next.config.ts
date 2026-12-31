import type { NextConfig } from "next";

const config: NextConfig = {
  transpilePackages: ["@app/core", "@app/db", "@app/mail"],
  serverExternalPackages: ["pg"],
  // Lets several dev servers or builds run side by side.
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
};

export default config;
