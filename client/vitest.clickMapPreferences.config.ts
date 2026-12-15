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
      "client/src/components/ClickMapFrontend.test.ts",
      "client/src/components/ClickMapInteractions.test.ts",
      "client/src/components/ClickMapCompletionInteractions.test.ts",
      "client/src/components/ClickMapPreferencesInteractions.test.ts",
      "client/src/components/ClickMapRefinementInteractions.test.ts",
      "client/src/components/ClickMapStaff.test.ts",
    ],
    pool: "forks",
    poolOptions: { forks: { singleFork: true } },
  },
});
