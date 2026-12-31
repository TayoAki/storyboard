import type { NextConfig } from "next";

const config: NextConfig = {
  transpilePackages: ["@app/core", "@app/db", "@app/mail"],
  serverExternalPackages: ["pg"],
};

export default config;
