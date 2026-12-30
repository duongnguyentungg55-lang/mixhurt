import { defineConfig } from "vitest/config";

// Node-only run for pure-function tests (no workerd/miniflare), safe on Windows
// and fast CI checks. Run `npm run test:cf` on Linux/CI for the full D1 suite.
export default defineConfig({
  test: {
    environment: "node",
    include: [
      "test/fb-validator.test.ts",
      "test/fb-upload-hardening.test.ts",
      "test/product-lookup.test.ts",
      "test/broker-v2.test.ts",
      "test/gemini.test.ts",
      "test/cron-maintenance.test.ts",
      "test/hothit-proposals.test.ts",
      "test/messenger-guard.test.ts",
      "test/ingest-domain-guard.test.ts",
      "test/reconcile-d1.test.mjs",
      "test/worker-static-json-guard.test.mjs",
      "test/ios-apns.test.ts",
      "test/ecosystem-2027.test.ts",
      "test/seo-platform.test.ts",
    ],
  },
});