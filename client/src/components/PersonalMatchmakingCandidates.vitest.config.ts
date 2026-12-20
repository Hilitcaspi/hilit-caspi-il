import { defineConfig } from "vitest/config";
import path from "node:path";

// pnpm exec vitest run --config client/src/components/PersonalMatchmakingCandidates.vitest.config.ts
const root = path.resolve(import.meta.dirname, "../../..");
export default defineConfig({
  root,
  resolve: {
    alias: {
      "@": path.join(root, "client/src"),
      "@shared": path.join(root, "shared"),
    },
  },
  esbuild: { jsx: "automatic" },
  test: {
    environment: "jsdom",
    include: [
      "client/src/components/PersonalMatchmakingCandidates.test.ts",
      "client/src/components/PersonalMatchmakingPurchases.test.ts",
    ],
  },
});
