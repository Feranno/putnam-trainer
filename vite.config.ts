import preact from "@preact/preset-vite";
import { defineConfig } from "vitest/config";

// The proxy follows the same PORT the file server reads, so a documented override still reaches it.
const apiPort = process.env.PORT ?? "5179";

export default defineConfig({
  plugins: [preact()],
  server: { proxy: { "/api": `http://127.0.0.1:${apiPort}` } },
  test: { include: ["tests/**/*.test.{ts,tsx}"] },
});
