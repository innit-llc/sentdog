// Every concern but own.payload gets a state with its provenance (code line and via, KB default
// with range, status and check date, declared line, unresolved expression); an unverified
// default never decides and a default is never "code".

import { describe, expect, it, vi } from "vitest";
import { computeEffective, computeEnablement } from "../../src/effective/effective.ts";
import { CONCERNS, type EffectiveSetting, type KnowledgeBase, type InitSite } from "../../src/types.ts";
import { config, kbDefault, kbOf, later, lookupKey, option, site, v, vendor } from "./fakes.ts";

vi.mock("../../src/kb/lookup.ts", async (orig) => (await import("./mocks.ts")).lookupMock(orig));
vi.mock("../../src/version/semver.ts", async (orig) => (await import("./mocks.ts")).semverMock(orig));

function effective(kb: KnowledgeBase, s: InitSite, version: string | null = "2.0.0", cfg = config()): EffectiveSetting[] {
  const key = lookupKey(version);
  return computeEffective(s, key, kb, cfg, computeEnablement(s, key, kb, cfg));
}

function concern(list: EffectiveSetting[], c: string): EffectiveSetting {
  const found = list.find((e) => e.concern === c);
  if (found === undefined) throw new Error(`no ${c}`);
  return found;
}

const maskText = option("maskAllText", "autocapture.text", {
  risky: [{ op: "equals", value: false }],
  defaults: [kbDefault(">=2.0.0 <3.0.0", true), kbDefault(">=1.0.0 <2.0.0", false, "unverified")],
});
const kb = kbOf(vendor({ options: [maskText, option("ip", "pii.ip", { risky: [{ op: "equals", value: true }], defaults: [kbDefault("*", true, "verified-doc")] })] }));

