// SARIF 2.1.0 with the fields GitHub code scanning requires, checked against the vendored
// OASIS schema (test/report/schema/sarif-schema-2.1.0.json, errata01, a test fixture only), with
// suppressions, fixes and baselineState (round 4) and the line hashes of the file.

import { readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { CONFIG_FILE_NAME, TOOL_NAME } from "../../src/name.ts";
import { lineHashes } from "../../src/report/line-hash.ts";
import { validate } from "../harness/json-schema.ts";
import { tempDir, writeTree } from "../harness/tree.ts";
import { CI_TREE, runCli } from "./ci-tree.ts";

const SCHEMA = JSON.parse(readFileSync(path.join(import.meta.dirname, "schema", "sarif-schema-2.1.0.json"), "utf8")) as Record<string, unknown>;
const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function target(spec = CI_TREE): string {
  const root = tempDir("sarif");
  dirs.push(root);
  writeTree(root, spec);
  return root;
}

type Json = Record<string, any>;

describe("SARIF output", () => {
  const root = target();
  const run = runCli(["scan", "--target", root, "--format", "sarif"]);
  const log = JSON.parse(run.out) as Json;
  const results = log.runs[0].results as Json[];

  it("is valid against the SARIF 2.1.0 schema and keeps the exit code", () => {
    expect(run.code).toBe(1);
    expect(validate(SCHEMA, log)).toEqual([]);
    expect(log.version).toBe("2.1.0");
    expect(typeof log.$schema).toBe("string");
  });

  it("the schema checker rejects what the schema forbids (so a pass means something)", () => {
    const broken = structuredClone(log);
    broken.runs[0].results[0].level = "fatal";
    delete broken.runs[0].tool.driver.name;
    broken.runs[0].results[0].locations[0].physicalLocation.region.startLine = 0;
    expect(validate(SCHEMA, broken).length).toBe(3);
  });

  it("has every field GitHub marks required, on every rule and result", () => {
    const rules = log.runs[0].tool.driver.rules as Json[];
    expect(log.runs[0].tool.driver.name).toBe(TOOL_NAME);
    for (const r of rules) {
      for (const text of [r.id, r.shortDescription?.text, r.fullDescription?.text, r.help?.text]) expect(typeof text === "string" && text !== "").toBe(true);
      expect(["error", "warning", "note"]).toContain(r.defaultConfiguration.level);
    }
    expect(results.length).toBe(3);
    for (const x of results) {
      expect(rules[x.ruleIndex as number]?.id).toBe(x.ruleId);
      expect(x.message.text).not.toBe("");
      const region = x.locations[0].physicalLocation.region;
      for (const k of ["startLine", "startColumn", "endLine", "endColumn"]) expect(Number.isInteger(region[k])).toBe(true);
      expect(x.partialFingerprints.primaryLocationLineHash).toMatch(/^[0-9a-f]+:\d+$/);
    }
  });

  it("line hashes are the action's hashes of the result's start line, columns are the finding's", () => {
    const hashes = lineHashes(readFileSync(path.join(root, "src/index.ts"), "utf8"));
    const sr001 = results.find((x) => x.ruleId === "SR-001") as Json;
    expect(sr001.locations[0].physicalLocation).toEqual({ artifactLocation: { uri: "src/index.ts", uriBaseId: "%SRCROOT%" }, region: { startLine: 8, startColumn: 20, endLine: 8, endColumn: 25 } });
    expect(sr001.partialFingerprints.primaryLocationLineHash).toBe(hashes[7]);
    expect(sr001.level).toBe("error");
    expect(sr001.properties).toEqual({ severity: "error", certainty: "code", status: "new", vendor: "sentry", concern: "replay.text", fingerprint: expect.stringMatching(/^fp_[0-9a-f]{16}$/) });
  });

  it("a suppressed finding carries the comment as an in-source suppression; edits are fixes", () => {
    const sr003 = results.find((x) => x.ruleId === "SR-003") as Json;
    expect(sr003.suppressions).toEqual([
      { kind: "inSource", status: "accepted", justification: "product photos only, no customer media", location: { physicalLocation: { artifactLocation: { uri: "src/index.ts", uriBaseId: "%SRCROOT%" }, region: { startLine: 9, startColumn: 10, endLine: 9, endColumn: 24 } } } },
    ]);
    const sr001 = results.find((x) => x.ruleId === "SR-001") as Json;
    expect(sr001.fixes[0].artifactChanges).toEqual([{ artifactLocation: { uri: "src/index.ts", uriBaseId: "%SRCROOT%" }, replacements: [{ deletedRegion: { startLine: 8, startColumn: 20, endLine: 8, endColumn: 25 }, insertedContent: { text: "true" } }] }]);
    expect(results.every((x) => x.baselineState === undefined)).toBe(true);
  });

  it("level is the severity only for a result that counts for CI; suppressed, known and unproven ones are notes", () => {
    const counts = (x: Json): boolean => x.properties.status === "new" && ["code", "sdk-default"].includes(x.properties.certainty);
    for (const x of results) expect(x.level, x.ruleId).toBe(counts(x) ? x.properties.severity : "note");
    const sr003 = results.find((x) => x.ruleId === "SR-003") as Json;
    expect([sr003.properties.status, sr003.properties.severity, sr003.level]).toEqual(["suppressed", "warning", "note"]);
    // Known from a baseline: a note marked unchanged, the exit code 0.
    const base = target();
    const file = path.join(base, "baseline.json");
    const recorded = runCli(["baseline", "--target", base, "--out", file]);
    expect(recorded.code).toBe(0);
    writeFileSync(file, recorded.written[0]?.text ?? "");
    const known = runCli(["scan", "--target", base, "--format", "sarif", "--baseline", file]);
    expect(known.code).toBe(0);
    const kr = JSON.parse(known.out).runs[0].results as Json[];
    expect(kr.map((x) => `${x.ruleId} ${x.properties.status} ${x.baselineState ?? "-"} ${x.level}`)).toEqual(results.map((x) => `${x.ruleId} ${x.properties.status === "new" ? "known" : x.properties.status} ${x.properties.status === "new" ? "unchanged" : "-"} note`));
    // Not proven from code (the view cannot be tied to the page an init records): a note although its severity is error.
    const spec = {
      ...CI_TREE,
      [CONFIG_FILE_NAME]: JSON.stringify({ declared: { sensitivePaths: ["src/billing"] } }),
      "src/billing/Invoice.tsx": "export const Invoice = () => <section><h1>Invoice</h1></section>;\n",
    };
    const unproven = JSON.parse(runCli(["scan", "--target", target(spec), "--format", "sarif"]).out).runs[0].results as Json[];
    const sr021 = unproven.find((x) => x.ruleId === "SR-021") as Json;
    expect([sr021.properties.certainty, sr021.properties.severity, sr021.level]).toEqual(["unresolved", "error", "note"]);
  });

  it("is deterministic, has no absolute path and no colour", () => {
    expect(runCli(["scan", "--target", root, "--format", "sarif"]).out).toBe(run.out);
    expect(run.out).not.toContain(root);
    expect(run.out).not.toContain("\u001b[");
  });

  it("a secret-shaped string in a statement is redacted in the message", () => {
    const spec = { ...CI_TREE, "src/index.ts": (CI_TREE["src/index.ts"] as string).replace("https://public@", "https://public:s3cr3tvalue@") };
    const out = runCli(["scan", "--target", target(spec), "--format", "sarif"]).out;
    expect(out).not.toContain("s3cr3tvalue");
  });
});
