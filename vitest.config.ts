import path from "node:path";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest(async () => {
      const migrationsPath = path.join(__dirname, "migrations");
      const migrations = await readD1Migrations(migrationsPath);

      return {
        remoteBindings: false,
        wrangler: { configPath: "./wrangler.jsonc" },
        miniflare: {
          kvNamespaces: ["CHAT_KV"],
          bindings: {
            TEST_MIGRATIONS: migrations,
            ADMIN_PASSWORD: "test-admin-password-123",
            BOT_API_TOKEN: "test-bot-token-secret",
            IOS_ADMIN_API_KEY: "test-ios-admin-key-32chars-00001",
            IOS_PICKER_API_KEY: "test-ios-picker-key-32chars-0002",
            MCP_READ_API_KEY: "test-mcp-readonly-key-32chars-03",
          },
        },
      };
    }),
  ],
  test: {
    setupFiles: ["./test/apply-migrations.ts"],
    include: ["test/**/*.test.ts"],
    exclude: ["node_modules/**", "dist/**", "fb-autopilot/**", "scraper-engine/**"],
  },
});
