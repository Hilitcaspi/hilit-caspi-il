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
  esbuild: { jsx: "automatic" },
  test: {
    environment: "jsdom",
    include: [
      "client/src/components/PersonalMatchmakingCandidates.test.ts",
      "client/src/components/PersonalMatchmakingPurchases*.test.ts",
      "client/src/components/ClickMapQuickShare*.test.ts",
      "client/src/components/ClickCandidatesDisclosure.test.ts",
      "client/src/components/WaitingMemberProfileClick.test.ts",
      "client/src/lib/personalMatchmakingCandidatePresentation.test.ts",
      "client/src/lib/personalMatchmaking*Purchase*.test.ts",
      "client/src/lib/personalMatchmaking*Cycle*.test.ts",
    ],
    pool: "forks",
    poolOptions: { forks: { singleFork: true } },
  },
});
