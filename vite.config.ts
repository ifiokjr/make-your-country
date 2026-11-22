import { defineConfig } from "vitest/config";

export default defineConfig({
  base: "./",
  server: { port: 5173, host: true },
  build: { target: "es2022", assetsInlineLimit: 0, chunkSizeWarningLimit: 700 },
  test: { include: ["tests/**/*.test.ts"], environment: "node", silent: false },
});
