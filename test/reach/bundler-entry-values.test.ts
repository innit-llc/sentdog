// A bundler config whose entry is built with path.resolve / path.join of __dirname and string
// segments (through constants) names its entry; a path that depends on the working directory or a
// value the resolver cannot read names none. Synthetic trees only.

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
  const root = tempDir("bundlerval");
  dirs.push(root);
  writeTree(root, spec);
  return runScan({ target: root, config: defaultConfig(), experimental: false }).findings.map((f) => `${f.ruleId} ${f.certainty} ${f.location.file}:${f.location.startLine}`);
}

const INIT = [
  'import * as Sentry from "@sentry/browser";',
  `Sentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 0.5, integrations: [Sentry.replayIntegration({ maskAllText: false })] });`,
  "",
].join("\n");

function tree(configName: string, config: string, files: TreeSpec = {}): TreeSpec {
  return {
    "package.json": JSON.stringify({ name: "app", version: "1.0.0", private: true, dependencies: SB }),
    "package-lock.json": JSON.stringify({ name: "app", lockfileVersion: 3, packages: { "": { name: "app", dependencies: SB }, "node_modules/@sentry/browser": { version: "10.51.0" } } }),
    [configName]: config,
    ...files,
  };
}

describe("A13: bundler entries built from path segments", () => {
  it("path.resolve of __dirname through constants, a directory giving its index file", () => {
    const config = [
      "const path = require('path');",
      "const ROOT_PATH = path.resolve(__dirname);",
      "const APP_PATH = path.resolve(ROOT_PATH, 'client');",
      "module.exports = { mode: 'production', entry: { app: APP_PATH } };",
      "",
    ].join("\n");
    expect(scan(tree("webpack.config.js", config, { "client/index.js": INIT }))).toEqual(["SR-001 code client/index.js:2"]);
  });

  it("path.join of __dirname and segments, in a descriptor's import", () => {
    const config = [
      "import { join } from 'node:path';",
      "export default { entry: { main: { import: join(__dirname, 'client', 'boot.js'), dependOn: 'shared' } } };",
      "",
    ].join("\n");
    expect(scan(tree("webpack.config.mjs", config, { "client/boot.js": INIT }))).toEqual(["SR-001 code client/boot.js:2"]);
  });

  it("the ES module form of the config's own folder", () => {
    const config = [
      "import path from 'node:path';",
      "import { fileURLToPath } from 'node:url';",
      "const here = path.dirname(fileURLToPath(import.meta.url));",
      "export default { build: { rollupOptions: { input: path.resolve(here, 'client/boot.ts') } } };",
      "",
    ].join("\n");
    expect(scan(tree("vite.config.ts", config, { "client/boot.ts": INIT }))).toEqual(["SR-001 code client/boot.ts:2"]);
  });

  it("a path that depends on the working directory names no entry", () => {
    const config = ["const path = require('path');", "module.exports = { entry: path.resolve(process.cwd(), 'client') };", ""].join("\n");
    expect(scan(tree("webpack.config.js", config, { "client/index.js": INIT }))).toEqual(["SR-001 unresolved client/index.js:2"]);
  });

  it("a `path` that is not the path module names no entry", () => {
    const config = ["const path = require('./my-paths');", "module.exports = { entry: path.resolve(__dirname, 'client') };", ""].join("\n");
    expect(scan(tree("webpack.config.js", config, { "client/index.js": INIT, "my-paths.js": "module.exports = {};\n" }))).toEqual(["SR-001 unresolved client/index.js:2"]);
  });
});
