import preact from "@preact/preset-vite";
import { defineConfig } from "vitest/config";
import { fromThisMachine, refuseStatementsFromElsewhere } from "./server/server.ts";

// The proxy follows the same PORT the file server reads, so a documented override still reaches it.
const apiPort = process.env.PORT ?? "5179";

export default defineConfig({
  plugins: [preact()],
  server: {
    // The private statement cache sits under the served root; only the local server's loopback-only API may hand it out.
    fs: { deny: [".env", ".env.*", "*.{crt,pem}", "**/.git/**", "**/content/private/**"] },
    proxy: {
      "/api": {
        target: `http://127.0.0.1:${apiPort}`,
        bypass: refuseStatementsFromElsewhere,
      },
    },
  },
  test: { include: ["tests/**/*.test.{ts,tsx}"] },
});
