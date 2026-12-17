import { defineConfig } from "vitest/config";
import { fromThisMachine } from "./server/server.ts";

// The proxy follows the same PORT the file server reads, so a documented override still reaches it.
const apiPort = process.env.PORT ?? "5179";

export default defineConfig({
  server: {
    // The private statement cache sits under the served root; only the local server's loopback-only API may hand it out.
    fs: { deny: [".env", ".env.*", "*.{crt,pem}", "**/.git/**", "**/content/private/**"] },
    proxy: {
      "/api": {
        target: `http://127.0.0.1:${apiPort}`,
        // Started with --host, the dev server would pass any visitor's request on from this machine's own address.
        bypass: (req) => (req.url?.startsWith("/api/statements") && !fromThisMachine(req.socket.remoteAddress) ? false : undefined),
      },
    },
  },
  test: { include: ["tests/**/*.test.ts"] },
});
