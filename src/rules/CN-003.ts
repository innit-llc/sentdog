// CN-003: Code turns off the browser's opt-out signal (concern consent.signals).
//
// Reports an init whose consent.signals setting is exposed by a value written in code, where the
// SDK's own default for that option honours the signal (Do Not Track, Global Privacy Control): the
// code changed what the SDK does. An SDK whose default already ignores the signal is listed in the
// header, never reported (defaults that apply to everyone), and a value written in code that
// restates such a default changes nothing, so it is not reported either. Where the knowledge base
// cannot say what the default is for the version in use (rows that disagree, no verified row, a
// newer major version), the value written in code is still reported, at "unresolved".
//
// The vendor facts (which option, which values ignore the signal, the defaults) come from the
// knowledge base only (`risky` and `defaults` of the options of consent.signals).

import { weakest } from "../effective/certainty.ts";
import { isRisky, syntheticValue } from "../effective/value.ts";
import { lookupDefault, machineValue, vendorOf } from "../kb/lookup.ts";
import type { Certainty, KbOption, ProvenanceEntry, ResolvedInit, Rule } from "../types.ts";
import { concernHits } from "./core.ts";

type Verdict = { kind: "restates" } | { kind: "changes" } | { kind: "open"; why: string };

/** Whether the SDK's default for `option` (this init's version) already ignores the signal. */
function againstDefault(input: Parameters<Rule["evaluate"]>[0], init: ResolvedInit, option: KbOption): Verdict {
  const risky = option.risky ?? [];
  const lookup = lookupDefault(input.kb, init.key, option.id);
  if (lookup.found !== "none" && lookup.status !== null && lookup.status !== "unverified") {
    const r = isRisky(risky, syntheticValue(lookup.value, init.site.location));
    if (r === true) return { kind: "restates" };
    if (r === false) return { kind: "changes" };
    return { kind: "open", why: `The default of ${option.id} for this version cannot be compared with the value written` };
  }
  // No default for this version: decide only when every verified row agrees.
  const rows = option.defaults.filter((d) => d.status !== "unverified");
  const verdicts = rows.map((d) => isRisky(risky, syntheticValue(machineValue(d, option.type), init.site.location)));
  if (verdicts.length > 0 && verdicts.every((x) => x === true)) return { kind: "restates" };
  return { kind: "open", why: `The knowledge base does not record whether the SDK honours the signal without ${option.id} for the version in use` };
}

export const CN_003: Rule = {
  id: "CN-003",
  title: "Code turns off the browser's opt-out signal",
  checkTitle: "Code may turn off the browser's opt-out signal",
  concern: "consent.signals",
  severity: "note",
  experimental: false,
  judgesSetting: true,
  looksAt: "Settings written in code that make the SDK ignore the browser's Do Not Track or Global Privacy Control signal, where the SDK's own default honours it.",
  why: "A visitor who turns on Do Not Track or Global Privacy Control has asked not to be tracked; a setting that makes the SDK ignore the signal tracks that visitor anyway.",
  remediation: "Remove the setting the finding names (or set it to the value that honours the signal), so the SDK's default of honouring the browser's signal applies.",
  sends: "Tracks visitors who turned on Do Not Track or Global Privacy Control, and sends to {vendor}",
  evaluate(input) {
    return concernHits(this, input, {
      adjust(hit, init, setting) {
        const vendor = vendorOf(input.kb, init.site.vendor);
        const exposing = new Set(setting.exposedBy ?? []);
        const written = setting.provenance.filter(
          (p): p is Extract<ProvenanceEntry, { kind: "code" }> => p.kind === "code" && p.absent !== true && exposing.has(p.optionId),
        );
        let open: string | null = null;
        let changes = false;
        for (const id of [...new Set(written.map((p) => p.optionId))].sort()) {
          const option = vendor?.options.find((o) => o.id === id);
          if (option === undefined) continue;
          const v = againstDefault(input, init, option);
          if (v.kind === "changes") changes = true;
          else if (v.kind === "open") open ??= v.why;
        }
        // Only a default exposes it, or the code restates a default that already ignores the signal.
        if (!changes && open === null) return null;
        if (changes) return hit;
        const certainty: Certainty = weakest(hit.certainty, "unresolved");
        return { ...hit, certainty, message: { facts: hit.message.facts, inferences: [...hit.message.inferences, { text: open as string, certainty: "unresolved" }] } };
      },
    });
  },
};