describe("one setting per concern", () => {
  it("covers every concern except own.payload, in CONCERNS order", () => {
    const list = effective(kb, site());
    expect(list.map((e) => e.concern)).toEqual(CONCERNS.filter((c) => c !== "own.payload"));
  });

  it("a concern the vendor has no option for is unknown, with no options and no provenance", () => {
    expect(concern(effective(kb, site()), "replay.canvas")).toEqual({
      concern: "replay.canvas",
      state: "unknown",
      decidedBy: { rule: "code-only", winner: "none" },
      certainty: "unresolved",
      provenance: [],
      options: [],
    });
  });

  it("a risky literal in code is exposed, set in code, with the line and the via chain", () => {
    const value = { ...v.lit(false, 14), origin: { at: v.lit(false, 3, "src/consts.ts").origin.at, via: [v.lit(0, 14).origin.at] } };
    const s = concern(effective(kb, site({ config: v.obj({ maskAllText: value }) })), "autocapture.text");
    expect(s.state).toBe("exposed");
    expect(s.certainty).toBe("code");
    expect(s.decidedBy).toEqual({ rule: "code-only", winner: "code" });
    expect(s.provenance).toEqual([{ kind: "code", optionId: "maskAllText", location: value.origin.at, via: value.origin.via }]);
  });

  it("a safe literal is protected, set in code", () => {
    const s = concern(effective(kb, site({ config: v.obj({ maskAllText: v.lit(true, 14) }) })), "autocapture.text");
    expect([s.state, s.certainty]).toEqual(["protected", "code"]);
  });

  it("an unset option takes the verified default for the version, with range, status and check date", () => {
    const s = concern(effective(kb, site()), "autocapture.text");
    expect([s.state, s.certainty, s.decidedBy.winner]).toEqual(["protected", "sdk-default", "sdk-default"]);
    expect(s.provenance).toEqual([{ kind: "kb-default", vendor: "acme", optionId: "maskAllText", matched: ">=2.0.0 <3.0.0", status: "verified-code", checked: "2026-11-25", value: true }]);
  });

  it("a doc-only default is capped at vendor-default", () => {
    const s = concern(effective(kb, site()), "pii.ip");
    expect([s.state, s.certainty, s.decidedBy.winner]).toEqual(["exposed", "vendor-default", "vendor-default"]);
  });

  it("an unverified default never decides (unknown, could not resolve)", () => {
    const s = concern(effective(kb, site(), "1.5.0"), "autocapture.text");
    expect([s.state, s.certainty]).toEqual(["unknown", "unresolved"]);
    expect(s.provenance).toEqual([{ kind: "unresolved", location: site().location, text: "maskAllText", reason: "no verified default for this version" }]);
  });

  // CK9b's record item, ruled: a switch one of whose values is risky (here off), written as a value the
  // scan cannot settle, may hold that value: exposed at most "unresolved" at the written value (it was
  // "could not tell" before, while a risky-on switch written so was already reported).
  it("an environment variable or another expression at a masking switch may hold the risky value: unresolved at the expression's place, with its text", () => {
    const s = concern(effective(kb, site({ config: v.obj({ maskAllText: v.env("MASK", 15) }) })), "autocapture.text");
    expect([s.state, s.certainty]).toEqual(["exposed", "unresolved"]);
    expect(s.provenance).toEqual([
      { kind: "code", optionId: "maskAllText", location: v.env("MASK", 15).origin.at, via: [] },
      { kind: "unresolved", location: v.env("MASK", 15).origin.at, text: "process.env.MASK", reason: "value could not be compared" },
    ]);
  });

  it("an unknown spread blocks a definite unset", () => {
    const s = concern(effective(kb, site({ config: v.obj({}, 10, [v.unknown("...opts", 11)]) })), "autocapture.text");
    expect([s.state, s.certainty]).toEqual(["unknown", "unresolved"]);
  });

  it("a ternary with one risky branch is exposed in code (the condition is shown by the finding)", () => {
    const s = concern(effective(kb, site({ config: v.obj({ maskAllText: v.oneOf([v.lit(true, 12), v.lit(false, 13)]) }) })), "autocapture.text");
    expect([s.state, s.certainty]).toEqual(["exposed", "code"]);
    expect(s.provenance.map((p) => (p.kind === "code" ? p.location.startLine : 0))).toEqual([12, 13]);
  });

  it("a branch that leaves the option unset also takes the default", () => {
    const kb2 = kbOf(vendor({ options: [option("maskAllText", "autocapture.text", { risky: [{ op: "equals", value: false }], defaults: [kbDefault("*", false)] })] }));
    const s = concern(effective(kb2, site({ config: v.oneOf([v.obj({ maskAllText: v.lit(true, 12) }), v.obj({})]) })), "autocapture.text");
    expect([s.state, s.certainty]).toEqual(["exposed", "sdk-default"]);
  });

  it("reads an option from a later call on the same instance", () => {
    const opt = option("recordBody", "event.payload", {
      risky: [{ op: "equals", value: true }],
      locate: [{ in: "init-config", shapeId: "acme-init", property: ["recordBody"] }, { in: "later-call", method: "set_config", argIndex: 0, property: ["recordBody"] }],
      defaults: [kbDefault("*", false)],
    });
    const kb2 = kbOf(vendor({ options: [opt] }));
    const s = concern(effective(kb2, site({ laterCalls: [later("set_config", [v.obj({ recordBody: v.lit(true, 30) })], 30)] })), "event.payload");
    expect([s.state, s.certainty]).toEqual(["exposed", "code"]);
  });

  it("several options of one concern: exposed if any one is, by its strongest evidence", () => {
    const a = option("a", "autocapture.text", { risky: [{ op: "equals", value: false }], defaults: [kbDefault("*", true)] });
    const b = option("b", "autocapture.text", { risky: [{ op: "broad-selector" }], defaults: [kbDefault("*", null)] });
    const kb2 = kbOf(vendor({ options: [a, b] }));
    const s = concern(effective(kb2, site({ config: v.obj({ b: v.lit("body", 20) }) })), "autocapture.text");
    expect([s.state, s.certainty, s.options]).toEqual(["exposed", "code", ["a", "b"]]);
    expect(s.provenance.map((p) => p.kind)).toEqual(["code", "kb-default"]);
  });

  it("an option without risky values in the knowledge base cannot decide", () => {
    const kb2 = kbOf(vendor({ options: [option("x", "autocapture.text", { defaults: [kbDefault("*", true)] })] }));
    expect(concern(effective(kb2, site({ config: v.obj({ x: v.lit(false, 9) }) })), "autocapture.text").state).toBe("unknown");
  });

  it("a snippet inside a string is listed, not analysed", () => {
    const list = effective(kb, site({ inString: true }));
    expect(new Set(list.map((e) => e.state))).toEqual(new Set(["unknown"]));
  });
});
