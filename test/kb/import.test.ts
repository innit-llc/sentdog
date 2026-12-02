// The import copies the drafts' values without retyping, checks them, adds the machine fields that
// follow mechanically, records what it could not derive and every remapping and correction, and
// gives the same bytes twice. The drafts used here are synthetic and written for this test. The
// real drafts are private: when KB_DRAFTS_DIR names their directory, the import is also run on them
// and must reproduce the committed kb/ byte for byte.

import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error -- a plain ESM development script without type declarations
import { lowerBoundIssues, runImport } from "../../scripts/kb-import.mjs";
import { loadKnowledgeBase } from "../../src/kb/load.ts";
import { PACKAGE_ROOT } from "../harness/paths.ts";
import { tempDir } from "../harness/tree.ts";

type ImportRun = { results: { vendor: string; out: string }[]; report: string };
const run = (draftsDir: string, overlayDir: string) => runImport({ draftsDir, overlayDir }) as ImportRun;

const evidence = (line: number, excerpt: string) => ({ kind: "tarball", package: "example-recorder", version: "2.1.0", file: "dist/index.js", line, excerpt });

// Written compactly on purpose: the output is re-serialised, the values must not change.
const DRAFT = {
  vendor: "mixpanel",
  checked: "2026-01-02",
  packages: [{ name: "example-recorder", role: "entry", latest: "2.1.0", linesChecked: ["1.0.0", "2.1.0"], weeklyDownloads: null }],
  initShapes: [
    { id: "example-init", shape: "example.init(token, { ... })", importFrom: ["example-recorder"], configArgIndex: 1 },
    { id: "example-provider", shape: "<ExampleProvider token={...} settings={{ ... }}>", importFrom: ["example-recorder/react"], configArgIndex: null, configProp: "settings", keyProp: "token" },
  ],
  options: [
    {
      id: "example.maskAll",
      concern: "replay.text",
      where: "example.init(token, { recording: { maskAll } })",
      type: "boolean",
      defaults: [{ versions: ">=1.0.0 <=2.1.0", value: true, checkedVersions: ["1.0.0", "2.1.0"], status: "verified-code", evidence: [evidence(10, "maskAll: true")] }],
      riskyValues: [false],
      effect: "synthetic",
      dashboard: { canSet: false, precedence: "code only", evidence: [] },
    },
    {
      id: "example.vague",
      // A concern no rule decides from: its prose is reported, not refused (the prose guard: prose-guard.test.ts).
      concern: "url.capture",
      where: "the vendor's settings page",
      type: "number",
      defaults: [{ versions: "2.1.0", value: "decided somewhere else", checkedVersions: ["2.1.0"], status: "verified-code", evidence: [] }],
      riskyValues: ["a value that needs judgement"],
      effect: "synthetic",
      dashboard: { canSet: true, precedence: "it depends", evidence: [] },
    },
    {
      id: "remote_settings_mode",
      concern: "replay.enabled",
      where: "example.init(token, { remote_settings_mode })",
      type: "'strict'|'fallback'",
      defaults: [{ versions: "1.0.0, 2.1.0", value: "fallback", checkedVersions: ["1.0.0", "2.1.0"], status: "verified-code", evidence: [evidence(20, "remote_settings_mode")] }],
      riskyValues: ["fallback"],
      effect: "synthetic",
      dashboard: { canSet: true, precedence: "code only", evidence: [] },
    },
  ],
  markers: [],
  regions: [{ hostPattern: "a.example.com | b.example.com", region: "US", status: "verified-doc", evidence: [{ kind: "doc", url: "https://example.com/docs", quote: "q", retrieved: "2026-01-02" }] }],
  keys: [{ name: "project token", pattern: "tok_[a-z0-9]{8,}", publicByDesign: true, status: "unverified", evidence: [] }],
  scrubbingHooks: [],
  notVisibleFromCode: ["the dashboard"],
  openQuestions: ["is this synthetic?"],
};

