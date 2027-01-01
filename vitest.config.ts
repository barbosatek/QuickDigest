import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/unit/**/*.test.ts"],
    passWithNoTests: false,
    environment: "happy-dom",
    coverage: {
      provider: "v8",
      reporter: ["text", "json-summary"],
      include: ["src/**/*.ts"],
      exclude: [
        "src/**/*.d.ts",
        "src/**/index.ts",
        "src/background.ts",
        "src/sidepanel/sidepanel.ts",
        "src/options/options.ts",
      ],
      thresholds: {
        lines: 90,
      },
    },
  },
});
