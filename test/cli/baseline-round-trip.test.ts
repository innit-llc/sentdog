// `baseline --out` records the findings' fingerprints; `scan --baseline` shows recorded
// findings as known and never fails CI on them. A suppressed finding stays suppressed (and is not
// recorded), an added identical line is still new, and a file that is not a baseline exits 2.

import { readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { applyBaseline, parseBaseline, renderBaseline } from "../../src/report/baseline.ts";
import { SUPPRESSION_WORD, TOOL_NAME } from "../../src/name.ts";
import type { Finding } from "../../src/types.ts";
import { tempDir, writeTree } from "../harness/tree.ts";
import { finding } from "./reports.ts";
import { CI_TREE, runCli } from "../report/ci-tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function setup(): { root: string; file: string } {
  const root = tempDir("baseline");
  dirs.push(root);
  writeTree(root, CI_TREE);
  const rec = runCli(["baseline", "--target", root, "--out", "base.json"]);
  expect(rec.code).toBe(0);
  expect(rec.out).toContain("recorded 2 findings in base.json (1 suppressed by a comment, not recorded)");
  const file = path.join(tempDir("baseline-file"), "base.json");
  dirs.push(path.dirname(file));
  expect(rec.written.length).toBe(1);
  writeFileSync(file, (rec.written[0] as { text: string }).text);
  return { root, file };
}

type Json = Record<string, any>;
const statuses = (out: string): string[] => (JSON.parse(out) as Json).findings.map((f: Json) => `${f.ruleId} ${f.status}`);

describe("baseline round trip", () => {
  it("records the new findings only, sorted, with no time; recording twice gives the same bytes", () => {
    const a = setup();
    const text = readFileSync(a.file, "utf8");
    const data = JSON.parse(text) as Json;
    expect(Object.keys(data)).toEqual(["tool", "baselineVersion", "findings"]);
    expect(data.findings.map((e: Json) => e.ruleId).sort()).toEqual(["SR-001", "SR-030"]);
    expect(data.findings.map((e: Json) => e.fingerprint)).toEqual([...data.findings.map((e: Json) => e.fingerprint)].sort());
    expect(text).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
    expect(readFileSync(setup().file, "utf8")).toBe(text);
  });

  it("scan --baseline: recorded findings are known and the exit code is 0; the suppressed one stays suppressed", () => {
    const { root, file } = setup();
    expect(runCli(["scan", "--target", root]).code).toBe(1);
    const json = runCli(["scan", "--target", root, "--baseline", file, "--format", "json"]);
    expect(json.code).toBe(0);
    expect(statuses(json.out).sort()).toEqual(["SR-001 known", "SR-003 suppressed", "SR-030 known"]);
    expect((JSON.parse(json.out) as Json).suppressed.count).toBe(1);
    const pretty = runCli(["scan", "--target", root, "--baseline", file]);
    expect(pretty.code).toBe(0);
    expect(pretty.out).toContain("in the baseline");
    const sarif = JSON.parse(runCli(["scan", "--target", root, "--baseline", file, "--format", "sarif"]).out) as Json;
    expect(sarif.runs[0].results.map((x: Json) => `${x.ruleId} ${x.baselineState ?? "-"}`).sort()).toEqual(["SR-001 unchanged", "SR-003 -", "SR-030 unchanged"]);
  });

  it("a finding added after the baseline is new and fails CI", () => {
    const { root, file } = setup();
    const src = path.join(root, "src/index.ts");
    writeFileSync(src, readFileSync(src, "utf8").replace("  replaysSessionSampleRate: 0.1,\n", "  replaysSessionSampleRate: 0.1,\n  sendDefaultPii: true,\n"));
    const json = runCli(["scan", "--target", root, "--baseline", file, "--format", "json", "--fail-on", "medium"]);
    expect(json.code).toBe(1);
    expect(statuses(json.out).sort()).toEqual(["ER-001 new", "SR-001 known", "SR-003 suppressed", "SR-030 known"]);
  });

  it("two findings with one fingerprint take one recorded entry each: an added identical line is still new", () => {
    const f = (line: number): Finding => ({ ...finding(), location: { file: "src/a.ts", startLine: line, startColumn: 1, endLine: line, endColumn: 2 }, fingerprint: "fp_0123456789abcdef" });
    const recorded = parseBaseline(renderBaseline({ findings: [f(3)] }), "base.json");
    expect(applyBaseline([f(3), f(9)], recorded).map((x) => x.status)).toEqual(["known", "new"]);
    expect(applyBaseline([{ ...f(3), status: "suppressed" }], recorded).map((x) => x.status)).toEqual(["suppressed"]);
  });

  it("removing the suppression comment makes the finding new, not known", () => {
    const { root, file } = setup();
    const src = path.join(root, "src/index.ts");
    writeFileSync(src, readFileSync(src, "utf8").replace(new RegExp(`^.*${SUPPRESSION_WORD}.*\\n`, "m"), ""));
    const json = runCli(["scan", "--target", root, "--baseline", file, "--format", "json", "--fail-on", "medium"]);
    expect(statuses(json.out)).toContain("SR-003 new");
    expect(json.code).toBe(1);
  });

  it("a file that is not a baseline, or is missing, exits 2 and says why", () => {
    const { root, file } = setup();
    writeFileSync(file, JSON.stringify({ findings: [] }));
    const bad = runCli(["scan", "--target", root, "--baseline", file]);
    expect(bad.code).toBe(2);
    expect(bad.err).toContain(`not a ${TOOL_NAME} baseline file: "tool" must be "${TOOL_NAME}"`);
    const missing = runCli(["scan", "--target", root, "--baseline", "no-such-file.json"]);
    expect(missing.code).toBe(2);
    expect(missing.err).toContain("no-such-file.json: cannot read the baseline file");
  });
});