const OVERLAY = {
  vendor: "mixpanel",
  corrections: [{ item: "99", op: "append-note", path: "/options/@example.maskAll/effect", value: "Corrected note." }],
  machine: { initShapes: { "example-init": { match: { kind: "call", exportPaths: [["default", "init"]], globalPaths: [], configArgIndex: 1, keyArgIndex: 0 } } } },
};

function setup(): { drafts: string; overlay: string } {
  const root = tempDir("kb-import-");
  const drafts = path.join(root, "drafts");
  const overlay = path.join(root, "overlay");
  mkdirSync(drafts);
  mkdirSync(overlay);
  writeFileSync(path.join(drafts, "mixpanel.json"), JSON.stringify(DRAFT));
  writeFileSync(path.join(overlay, "mixpanel.json"), JSON.stringify(OVERLAY));
  return { drafts, overlay };
}

describe("knowledge-base import (synthetic drafts)", () => {
  const { drafts, overlay } = setup();
  const first = run(drafts, overlay);
  const second = run(drafts, overlay);
  const kb = JSON.parse(first.results[0]!.out);
  const report = JSON.parse(first.report);

  it("gives the same bytes twice", () => {
    expect(second.results.map((r) => r.out)).toEqual(first.results.map((r) => r.out));
    expect(second.report).toBe(first.report);
  });

  it("keeps every draft value except the recorded corrections, remappings and status changes", () => {
    expect(kb.packages).toEqual(DRAFT.packages);
    expect(kb.options[0].defaults[0].evidence).toEqual(DRAFT.options[0]!.defaults[0]!.evidence);
    expect(kb.options[0].effect).toBe("synthetic Corrected note.");
    expect(report.corrections).toEqual([{ vendor: "mixpanel", item: "99", op: "append-note", pointer: "/options/0/effect" }]);
    expect(report.drafts[0]).toMatchObject({ file: "mixpanel.json", bytes: JSON.stringify(DRAFT).length });
  });

  it("moves the open questions to the report, out of the shipped file", () => {
    expect(kb.openQuestions).toBeUndefined();
    expect(report.openQuestions).toEqual({ mixpanel: ["is this synthetic?"] });
  });

  it("applies the concern remapping table and records it", () => {
    expect(kb.options[2].concern).toBe("config.remote");
    expect(report.remapped).toEqual([{ vendor: "mixpanel", pointer: "/options/2/concern", option: "remote_settings_mode", from: "replay.enabled", to: "config.remote" }]);
  });

  it("imports a verified value without evidence as unverified and records it", () => {
    expect(kb.options[1].defaults[0].status).toBe("unverified");
    expect(report.statusDowngrades).toEqual([{ vendor: "mixpanel", pointer: "/options/1/defaults/0/status", from: "verified-code", reason: "no evidence item in the draft" }]);
  });

  it("derives the mechanical machine fields", () => {
    expect(kb.options[0].defaults[0].appliesTo).toEqual({ kind: "semver", range: ">=1.0.0 <=2.1.0" });
    expect(kb.options[2].defaults[0].appliesTo).toEqual({ kind: "semver", range: "=1.0.0 || =2.1.0" });
    expect(kb.options[0].risky).toEqual([{ op: "equals", value: false }]);
    expect(kb.options[2].risky).toEqual([{ op: "equals", value: "fallback" }]);
    expect(kb.options[0].dashboard.rule).toEqual({ kind: "code-only" });
    expect(kb.options[0].locate).toEqual([{ in: "init-config", shapeId: "example-init", property: ["recording", "maskAll"] }]);
    expect(kb.initShapes[1].match).toEqual({ kind: "jsx", exportNames: ["ExampleProvider"], configProp: "settings", keyProp: "token" });
    expect(kb.initShapes[0].match.kind).toBe("call");
    expect(kb.regions[0].hosts).toEqual(["a.example.com", "b.example.com"]);
  });

  it("lists every machine field it could not derive", () => {
    const pointers = report.notDerived.map((n: { pointer: string }) => n.pointer);
    expect(pointers).toEqual([
      "/options/1/locate",
      "/options/1/risky",
      "/options/1/dashboard/rule",
      "/options/1/defaults/0/machine",
      "/options/2/opens",
    ]);
  });

  it("refuses a machine field that overwrites a draft value without a recorded correction (the self-check)", () => {
    const { drafts: d, overlay: o } = setup();
    const draft = structuredClone(DRAFT) as unknown as { initShapes: Record<string, unknown>[] };
    draft.initShapes[0] = { ...draft.initShapes[0], match: { kind: "call", exportPaths: [["init"]], globalPaths: [], configArgIndex: 0, keyArgIndex: null } };
    writeFileSync(path.join(d, "mixpanel.json"), JSON.stringify(draft));
    writeFileSync(path.join(o, "mixpanel.json"), JSON.stringify(OVERLAY));
    expect(() => run(d, o)).toThrow(/changed without a recorded correction/);
  });

  it("refuses an empty or zero-width key pattern; a recorded correction to null (no documented shape) passes", () => {
    for (const pattern of ["", "(?:)", "a*", "(?=tok_)", "\\b"]) {
      const { drafts: d, overlay: o } = setup();
      const draft = structuredClone(DRAFT) as unknown as { keys: Record<string, unknown>[] };
      draft.keys[0] = { ...draft.keys[0], pattern };
      writeFileSync(path.join(d, "mixpanel.json"), JSON.stringify(draft));
      expect(() => run(d, o), pattern).toThrow(/keys\/0\/pattern: must not (?:match an empty string|be empty)/);
      const fixed = { ...OVERLAY, corrections: [...OVERLAY.corrections, { item: "1", op: "replace", path: "/keys/@project token/pattern", value: null }] };
      writeFileSync(path.join(o, "mixpanel.json"), JSON.stringify(fixed));
      expect(JSON.parse(run(d, o).results[0]!.out).keys[0].pattern, pattern).toBeNull();
    }
  });

  it("refuses an overlay that names something the draft does not have", () => {
    const { drafts: d, overlay: o } = setup();
    writeFileSync(path.join(o, "mixpanel.json"), JSON.stringify({ vendor: "mixpanel", corrections: [{ item: "1", op: "replace", path: "/options/@missing/type", value: "x" }] }));
    expect(() => run(d, o)).toThrow(/no element @missing/);
  });
});

