// ER-001: Default personal-data collection is switched on (concern pii.defaults).
//
// Reports an init whose code switches on the SDK's collection of personal data by default (user
// data, IP addresses, cookies, headers). Whether a written value acts depends on the SDK version
// and on other values of the same init (a newer settings object can make an older switch ignored,
// an object that leaves a field unset can turn it on): the knowledge base states this per option
// in `exposedWhen` (requested from the rule core; read through the local type below until
// src/types.ts carries it), as version rows of conditions on the init's config. An option with such
// rows is decided by them alone: a row that holds reports at the written value ("code"), a row that
// cannot be read or a version no row covers reports at "unresolved", and a row with no groups means
// the value does nothing in its versions.
// An option without rows is read from the effective setting, as every other rule does; while
// another option of the concern is also written there, or the knowledge base records no value for
// the exposing option in this version, the hit is at most "unresolved" (which one acts is not
// known without the rows). Defaults nobody wrote are listed in the inventory header, not here.

import { weakest } from "../effective/certainty.ts";
import { lookupDefault } from "../kb/lookup.ts";
import { type Certainty, CERTAINTY_ORDER, type EffectiveSetting, type ResolvedInit, type Rule, type RuleHit, type RuleInput, type SourceLocation } from "../types.ts";
import { codeLine, concernHits, initVersion, rowFor, settingMessage, settingOf, testGroups, whenRows } from "./core.ts";

/** What makes a site's own reading weaker than its code (an import not traced, a call tied to no init, a floor-kept site). */
export function siteCap(init: ResolvedInit): Certainty {
  return init.site.untracedImport !== undefined || init.site.untiedCall === true || init.site.floorKept === true ? "unresolved" : "code";
}

export const ER_001: Rule = {
  id: "ER-001",
  title: "Default personal-data collection is switched on",
  checkTitle: "Default personal-data collection may be switched on",
  concern: "pii.defaults",
  severity: "warning",
  experimental: false,
  judgesSetting: true,
  looksAt: "The SDK's switches for collecting personal data by default (user data and IP addresses, and with them cookies and headers), as written in the init, read against the SDK version in use.",
  why: "These switches make the SDK add user details and IP addresses to its events, and the cookies and headers of the requests it reports on (on a server, the requests it handles; in a browser, the failed requests it reports), without any further code, so personal data reaches the vendor that the app's own code never sends.",
  remediation: "Remove the switch that turns default collection on, or replace it with the SDK's per-category settings and leave user data, cookies and headers off unless they are needed.",
  sends: "Sends user details and IP addresses with its events, and the cookies and headers of the requests it reports on, to {vendor}",
  evaluate(input) {
    const out: RuleHit[] = [];
    const plain = concernHits(this, input);
    const plainByInit = new Map(plain.map((h) => [h.initId, h]));
    for (const init of input.inits) {
      if (init.site.inString) continue;
      const setting = settingOf(init, this.concern);
      if (setting === null) continue;
      const vendor = input.kb.vendors.find((v) => v.vendor === init.site.vendor);
      const options = (vendor?.options ?? []).filter((o) => o.concern === this.concern && setting.options.includes(o.id));
      const ruled = options.filter((o) => whenRows(o, "exposedWhen") !== null);
      const plainHit = plainByInit.get(init.site.id) ?? null;
      if (ruled.length === 0) {
        if (plainHit !== null) out.push(capUntold(plainHit, init, setting, input));
        continue;
      }
      // Options with rows are decided by them; the others keep the effective setting's reading.
      const ruledIds = new Set(ruled.map((o) => o.id));
      const facts: string[] = [];
      const inferences: { text: string; certainty: Certainty }[] = [];
      const candidates: { certainty: Certainty; at: SourceLocation }[] = [];
      const version = initVersion(init);
      for (const o of ruled) {
        const line = codeLine(setting, o.id);
        if (line === null) continue;
        const { row, known } = rowFor(whenRows(o, "exposedWhen") ?? [], init);
        const held = !known ? null : row === null ? false : testGroups(init.site.config, row.anyOf);
        if (held === false) continue;
        if (held === true) facts.push(`${o.id} is written at ${line.file}:${line.startLine}, and with version ${version} it switches collection on (knowledge base, ${row?.versions})`);
        else inferences.push({ text: `${o.id} is written at ${line.file}:${line.startLine}; whether it switches collection on ${known ? "depends on values the code does not show" : "depends on the version, which could not be read"}`, certainty: "unresolved" });
        candidates.push({ certainty: held === true ? weakest("code", siteCap(init)) : "unresolved", at: line });
      }
      const others = (setting.exposedBy ?? []).filter((id) => !ruledIds.has(id));
      if (plainHit !== null && others.length > 0) {
        const base = settingMessage(setting);
        facts.push(...base.facts);
        inferences.push(...base.inferences);
        candidates.push({ certainty: plainHit.certainty, at: plainHit.location });
      }
      const pick = candidates.sort((a, b) => CERTAINTY_ORDER.indexOf(a.certainty) - CERTAINTY_ORDER.indexOf(b.certainty) || a.at.startLine - b.at.startLine || a.at.startColumn - b.at.startColumn)[0];
      if (pick === undefined) continue;
      const best = pick.certainty;
      const at = pick.at;
      out.push({ ruleId: this.id, initId: init.site.id, vendor: init.site.vendor, concern: this.concern, severity: this.severity, certainty: best, location: at, effective: setting, message: { facts: [...new Set(facts)], inferences } });
    }
    return out;
  },
};

/**
 * Without knowledge-base rows, a hit from the effective setting is kept, but at most "unresolved"
 * while another option of the concern is written for the init (it may make this one ignored) or
 * the knowledge base records no value for the exposing option in this version (it may not exist).
 */
function capUntold(hit: RuleHit, init: ResolvedInit, setting: EffectiveSetting, input: RuleInput): RuleHit {
  const by = new Set(setting.exposedBy ?? []);
  const reasons: string[] = [];
  const written = setting.provenance.filter((p) => p.kind === "code" && p.absent !== true && !by.has(p.optionId));
  for (const p of written) if (p.kind === "code") reasons.push(`${p.optionId} is also written at ${p.location.file}:${p.location.startLine} and may decide whether ${[...by].join(", ")} acts`);
  for (const id of by) {
    if (codeLine(setting, id) === null) continue;
    const d = lookupDefault(input.kb, init.key, id);
    if (d.found !== "none" && d.value === null && d.status !== "unverified") reasons.push(`The knowledge base records no value for ${id} in ${d.matched}; the written value may have no effect there`);
  }
  if (reasons.length === 0) return hit;
  return { ...hit, certainty: weakest(hit.certainty, "unresolved"), message: { facts: hit.message.facts, inferences: [...hit.message.inferences, ...reasons.map((text) => ({ text, certainty: "unresolved" as Certainty }))] } };
}
