// A bundler config named with a name of its own (`rspack.config.prod.js`,
// `webpack.config.production.js`) and kept in a folder of its own names its entries relative to the
// folder the build runs in, the nearest folder with a package.json; the config's own folder is still
// read. Synthetic trees only.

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
  const root = tempDir("bundlernames");
  dirs.push(root);
  writeTree(root, spec);
  return runScan({ target: root, config: defaultConfig(), experimental: false }).findings.map((f) => `${f.ruleId} ${f.certainty} ${f.location.file}:${f.location.startLine}`);
}

const INIT = [
  'import * as Sentry from "@sentry/browser";',
  `Sentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 0.5, integrations: [Sentry.replayIntegration({ maskAllText: false })] });`,
  "",
].join("\n");

function pkg(prefix = ""): TreeSpec {
  return {
    [`${prefix}package.json`]: JSON.stringify({ name: "app", version: "1.0.0", private: true, dependencies: SB }),
    [`${prefix}package-lock.json`]: JSON.stringify({ name: "app", lockfileVersion: 3, packages: { "": { name: "app", dependencies: SB }, "node_modules/@sentry/browser": { version: "10.51.0" } } }),
  };
}

describe("bundler configs with a name of their own, entries from the package's folder", () => {
  it("rspack.config.js at the package's root", () => {
    expect(scan({ ...pkg(), "rspack.config.js": 'module.exports = { entry: "./src/index.js" };\n', "src/index.js": INIT })).toEqual(["SR-001 code src/index.js:2"]);
  });

  it("a config with two name parts in a folder of its own, its entry relative to the package's folder", () => {
    const config = 'module.exports = { entry: { main: "./web/main.js" } };\n';
    expect(scan({ ...pkg(), "rspack/rspack.config.django.prod.js": config, "web/main.js": INIT })).toEqual(["SR-001 code web/main.js:2"]);
  });

  it("the config's own folder is still read", () => {
    const config = 'module.exports = { entry: "./entry.js" };\n';
    expect(scan({ ...pkg(), "tools/webpack.config.prod.js": config, "tools/entry.js": INIT })).toEqual(["SR-001 code tools/entry.js:2"]);
  });

  it("the nearest package.json's folder, not the repository's root", () => {
    const config = 'module.exports = { entry: "./src/main.js" };\n';
    const spec = { ...pkg(), ...pkg("apps/web/"), "apps/web/config/webpack.config.prod.js": config, "src/main.js": INIT, "apps/web/src/main.js": INIT };
    expect(scan(spec)).toEqual(["SR-001 unresolved src/main.js:2", "SR-001 code apps/web/src/main.js:2"].sort());
  });

  it("an entry that names no file from either folder reaches nothing", () => {
    const config = 'module.exports = { entry: "./web/main.js" };\n';
    expect(scan({ ...pkg(), "config/rspack.config.prod.js": config, "src/main.js": INIT })).toEqual(["SR-001 unresolved src/main.js:2"]);
  });

  it("a file only named like a config is not one", () => {
    const config = 'module.exports = { entry: "./src/main.js" };\n';
    expect(scan({ ...pkg(), "rspack.configuration.js": config, "src/main.js": INIT })).toEqual(["SR-001 unresolved src/main.js:2"]);
  });
});
