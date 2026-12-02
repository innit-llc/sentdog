// Named imports through a local module that re-exports the SDK, reached by a path alias or by a
// workspace package name, are traced to the SDK and reported.

import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { defaultConfig } from "../../src/config/config.ts";
import { runScan } from "../../src/pipeline.ts";
import { tempDir, writeTree, type TreeSpec } from "../harness/tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const SB = { "@sentry/browser": "10.51.0" };
const DSN = "https://public@o1.ingest.example.io/1";
const named = (from: string): string =>
  `import { init, replayIntegration } from "${from}";\ninit({ dsn: "${DSN}", replaysSessionSampleRate: 1, integrations: [replayIntegration({ maskAllText: false })] });\n`;

function scan(spec: TreeSpec): string[] {
  const root = tempDir("reexport");
  dirs.push(root);
  writeTree(root, spec);
  return runScan({ target: root, config: defaultConfig(), experimental: false }).findings.map((f) => `${f.ruleId} ${f.certainty} ${f.location.file}:${f.location.startLine}`);
}

const lock = (importers: Record<string, unknown>): string =>
  JSON.stringify({ name: "app", lockfileVersion: 3, packages: { ...importers, "node_modules/@sentry/browser": { version: "10.51.0" } } });

describe("NEW-X: a named import through a local re-export of the SDK", () => {
  it("through a tsconfig path alias", () => {
    const got = scan({
      "package.json": JSON.stringify({ name: "app", version: "1.0.0", main: "src/main.ts", dependencies: SB }),
      "package-lock.json": lock({ "": { name: "app", dependencies: SB } }),
      "tsconfig.json": JSON.stringify({ compilerOptions: { baseUrl: ".", paths: { "@/*": ["src/*"] } } }),
      "src/main.ts": named("@/lib/obs"),
      "src/lib/obs.ts": `export * from "@sentry/browser";\n`,
    });
    expect(got).toEqual(["SR-001 code src/main.ts:2"]);
  });

  it("through a workspace package", () => {
    const got = scan({
      "package.json": JSON.stringify({ name: "monorepo", private: true, workspaces: ["apps/*", "packages/*"] }),
      "package-lock.json": lock({ "": { name: "monorepo" }, "apps/web": { name: "web", dependencies: { "@acme/obs": "*" } }, "packages/obs": { name: "@acme/obs", dependencies: SB } }),
      "apps/web/package.json": JSON.stringify({ name: "web", private: true, main: "src/main.js", dependencies: { "@acme/obs": "*" } }),
      "apps/web/src/main.js": named("@acme/obs"),
      "packages/obs/package.json": JSON.stringify({ name: "@acme/obs", main: "src/index.js", dependencies: SB }),
      "packages/obs/src/index.js": `export * from "@sentry/browser";\n`,
    });
    expect(got.length).toBe(1);
    expect(got[0]).toMatch(/^SR-001 (code|sdk-default|vendor-default|unresolved) apps\/web\/src\/main\.js:2$/);
  });

  it("a registry package of the same shape is not mistaken for a local one", () => {
    const got = scan({
      "package.json": JSON.stringify({ name: "app", version: "1.0.0", main: "src/main.ts", dependencies: { ...SB, "@other/obs": "1.0.0" } }),
      "package-lock.json": lock({ "": { name: "app", dependencies: SB } }),
      "src/main.ts": named("@other/obs"),
    });
    expect(got).toEqual([]);
  });
});
