import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  root: path.resolve(import.meta.dirname, "../../.."),
  resolve: { alias: {
    "@": path.resolve(import.meta.dirname, ".."),
    "@shared": path.resolve(import.meta.dirname, "../../../shared"),
  } },
  esbuild: { jsx: "automatic" },
  test: {
    environment: "jsdom",
    include: [
      "client/src/components/ClickSystemRecommendations.test.ts",
      "client/src/components/ClickCandidatesDisclosure.test.ts",
      "client/src/pages/CRMClickRecommendations.test.ts",
    ],
    pool: "forks",
    poolOptions: { forks: { singleFork: true } },
  },
});
