// `ph.init(...)` on a parameter written with a type of
// a vendor package (`ph: PostHog` from "posthog-js", or `ph: import("posthog-js").PostHog`) is an
// untraced SDK init: found by the per-file reading, its written values read, never above
// "unresolved". Other methods on such a parameter are not inits. Synthetic trees only.

import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { defaultConfig } from "../../src/config/config.ts";
import { runInventory, runScan } from "../../src/pipeline.ts";
import { tempDir, writeTree } from "../harness/tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const PH = { "posthog-js": "1.300.0" };

function tree(code: string): string {
  const root = tempDir("typedinit");
  dirs.push(root);
  writeTree(root, {
    "package.json": JSON.stringify({ name: "app", private: true, main: "src/main.ts", dependencies: PH }),
    "package-lock.json": JSON.stringify({ name: "app", lockfileVersion: 3, packages: { "": { name: "app", dependencies: PH }, "node_modules/posthog-js": { version: "1.300.0" } } }),
    "src/main.ts": code,
  });
  return root;
}

const opts = (target: string) => ({ target, config: defaultConfig(), experimental: false });

describe("an init on a parameter typed from the SDK's package", () => {
  it("is found as an untraced init with its version, and its findings stay unresolved", () => {
    const root = tree(['import type { PostHog } from "posthog-js";', "export function start(ph: PostHog, key: string) {", '  ph.init(key, { disable_session_recording: false, session_recording: { maskAllInputs: false } });', "}", ""].join("\n"));
    const inits = runInventory(opts(root)).report.inits;
    expect(inits.map((i) => [i.site.id, i.site.shapeId, i.site.untracedImport, i.site.untracedByType, i.version?.version])).toEqual([
      ["posthog:src/main.ts:3:3", "posthog-init", "posthog-js", true, "1.300.0"],
    ]);
    const findings = runScan(opts(root)).findings;
    expect(findings.length).toBeGreaterThan(0);
    expect(findings.every((f) => f.certainty === "unresolved" && f.location.startLine === 3)).toBe(true);
    expect(findings.map((f) => f.ruleId)).toContain("SR-002");
  });

  it("other methods on such a parameter, and a parameter typed locally, are not inits", () => {
    expect(runInventory(opts(tree(['import type { PostHog } from "posthog-js";', 'export const track = (ph: PostHog) => ph.capture("x");', ""].join("\n")))).report.inits).toEqual([]);
    expect(runInventory(opts(tree(['import type { PostHog } from "./types";', 'export const start = (posthog: PostHog) => posthog.init("k", {});', ""].join("\n")))).report.inits).toEqual([]);
  });
});