describe("knowledge-base import from several draft directories (--drafts repeated)", () => {
  const runDirs = (draftsDirs: string[], overlayDir: string) => runImport({ draftsDirs, overlayDir }) as ImportRun;
  const as = (vendor: string) => JSON.stringify({ ...DRAFT, vendor });
  function twoDirs(): { first: string; second: string; overlay: string } {
    const { drafts: first, overlay } = setup();
    const second = path.join(path.dirname(first), "later-drafts");
    mkdirSync(second);
    writeFileSync(path.join(second, "clarity.json"), as("clarity"));
    writeFileSync(path.join(second, "heap.json"), as("heap"));
    return { first, second, overlay };
  }

  it("imports every draft of the first directory and, from a later one, only the vendors with an overlay file", () => {
    const { first, second, overlay } = twoDirs();
    expect(runDirs([first, second], overlay).results.map((r) => r.vendor)).toEqual(["mixpanel"]);
    writeFileSync(path.join(overlay, "clarity.json"), JSON.stringify({ ...OVERLAY, vendor: "clarity" }));
    const both = runDirs([first, second], overlay);
    expect(both.results.map((r) => r.vendor)).toEqual(["clarity", "mixpanel"]);
    expect(JSON.parse(both.report).drafts.map((d: { file: string }) => d.file)).toEqual(["clarity.json", "mixpanel.json"]);
  });
  it("gives one directory the same bytes as before", () => {
    const { drafts, overlay } = setup();
    const one = runDirs([drafts], overlay);
    const old = run(drafts, overlay);
    expect(one.results.map((r) => r.out)).toEqual(old.results.map((r) => r.out));
    expect(one.report).toBe(old.report);
  });
  it("refuses one vendor file in two directories, with or without an overlay", () => {
    const { first, second, overlay } = twoDirs();
    writeFileSync(path.join(second, "mixpanel.json"), as("mixpanel"));
    expect(() => runDirs([first, second], overlay)).toThrow(/mixpanel.json is in two draft directories/);
    rmSync(path.join(second, "mixpanel.json"));
    writeFileSync(path.join(first, "heap.json"), as("heap"));
    expect(() => runDirs([first, second], overlay)).toThrow(/heap.json is in two draft directories/);
  });
  it("still refuses an overlay that has no draft in any directory", () => {
    const { first, second, overlay } = twoDirs();
    writeFileSync(path.join(overlay, "hotjar.json"), JSON.stringify({ ...OVERLAY, vendor: "hotjar" }));
    expect(() => runDirs([first, second], overlay)).toThrow(/overlays without a draft: hotjar.json/);
  });
});

