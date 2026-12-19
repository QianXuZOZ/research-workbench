import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    testTimeout: 15000,
    hookTimeout: 15000,
    coverage: { reporter: ["text", "json-summary"] },
  },
  resolve: { alias: { "@": path.resolve(import.meta.dirname) } },
});
