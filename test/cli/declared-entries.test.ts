// The configuration file's `entries`: the app's entry files, named by the user. A declared entry is
// an entry point as one found in the target is, so a tree with no entry the scan can find fails CI on
// a setting written in code once its entry is named. A declared path that does not exist, or that
// leaves the target, is a configuration error (exit 2) naming the file and the line.

import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { CONFIG_FILE_NAME } from "../../src/name.ts";
import { tempDir, writeTree, type TreeSpec } from "../harness/tree.ts";
import { runCli } from "../report/ci-tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const DEPS = { "@sentry/browser": "10.30.0" };
const NO_ENTRY: TreeSpec = {
  // No main, no HTML page, no bundler config, no framework: no entry the scan can find.
  "package.json": JSON.stringify({ name: "sample-app", version: "1.0.0", private: true, dependencies: DEPS }, null, 2),
  "package-lock.json": JSON.stringify({ name: "sample-app", lockfileVersion: 3, packages: { "": { name: "sample-app", dependencies: DEPS }, "node_modules/@sentry/browser": { version: "10.30.0" } } }, null, 2),
  "src/boot.ts": 'import "./monitoring";\n',
  "src/monitoring.ts": [
    'import * as Sentry from "@sentry/browser";',
    "Sentry.init({",
    '  dsn: "https://public@o1.ingest.example.io/1",',
    "  replaysSessionSampleRate: 0.5,",
    "  integrations: [Sentry.replayIntegration({ maskAllText: false })],",
    "});",
    "",
  ].join("\n"),
};

function tree(config: string | null, extra: TreeSpec = {}): string {
  const root = tempDir("declared-entries");
  dirs.push(root);
  writeTree(root, { ...NO_ENTRY, ...extra, ...(config === null ? {} : { [CONFIG_FILE_NAME]: config }) });
  return root;
}

type Json = Record<string, any>;
const sr001 = (out: string): Json[] => (JSON.parse(out) as Json).findings.filter((f: Json) => f.ruleId === "SR-001");

describe("declared entries", () => {
  it("a tree with no entry: SR-001 is to check, exit 0; with its entry declared, SR-001 is set in code and fails CI (exit 1)", () => {
    const without = runCli(["scan", "--target", tree(null), "--format", "json"]);
    expect([without.code, sr001(without.out).map((f) => f.certainty)]).toEqual([0, ["unresolved"]]);
    const root = tree(`{\n  "entries": ["./src/boot.ts"]\n}\n`);
    const declared = runCli(["scan", "--target", root, "--format", "json"]);
    expect(declared.err).toBe("");
    expect([declared.code, sr001(declared.out).map((f) => [f.certainty, f.reachability.status, f.reachability.entry])]).toEqual([
      1,
      [["code", "reached", { file: "src/boot.ts", kind: "config-entry", declaredIn: CONFIG_FILE_NAME }]],
    ]);
    expect(runCli(["scan", "--target", root]).code).toBe(1);
  });

  it("a declared entry that is a test-like file is no entry, as a found one would not be", () => {
    const root = tree(`{ "entries": ["test/boot.ts"] }`, { "test/boot.ts": 'import "../src/monitoring";\n' });
    const r = runCli(["scan", "--target", root, "--format", "json"]);
    expect([r.code, sr001(r.out).map((f) => f.certainty)]).toEqual([0, ["unresolved"]]);
  });

  it("a path that does not exist, leaves the target or is not a file: exit 2, naming the file and the line", () => {
    const outside = tempDir("declared-entries-outside");
    dirs.push(outside);
    writeFileSync(path.join(outside, "boot.ts"), 'import "./x";\n');
    const cases: [string, string][] = [
      [`{\n  "entries": [\n    "src/boot.ts",\n    "src/main.ts"\n  ]\n}`, `${CONFIG_FILE_NAME}:4: "entries": "src/main.ts" does not exist in the target`],
      [`{\n  "entries": ["../boot.ts"]\n}`, `${CONFIG_FILE_NAME}:2: "entries": "../boot.ts" is outside the target`],
      [`{\n  "entries": ["src/../../boot.ts"]\n}`, `${CONFIG_FILE_NAME}:2: "entries": "src/../../boot.ts" is outside the target`],
      [`{\n  "entries": ["${path.join(outside, "boot.ts").split(path.sep).join("/")}"]\n}`, `${CONFIG_FILE_NAME}:2: "entries" names an absolute path`],
      [`{\n  "entries": ["linked/boot.ts"]\n}`, `${CONFIG_FILE_NAME}:2: "entries": "linked/boot.ts" is outside the target`],
      [`{\n  "entries": ["src"]\n}`, `${CONFIG_FILE_NAME}:2: "entries": "src" is not a file that can be read`],
      [`{\n  "entries": "src/boot.ts"\n}`, `${CONFIG_FILE_NAME}:2: "entries" must be a list of strings`],
    ];
    for (const [config, message] of cases) {
      const root = tree(config);
      mkdirSync(path.join(root, "linked"));
      symlinkSync(path.join(outside, "boot.ts"), path.join(root, "linked", "boot.ts"));
      const r = runCli(["scan", "--target", root]);
      expect([r.code, r.err.includes(message)], `${config} -> ${r.err}`).toEqual([2, true]);
      expect(r.err).not.toContain(root);
    }
  });
});
