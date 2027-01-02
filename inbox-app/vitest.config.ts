import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // The web app's own "@/..." imports, so its route handlers and helpers can be loaded by tests in apps/web/test.
  resolve: { alias: { "@": fileURLToPath(new URL("./apps/web", import.meta.url)) } },
  // apps/web/tsconfig.json keeps JSX for Next to compile; tests that load a .tsx file need it compiled here.
  oxc: { jsx: { runtime: "automatic" } },
  test: {
    include: ["packages/*/test/**/*.test.ts", "apps/worker/test/**/*.test.ts", "apps/web/test/**/*.test.ts"],
    // DB-backed suites share one test database, so run files one at a time.
    fileParallelism: false,
    // Generous: the longest tests take a few seconds alone, and several times that on a busy machine.
    testTimeout: 60000,
    // The same for what runs before them: setting up the whole database.
    hookTimeout: 60000,
  },
});
