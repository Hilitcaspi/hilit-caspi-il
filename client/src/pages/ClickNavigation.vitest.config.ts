import { defineConfig } from "vitest/config";
import path from "node:path";
const root = path.resolve(import.meta.dirname, "../../..");
export default defineConfig({
  root,
  resolve: { alias: { "@": path.join(root, "client/src"), "@shared": path.join(root, "shared") } },
  esbuild: { jsx: "automatic" },
  test: {
    environment: "jsdom",
    include: ["client/src/pages/ClickNavigation.test.ts", "client/src/pages/CRMClickRecommendations.test.ts"],
    pool: "forks", poolOptions: { forks: { singleFork: true } },
  },
});