describe("knowledge-base import (the private drafts)", () => {
  // One directory, or several joined with the path delimiter (the order of --drafts).
  const dir = process.env["KB_DRAFTS_DIR"];
  it.skipIf(!dir)("reproduces the committed kb/ byte for byte, twice (set KB_DRAFTS_DIR to run)", () => {
    const overlay = path.join(PACKAGE_ROOT, "kb", "overlay");
    const dirs = (dir as string).split(path.delimiter);
    const a = runImport({ draftsDirs: dirs, overlayDir: overlay }) as ImportRun;
    const b = runImport({ draftsDirs: dirs, overlayDir: overlay }) as ImportRun;
    expect(b.results.map((r) => r.out)).toEqual(a.results.map((r) => r.out));
    const committed = readdirSync(path.join(PACKAGE_ROOT, "kb")).filter((f) => f.endsWith(".json")).sort();
    expect(a.results.map((r) => `${r.vendor}.json`).sort()).toEqual(committed);
    for (const r of a.results) expect(r.out).toBe(readFileSync(path.join(PACKAGE_ROOT, "kb", `${r.vendor}.json`), "utf8"));
  });
});

describe("a default row's range starts at its first checked version", () => {
  const row = (range: string, checkedVersions: string[], status = "verified-code") => ({
    options: [{ id: "opt", defaults: [{ versions: range, value: false, checkedVersions, status, evidence: [], appliesTo: { kind: "semver", range } }] }],
  });
  it("refuses a range open below or starting under the earliest checked version", () => {
    expect(lowerBoundIssues(row("<=1.10.0", ["1.10.0"])).map((x: { message: string }) => x.message)).toEqual(['opt: "<=1.10.0" is open below; the first checked version is 1.10.0']);
    expect(lowerBoundIssues(row(">=7.0.0 <8.0.0", ["7.120.4"])).length).toBe(1);
    expect(lowerBoundIssues(row(">=1.0.0 <=1.1.3 || <2.0.0", ["1.0.0"])).length).toBe(1);
  });
  it("accepts a range that starts at a checked version, prereleases included, and leaves unverified rows alone", () => {
    expect(lowerBoundIssues(row(">=7.120.4 <8.0.0", ["7.120.4", "7.0.0-beta.1"]))).toEqual([]);
    expect(lowerBoundIssues(row(">=1.0.0 <=1.1.3 || >=2.0.0-alpha.0 <=2.2.2", ["1.0.0", "2.0.0-alpha.0"]))).toEqual([]);
    expect(lowerBoundIssues(row("=2.3.1", ["2.3.1"]))).toEqual([]);
    expect(lowerBoundIssues(row("<=1.0.0", [], "unverified"))).toEqual([]);
  });
  it("holds for every row of the shipped knowledge base", () => {
    const bad = loadKnowledgeBase().vendors.flatMap((v) => lowerBoundIssues(v).map((x: { message: string }) => `${v.vendor}: ${x.message}`));
    expect(bad).toEqual([]);
  });
});
