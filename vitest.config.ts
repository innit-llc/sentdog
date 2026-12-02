import { readFileSync } from "node:fs";
import { defineConfig } from "vitest/config";

const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string };

export default defineConfig({
  define: { __TOOL_VERSION__: JSON.stringify(pkg.version) },
  test: {
    include: ["test/**/*.test.ts"],
    // Fixtures are inputs to the scanner, never tests, even when a file is named like one.
    // Timing tests (test/timing/) run alone (`npm run test:timing`), never in the parallel run.
    exclude: ["test/fixtures/**", "node_modules/**", "dist/**", ...(process.env["SENTDOG_TIMING"] === "1" ? [] : ["test/timing/**"])],
    globalSetup: ["test/harness/global-setup.ts"],
    // Test mode: a floor finding the cross-file reading lost makes the CLI exit 2.
    env: { SENTDOG_INVARIANT: "strict" },
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
