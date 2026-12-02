// A scan that finds an SDK set up in code but no entry point at all says so first: the terminal
// report's second line, a JSON field, a SARIF tool notification and the Markdown comment carry the one
// sentence (NO_ENTRY_POINT_NOTICE). The exit code is unchanged. A tree with an entry, found or
// declared, or with no SDK set up in code, says nothing of it.

import { rmSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { CONFIG_FILE_NAME } from "../../src/name.ts";
import { NO_ENTRY_POINT_NOTICE } from "../../src/report/labels.ts";
import { tempDir, writeTree, type TreeSpec } from "../harness/tree.ts";
import { runCli } from "../report/ci-tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const DEPS = { "@sentry/browser": "10.30.0" };
const pkg = (extra: Record<string, unknown> = {}): string => JSON.stringify({ name: "sample-app", version: "1.0.0", private: true, ...extra, dependencies: DEPS }, null, 2);
const LOCK = JSON.stringify({ name: "sample-app", lockfileVersion: 3, packages: { "": { name: "sample-app", dependencies: DEPS }, "node_modules/@sentry/browser": { version: "10.30.0" } } }, null, 2);
const MONITORING = [
  'import * as Sentry from "@sentry/browser";',
  "Sentry.init({",
  '  dsn: "https://public@o1.ingest.example.io/1",',
  "  replaysSessionSampleRate: 0.5,",
  "  integrations: [Sentry.replayIntegration({ maskAllText: false })],",
  "});",
  "",
].join("\n");

function tree(spec: TreeSpec): string {
  const root = tempDir("no-entry-notice");
  dirs.push(root);
  writeTree(root, spec);
  return root;
}

type Json = Record<string, any>;

describe("no entry point found", () => {
  const root = (): string => tree({ "package.json": pkg(), "package-lock.json": LOCK, "src/boot.ts": 'import "./monitoring";\n', "src/monitoring.ts": MONITORING });

  it("says the sentence on the terminal report's second line, before the verdict; exit 0", () => {
    const r = runCli(["scan", "--target", root()]);
    const lines = r.out.split("\n");
    expect(r.code).toBe(0);
    expect(lines[1]).toBe(NO_ENTRY_POINT_NOTICE);
    expect(lines[2]).toMatch(/^Nothing fails CI · \d+ to check · exit 0$/);
    expect(NO_ENTRY_POINT_NOTICE).toContain(`${CONFIG_FILE_NAME} "entries"`);
  });

  it("JSON, SARIF and Markdown carry the same sentence; the exit code is the same in every format", () => {
    const dir = root();
    const json = runCli(["scan", "--target", dir, "--format", "json"]);
    expect([json.code, (JSON.parse(json.out) as Json).noEntryPoint]).toEqual([0, NO_ENTRY_POINT_NOTICE]);
    const sarif = runCli(["scan", "--target", dir, "--format", "sarif"]);
    expect([sarif.code, (JSON.parse(sarif.out) as Json).runs[0].invocations]).toEqual([
      0,
      [{ executionSuccessful: true, toolExecutionNotifications: [{ descriptor: { id: "no-entry-point" }, level: "warning", message: { text: NO_ENTRY_POINT_NOTICE } }] }],
    ]);
    const md = runCli(["scan", "--target", dir, "--format", "md"]);
    expect(md.code).toBe(0);
    const lines = md.out.split("\n");
    expect(lines[0]).toMatch(/^### .*: nothing fails CI · exit 0$/);
    expect(lines.slice(1, 4)).toEqual(["", `**${NO_ENTRY_POINT_NOTICE}**`, ""]);
    expect(md.out).toContain(`\n${NO_ENTRY_POINT_NOTICE}\n`);
  });

  it("says nothing with an entry found or declared, or with no SDK set up in code", () => {
    const found = tree({ "package.json": pkg({ main: "src/boot.ts" }), "package-lock.json": LOCK, "src/boot.ts": 'import "./monitoring";\n', "src/monitoring.ts": MONITORING });
    const declared = tree({ "package.json": pkg(), "package-lock.json": LOCK, "src/boot.ts": 'import "./monitoring";\n', "src/monitoring.ts": MONITORING, [CONFIG_FILE_NAME]: '{ "entries": ["src/boot.ts"] }' });
    const noSdk = tree({ "package.json": pkg(), "package-lock.json": LOCK, "src/boot.ts": "export const x = 1;\n" });
    for (const dir of [found, declared, noSdk]) {
      for (const format of ["json", "sarif", "md", "pretty"]) {
        const r = runCli(["scan", "--target", dir, "--format", format]);
        expect(r.out, `${dir} ${format}`).not.toContain("No entry point found");
      }
    }
  });
});
