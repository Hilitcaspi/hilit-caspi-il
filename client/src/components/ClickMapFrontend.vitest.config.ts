import { defineConfig } from "vitest/config";
import path from "node:path";

// pnpm exec vitest run --config client/src/components/ClickMapFrontend.vitest.config.ts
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
    environment: "node",
    include: [
      "client/src/components/ClickMapFrontend.test.ts",
      "client/src/components/ClickMapInteractions.test.ts",
      "client/src/components/ClickMapRefinementInteractions.test.ts",
      "client/src/components/ClickMapCompletionInteractions.test.ts",
    ],
  },
});
