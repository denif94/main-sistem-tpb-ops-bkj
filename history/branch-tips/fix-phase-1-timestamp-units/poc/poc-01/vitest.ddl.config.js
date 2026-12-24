import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest(async () => ({
      wrangler: { configPath: "./wrangler.ddl-test.jsonc" }
    }))
  ],
  test: {
    setupFiles: ["./test/ddl-setup.js"],
    include: ["./test/ddl-draft.test.js", "./test/command-receipt.test.js", "./test/attachment-r2.test.js", "./test/architecture-sync-worker.test.js", "./test/firebase-id-token.test.js", "./test/device-lifecycle.test.js", "./test/daily-workload-simulation.ddl.js", "./test/daily-pending-scheduler.ddl.js", "./test/wita-time.test.js", "./test/reference-allocation.ddl.js", "./test/report-scheduler.ddl.js", "./test/report-schedule-service.ddl.js", "./test/receipt-retention.ddl.js", "./test/ticket-create-service.ddl.js", "./test/ticket-queue-service.ddl.js"],
    testTimeout: 300000,
    hookTimeout: 300000,
    fileParallelism: false,
    reporters: ["default", "junit"],
    outputFile: "./test-results/ddl-draft-junit.xml"
  }
});
