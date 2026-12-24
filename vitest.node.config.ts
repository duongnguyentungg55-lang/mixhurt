import { defineConfig } from "vitest/config";

// Node-only run for pure-function tests (no workerd/miniflare), used when the
// Cloudflare pool cannot start on this host. `npm test` still uses the full D1 suite.
export default defineConfig({
  test: {
    environment: "node",
    include: [
      "test/fb-validator.test.ts",
      "test/broker-v2.test.ts",
      "test/telegram-admin.test.ts",
    ],
  },
});