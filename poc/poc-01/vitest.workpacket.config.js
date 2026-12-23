import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest(async () => ({
      wrangler: { configPath: "./wrangler.workpacket-test.jsonc" }
    }))
  ],
  test: {
    setupFiles: ["./test/workpacket-setup.js"],
    include: ["./test/work-packet-model.test.js"],
    testTimeout: 300000,
    hookTimeout: 300000,
    fileParallelism: false,
    reporters: ["default", "junit"],
    outputFile: "./test-results/work-packet-junit.xml"
  }
});
