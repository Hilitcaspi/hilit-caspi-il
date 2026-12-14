import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  root: path.resolve(import.meta.dirname, ".."),
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
      "@shared": path.resolve(import.meta.dirname, "..", "shared"),
    },
  },
  test: {
    environment: "node",
    include: ["client/src/lib/personalMatchmakingLaunch.test.ts", "client/src/lib/personalMatchmakingWallet.test.ts", "client/src/lib/personalMatchmakingReceipt.test.ts"],
  },
});
