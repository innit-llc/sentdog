// CN-003: code turns off the browser's opt-out signal. The first vendors have no case (one has no option
// of the concern; the other's option already ignores the signal by default, so a value written in
// code restates the default: fixtures CN-003/posthog/ok-*). This test drives the rule from a
// synthetic knowledge base, through the real effective-settings stage and the real lookup.

import { describe, expect, it } from "vitest";
import { computeEffective, computeEnablement } from "../../src/effective/effective.ts";
import { CN_003 } from "../../src/rules/CN-003.ts";
import type { InitSite, KbDefault, KbOption, KnowledgeBase, ResolvedInit, RuleInput } from "../../src/types.ts";
import { config, kbDefault, kbOf, lookupKey, option, site, v, vendor } from "../effective/fakes.ts";

const row = (range: string, value: unknown, status: KbDefault["status"] = "verified-code"): KbDefault =>
  kbDefault(range, value, status, { appliesTo: { kind: "semver", range }, checkedVersions: ["1.0.0", "2.5.0"] });

/** An option whose true value makes the SDK ignore the signal; the SDK honours it by default. */
const ignoreSignal = (defaults: KbDefault[]): KbOption =>
  option("ignoreSignal", "consent.signals", { risky: [{ op: "equals", value: true }], defaults, dashboard: { canSet: false, precedence: "code only", evidence: [], rule: { kind: "code-only" } } });
/** An option whose false value ignores the signal, and false is the default (the signal is ignored unless set). */
const honourSignal = option("honourSignal", "consent.signals", {
  risky: [{ op: "equals", value: false }],
  defaults: [row(">=1.0.0 <3.0.0", false)],
  dashboard: { canSet: false, precedence: "code only", evidence: [], rule: { kind: "code-only" } },
});

function resolved(kb: KnowledgeBase, s: InitSite, version: string | null): ResolvedInit {
  const key = lookupKey(version);
  const cfg = config();
  const enablement = computeEnablement(s, key, kb, cfg);
  return {
    site: s,
    version: key.version,
    key,
    reachability: { status: "reached", entry: null, chain: [], reason: null },
    enablement,
    destination: { kind: "unknown", region: "unknown", host: null },
    effective: computeEffective(s, key, kb, cfg, enablement),
  };
}

function run(options: KbOption[], cfg: Record<string, ReturnType<typeof v.lit>>, version: string | null = "2.0.0") {
  const kb = kbOf(vendor({ options }));
  const init = resolved(kb, site({ config: v.obj(cfg, 12) }), version);
  const input: RuleInput = { inits: [init], floor: [init], facts: [], config: config(), kb, callSites: () => [], initFor: () => null };
  return CN_003.evaluate(input).map((h) => `${h.ruleId} ${h.certainty} ${h.location.startLine}`);
}

describe("CN-003 from a synthetic knowledge base", () => {
  const honoursByDefault = [ignoreSignal([row(">=1.0.0 <3.0.0", false)])];

  it("reports a value written in code that turns the signal off where the default honours it, at the value's line", () => {
    expect(run(honoursByDefault, { ignoreSignal: v.lit(true, 14) })).toEqual(["CN-003 code 14"]);
  });

  it("reports nothing for a value that keeps the signal, or for no value at all", () => {
    expect(run(honoursByDefault, { ignoreSignal: v.lit(false, 14) })).toEqual([]);
    expect(run(honoursByDefault, {})).toEqual([]);
  });

  it("reports nothing where the default itself ignores the signal: neither the default nor a value that restates it", () => {
    expect(run([honourSignal], {})).toEqual([]);
    expect(run([honourSignal], { honourSignal: v.lit(false, 14) })).toEqual([]);
    expect(run([honourSignal], { honourSignal: v.lit(true, 14) })).toEqual([]);
  });

  it("is unresolved when the knowledge base cannot say what the default is for the version in use", () => {
    const disagree = [ignoreSignal([row(">=1.0.0 <2.0.0", true), row(">=2.0.0 <3.0.0", false)])];
    expect(run(disagree, { ignoreSignal: v.lit(true, 14) }, null)).toEqual(["CN-003 unresolved 14"]);
    expect(run(honoursByDefault, { ignoreSignal: v.lit(true, 14) }, "4.0.0")).toEqual(["CN-003 unresolved 14"]);
    expect(run([ignoreSignal([])], { ignoreSignal: v.lit(true, 14) })).toEqual(["CN-003 unresolved 14"]);
  });

  it("never decides from an unverified default", () => {
    expect(run([ignoreSignal([row(">=1.0.0 <3.0.0", false, "unverified")])], { ignoreSignal: v.lit(true, 14) })).toEqual(["CN-003 unresolved 14"]);
  });
});
