// A constant imported through a workspace package subpath is read through the package's `exports`
// map, and a build-output path missing from the tree is read from the package's tsconfig `rootDir`
// when its `outDir` holds it. Synthetic trees only.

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

function scan(spec: TreeSpec): string[] {
  const root = tempDir("wsexports");
  dirs.push(root);
  writeTree(root, spec);
  return runScan({ target: root, config: defaultConfig(), experimental: false }).findings.map((f) => `${f.ruleId} ${f.certainty} ${f.location.file}:${f.location.startLine}`);
}

function monorepo(spec: string, pkg: Record<string, unknown>, files: TreeSpec): TreeSpec {
  return {
    "package.json": JSON.stringify({ name: "monorepo", private: true, workspaces: ["apps/*", "packages/*"] }),
    "package-lock.json": JSON.stringify({
      name: "monorepo",
      lockfileVersion: 3,
      packages: { "": { name: "monorepo" }, "apps/web": { name: "web", dependencies: SB }, "packages/kit": { name: "@acme/kit" }, "node_modules/@sentry/browser": { version: "10.51.0" } },
    }),
    "apps/web/package.json": JSON.stringify({ name: "web", private: true, main: "src/main.js", dependencies: { ...SB, "@acme/kit": "*" } }),
    "apps/web/src/main.js": [
      'import * as Sentry from "@sentry/browser";',
      `import { RECORDING } from "${spec}";`,
      `Sentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 0.5, integrations: [Sentry.replayIntegration(RECORDING)] });`,
      "",
    ].join("\n"),
    "packages/kit/package.json": JSON.stringify({ name: "@acme/kit", ...pkg }),
    ...files,
  };
}

const OPTIONS = "export const RECORDING = {\n  maskAllText: false,\n};\n";

describe("A4: workspace package subpaths", () => {
  it("an exact `exports` subpath key names the source file", () => {
    const got = scan(monorepo("@acme/kit/recording", { exports: { ".": "./src/index.ts", "./recording": "./src/recording/options.ts" } }, { "packages/kit/src/recording/options.ts": OPTIONS }));
    expect(got).toEqual(["SR-001 code packages/kit/src/recording/options.ts:2"]);
  });

  it("a condition object under the key is read (import before require; never types)", () => {
    const got = scan(
      monorepo("@acme/kit/recording", { exports: { "./recording": { types: "./src/recording/options.d.ts", import: "./src/recording/options.ts", require: "./cjs/options.cjs" } } }, {
        "packages/kit/src/recording/options.ts": OPTIONS,
      }),
    );
    expect(got).toEqual(["SR-001 code packages/kit/src/recording/options.ts:2"]);
  });

  it("a star pattern into build output absent from the tree is read from rootDir", () => {
    const got = scan(
      monorepo("@acme/kit/dist/recording/options", { exports: { "./dist/*": "./dist/*.js" } }, {
        "packages/kit/tsconfig.json": JSON.stringify({ compilerOptions: { rootDir: "src", outDir: "dist" } }),
        "packages/kit/src/recording/options.tsx": OPTIONS,
      }),
    );
    expect(got).toEqual(["SR-001 code packages/kit/src/recording/options.tsx:2"]);
  });

  it("without rootDir written in the package's tsconfig the build output is not guessed", () => {
    const got = scan(
      monorepo("@acme/kit/dist/recording/options", { exports: { "./dist/*": "./dist/*.js" } }, {
        "packages/kit/tsconfig.json": JSON.stringify({ compilerOptions: { outDir: "dist" } }),
        "packages/kit/src/recording/options.tsx": OPTIONS,
      }),
    );
    expect(got.filter((g) => g.includes(" code "))).toEqual([]);
  });

  it("a registry package of the same name shape is not read from the tree", () => {
    const got = scan(monorepo("@other/kit/recording", { exports: { "./recording": "./src/recording/options.ts" } }, { "packages/kit/src/recording/options.ts": OPTIONS }));
    expect(got.filter((g) => g.includes(" code "))).toEqual([]);
  });
});

describe("A4E: a package's own entry fields naming build output absent from the tree", () => {
  const AI = { ai: "7.0.184", "@ai-sdk/otel": "1.0.184" };
  function service(main: string, compilerOptions: Record<string, string>): TreeSpec {
    return {
      "package.json": JSON.stringify({ name: "service", version: "1.0.0", main, dependencies: AI }),
      "package-lock.json": JSON.stringify({
        name: "service",
        lockfileVersion: 3,
        packages: { "": { name: "service", dependencies: AI }, "node_modules/ai": { version: "7.0.184" }, "node_modules/@ai-sdk/otel": { version: "1.0.184" } },
      }),
      "tsconfig.json": JSON.stringify({ compilerOptions }),
      "src/index.ts": ['import { startTracing } from "./tracing";', 'import { answer } from "./answer";', "", "startTracing();", 'void answer("ping");', ""].join("\n"),
      "src/tracing.ts": ['import { registerTelemetry } from "ai";', 'import { OpenTelemetry } from "@ai-sdk/otel";', "", "export function startTracing() {", "  registerTelemetry(new OpenTelemetry());", "}", ""].join("\n"),
      "src/answer.ts": ['import { generateText } from "ai";', "", "export async function answer(prompt: string) {", '  return (await generateText({ model: "openai/gpt-4o-mini", prompt })).text;', "}", ""].join("\n"),
    };
  }

  it("`main` into outDir is read from rootDir: the source is the entry, and the setup decides the call it runs with", () => {
    expect(scan(service("dist/index.js", { rootDir: "src", outDir: "dist" }))).toEqual(["AI-001 sdk-default src/tracing.ts:5"]);
    expect(scan(service("dist/index", { rootDir: "src", outDir: "dist" }))).toEqual(["AI-001 sdk-default src/tracing.ts:5"]);
  });

  it("with outDir only the source is not guessed: no entry, so the setup stays unresolved", () => {
    expect(scan(service("dist/index.js", { outDir: "dist" }))).toEqual(["AI-001 unresolved src/tracing.ts:5"]);
  });
});
