// buildFindings: reachability caps certainty with the reason as an inference; configuration
// overrides switch a rule off or change its severity; experimental rules appear only with
// --experimental; evidence is redacted; fingerprints are stable; the order is file, line, column,
// rule. summarizeVendors and notVisibleFromCode feed the header.

import { describe, expect, it, vi } from "vitest";
import { buildFindings, notVisibleFromCode } from "../../src/report/assemble.ts";
import { fingerprint } from "../../src/report/fingerprint.ts";
import type { Reachability, Rule, RuleHit, TargetFs } from "../../src/types.ts";
import { config, kbOf, loc, vendor } from "../effective/fakes.ts";

vi.mock("../../src/kb/lookup.ts", async (orig) => (await import("../effective/mocks.ts")).lookupMock(orig));

const source = ["import x from 'y';", "", "  capture({ password:   pw, key: \"sk_abcdefghijk1\" });"].join("\n");
const fs: TargetFs = { root: "/t", readText: (p) => (p === "src/a.ts" ? source : null), readBytes: () => null, exists: () => true, refusal: () => null };
const kb = kbOf(vendor({ keys: [{ name: "secret", pattern: "sk_[a-z0-9]{12}", publicByDesign: false, status: "verified-doc", evidence: [] }] }));
const rules: Rule[] = [
  { id: "ER-003", title: "Secret-named keys in event data", concern: "event.payload", experimental: false, severity: "error", looksAt: "", why: "", remediation: "Remove the key.", evaluate: () => [] },
  { id: "ER-004", title: "Whole objects are sent as event data", concern: "event.payload", experimental: true, severity: "error", looksAt: "", why: "", remediation: "", evaluate: () => [] },
];
const hit = (over: Partial<RuleHit> = {}): RuleHit => ({
  ruleId: "ER-003",
  initId: null,
  vendor: "acme" as RuleHit["vendor"],
  concern: "event.payload",
  severity: "error",
  certainty: "code",
  location: loc(3, 3, "src/a.ts"),
  effective: null,
  message: { facts: ["password is sent as extra data"], inferences: [] },
  ...over,
});
const reached: Reachability = { status: "reached", entry: { file: "src/a.ts", kind: "package-main", declaredIn: "package.json" }, chain: ["src/a.ts"], reason: null };
const notReached: Reachability = { status: "not-reached", entry: null, chain: [], reason: "not imported from any entry point" };
const build = (hits: RuleHit[], reach: Reachability, cfg = config(), experimental = false) => buildFindings({ hits, inits: [], facts: [], fs, kb, config: cfg, experimental, rules, reach: () => reach });

describe("buildFindings", () => {
  it("a reached hit tied to no init is at most could-not-resolve; evidence is the redacted line; the fingerprint is the stable one", () => {
    const [f] = build([hit()], reached);
    expect(f?.certainty).toBe("unresolved");
    expect(f?.message.inferences).toEqual([{ text: "not tied to an init found in this project", certainty: "unresolved" }]);
    expect(f?.evidence).toBe(`capture({ password:   pw, key: "sk_<redacted>" });`);
    expect(f?.fingerprint).toBe(fingerprint("ER-003", "src/a.ts", source.split("\n")[2] as string));
    expect([f?.title, f?.remediation, f?.status]).toEqual(["Secret-named keys in event data", "Remove the key.", "new"]);
  });

  it("a finding in a file no entry reaches is capped at could-not-resolve and says why", () => {
    const [f] = build([hit()], notReached);
    expect(f?.certainty).toBe("unresolved");
    expect(f?.message.inferences).toEqual([{ text: "not imported from any entry point", certainty: "unresolved" }]);
    expect(f?.reachability).toEqual(notReached);
  });

  it("a configuration override switches a rule off or changes its severity", () => {
    const off = config();
    expect(build([hit()], reached, { ...off, rules: { "ER-003": { value: "off", line: 3 } } })).toEqual([]);
    expect(build([hit()], reached, { ...off, rules: { "ER-003": { value: "note", line: 3 } } })[0]?.severity).toBe("note");
  });

  it("an experimental rule's hits appear only with --experimental", () => {
    const h = hit({ ruleId: "ER-004", certainty: "heuristic" });
    expect(build([h], reached)).toEqual([]);
    expect(build([h], reached, config(), true).map((f) => f.ruleId)).toEqual(["ER-004"]);
  });

  it("a guess from names of any rule appears only with --experimental", () => {
    const h = hit({ ruleId: "ER-003", certainty: "heuristic" });
    expect(build([h], reached)).toEqual([]);
    expect(build([h], reached, config(), true).map((f) => `${f.ruleId} ${f.certainty}`)).toEqual(["ER-003 heuristic"]);
  });

  it("sorts by file, line, column and rule", () => {
    const out = build([hit({ location: loc(3, 9, "src/a.ts") }), hit({ ruleId: "ER-002", location: loc(3, 9, "src/a.ts") }), hit({ location: loc(1, 1, "src/a.ts") })], reached);
    expect(out.map((f) => `${f.location.startLine}:${f.location.startColumn} ${f.ruleId}`)).toEqual(["1:1 ER-003", "3:9 ER-002", "3:9 ER-003"]);
  });
});

describe("what code cannot show, per vendor found", () => {
  it("lists the knowledge base's items for every vendor found, sorted, once", () => {
    expect(notVisibleFromCode(["acme", "acme"] as never, kb)).toEqual([{ vendor: "acme", items: ["Dashboard privacy level", "What the relay forwards"] }]);
    expect(notVisibleFromCode(["nobody"] as never, kb)).toEqual([]);
  });
});
