import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest(async () => {
      const migrations = await readD1Migrations("./migrations");
      return {
        wrangler: { configPath: "./wrangler.jsonc" },
        miniflare: { bindings: { TEST_MIGRATIONS: migrations } }
      };
    })
  ],
  test: {
    setupFiles: ["./test/setup.js"],
    include: ["test/**/*.test.js"],
    testTimeout: 120000,
    hookTimeout: 120000,
    fileParallelism: false
  }
});
