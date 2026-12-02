// Every sentence true of the code (display only; findings and exit codes are the same). A "where the
// code leaves the default" statement names the setups it holds for when another setup writes an option
// of the same concern; the one start condition shown is the check that decides, not the enclosing
// function; a top-level setting for automatic event capture beside a replay finding is said not to
// count; a Fix that sets a whole object option says what else it replaces; the sample rates are said
// once, on the vendor heading.

import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { defaultConfig } from "../../src/config/config.ts";
import { runScanChecked } from "../../src/pipeline.ts";
import { renderPrettyScan } from "../../src/report/pretty.ts";
import { RULES } from "../../src/rules/index.ts";
import { tempDir, writeTree, type TreeSpec } from "../harness/tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const KEY = "phc_fixtureKey0123456789abcdefghijklmnopqrstuv";

function project(files: TreeSpec): TreeSpec {
  const deps = { "posthog-js": "1.420.0" };
  const packages: Record<string, unknown> = { "": { name: "web", dependencies: deps }, "node_modules/posthog-js": { version: "1.420.0" } };
  return {
    "package.json": JSON.stringify({ name: "web", private: true, main: "src/main.ts", dependencies: deps }),
    "package-lock.json": JSON.stringify({ name: "web", lockfileVersion: 3, packages }),
    ...files,
  };
}

function render(spec: TreeSpec): string {
  const root = tempDir("terminalround4");
  dirs.push(root);
  writeTree(root, spec);
  const run = runScanChecked({ target: root, config: defaultConfig(), experimental: false });
  return renderPrettyScan(run.report, { color: false, elapsedMs: null }, { rules: RULES, ...(run.inits === undefined ? {} : { inits: run.inits }), ...(run.notes === undefined ? {} : { notes: run.notes }) });
}

describe("sentences true of the code", () => {
  const out = render(
    project({
      "src/main.ts": ['import "./a";', 'import "./b";', ""].join("\n"),
      "src/a.ts": [
        'import posthog from "posthog-js";',
        "export function loadAnalytics(key: string) {",
        "  if (key) {",
        `    posthog.init(key, { api_host: "https://eu.i.posthog.com", mask_all_text: true, capture_performance: { web_vitals: true, network_timing: true }, session_recording: { maskTextSelector: ".secret" } });`,
        "  }",
        "}",
        `loadAnalytics("${KEY}");`,
        "",
      ].join("\n"),
      "src/b.ts": ['import posthog from "posthog-js";', `posthog.init("${KEY}", { api_host: "https://eu.i.posthog.com", cookieless_mode: "always", session_recording: { maskTextSelector: ".secret" } });`, ""].join("\n"),
    }),
  );

  it("names the setups a default holds for when another writes an option of the same concern", () => {
    expect(out).toContain("identifiers are kept in cookies or storage [SDK default] (for the setup at src/a.ts:4; src/b.ts:2 writes cookieless_mode)");
  });

  it("shows the check that decides first, not the enclosing function", () => {
    expect(out).toMatch(/starts when its code runs, only when key \(src\/a\.ts:3\)/);
  });

  it("says a top-level setting for automatic event capture does not count for replays", () => {
    expect(out).toContain("mask_all_text: true (src/a.ts:4) does not count: it is the setting for automatic event capture, not for replays");
  });

  it("a Fix that sets a whole object option says what else it replaces", () => {
    expect(out).toContain("Fix: Keep personal data out of request URLs, which keeps web_vitals: true as written; or set capture_performance: false, which replaces the whole capture_performance object, web_vitals: true included.");
  });

  it("says the to-accept line once at the end for findings that do not fail CI", () => {
    expect(out.match(/To accept a finding on purpose:/g)?.length).toBe(1);
  });
});
