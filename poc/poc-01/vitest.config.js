import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest(async () => {
      const migrations = await readD1Migrations("./migrations");
      return {
        wrangler: { configPath: "./wrangler.legacy-group.jsonc" },
        miniflare: { bindings: { TEST_MIGRATIONS: migrations } }
      };
    })
  ],
  test: {
    setupFiles: ["./test/setup.js"],
    include: ["test/**/*.test.js"],
    exclude: ["test/ddl-draft.test.js", "test/command-receipt.test.js", "test/offline-indexeddb.test.js", "test/attachment-r2.test.js", "test/work-packet-model.test.js", "test/architecture-sync-worker.test.js", "test/device-lifecycle.test.js"],
    testTimeout: 300000,
    hookTimeout: 300000,
    fileParallelism: false,
    reporters: ["default", "junit"],
    outputFile: "./test-results/junit.xml"
  }
});
