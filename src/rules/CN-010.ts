// CN-010: Opt-out flag does not cover every init (concern consent.startup). Experimental: shown only
// with --experimental and never counted for the exit code.
//
// A guess from names: some inits are written inside a condition whose text names an opt-out or
// consent flag (`if (!optedOut)`, `hasConsent && init()`, `navigator.doNotTrack`), and other inits,
// of any vendor, are inside no such condition. Each uncovered init is reported at its place.
// Certainty is always "heuristic": the name of a flag does not prove what it decides, and a
// condition around a call of the init's function in another file is not seen.

import { isTestLikePath } from "../walk/test-like.ts";
import type { ConditionFact, ResolvedInit, Rule, RuleHit } from "../types.ts";
import { settingOf } from "./core.ts";
import { normaliseName } from "./names.ts";

const FLAG_STEMS: readonly string[] = ["optout", "optedout", "donottrack", "notrack", "trackingdisabled", "disabletracking", "analyticsdisabled", "disableanalytics", "telemetrydisabled", "disabletelemetry", "consent"];
const TEST_KINDS: ReadonlySet<ConditionFact["kind"]> = new Set(["if", "else", "ternary", "logical-and", "logical-or", "nullish", "early-return", "switch-case", "jsx-conditional"]);

/** Whether a condition's text names an opt-out or consent flag. */
export function namesOptOutFlag(text: string): boolean {
  const words = text.split(/[^A-Za-z0-9_$-]+/).map(normaliseName).filter((w) => w !== "");
  return words.some((w) => w === "dnt" || FLAG_STEMS.some((s) => w.includes(s)));
}

function flagOf(init: ResolvedInit): ConditionFact | null {
  return init.site.conditions.find((c) => TEST_KINDS.has(c.kind) && namesOptOutFlag(c.text)) ?? null;
}

export const CN_010: Rule = {
  id: "CN-010",
  title: "Opt-out flag does not cover every init",
  checkTitle: "Opt-out flag may not cover every init",
  concern: "consent.startup",
  severity: "note",
  experimental: true,
  looksAt: "Guess from names: inits written outside a condition on an opt-out or consent flag, when other inits in the project are written inside one.",
  why: "When one SDK waits for an opt-out or consent flag and another starts regardless, the user's choice reaches only part of what is sent.",
  remediation: "Start every SDK behind the same opt-out or consent check, or confirm that the uncovered one is meant to run without it.",
  sends: "Starts {vendor} without the opt-out or consent check that other inits wait for",
  evaluate(input) {
    const inits = input.inits.filter((i) => !i.site.inString && !isTestLikePath(i.site.location.file));
    const covered = inits.map((i) => ({ i, flag: flagOf(i) }));
    const guarded = covered.filter((c) => c.flag !== null);
    if (guarded.length === 0) return [];
    const example = guarded[0] as { i: ResolvedInit; flag: ConditionFact };
    const out: RuleHit[] = [];
    for (const { i, flag } of covered) {
      if (flag !== null) continue;
      out.push({
        ruleId: this.id,
        initId: i.site.id,
        vendor: i.site.vendor,
        concern: this.concern,
        severity: this.severity,
        certainty: "heuristic",
        location: i.site.location,
        effective: settingOf(i, this.concern),
        message: {
          facts: [`The init at ${i.site.location.file}:${i.site.location.startLine} is inside no condition on an opt-out or consent flag; the init at ${example.i.site.location.file}:${example.i.site.location.startLine} is inside "${example.flag.text}" (${example.flag.location.file}:${example.flag.location.startLine})`],
          inferences: [{ text: "Only the flag's name suggests that it carries the user's opt-out or consent; a check around a call of this init's function in another file is not seen", certainty: "heuristic" }],
        },
      });
    }
    return out;
  },
};
