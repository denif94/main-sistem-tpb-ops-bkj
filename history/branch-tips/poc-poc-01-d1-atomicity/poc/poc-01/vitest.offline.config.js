import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["./test/offline-indexeddb.test.js", "./test/secure-offline.test.js", "./test/offline-key-vault.test.js", "./test/offline-sync-engine.test.js"],
    fileParallelism: false,
    testTimeout: 30000,
    hookTimeout: 30000
  }
});
