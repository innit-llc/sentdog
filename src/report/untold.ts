// The settings a scan could not tell from code ("could not tell"), named in every output.
//
// A setting a rule judges (Rule.judgesSetting) that code does not settle (a spread at the root of a
// replay config or inside the object written at a key of an option's path, a whole config read at run
// time) gives no finding either way, unless its default is risky: then the finding stays, at most
// "unresolved" (EffectiveSetting.throughUnread), and the setting is named here as well. So that no
// output is silent about it, the scan report lists it (ScanReport.couldNotTell: JSON, and the SARIF
// run's properties), and the terminal and Markdown name it where they would otherwise say "No
// findings.". One selection for all of them.

import { UNREAD_REASON } from "../effective/effective.ts";
import { TEST_LIKE_REASONS } from "../reach/reach.ts";
import type { Concern, EffectiveSetting, Finding, Reachability, ResolvedInit, Rule, UntoldSettings } from "../types.ts";
import { ruleConcerns } from "../types.ts";

/** The start of the reason an integration tied to no init carries (effective.ts): its init decides. */
export const INTEGRATION_ONLY = "an integration not tied to an init";

/** Test, story, mock and fixture files ("test"), example, demo and documentation folders ("example"), by the reason reach gives. */
export function testLikeKind(r: Reachability): "test" | "example" | null {
  if (r.reason === TEST_LIKE_REASONS.test) return "test";
  if (r.reason === TEST_LIKE_REASONS.example) return "example";
  return null;
}

/**
 * Per init, the settings a rule judges (Rule.judgesSetting) that the scan could not tell from code (the
 * inventory's "could not tell"):
 * - with no finding covering them: every such replay setting; any other setting only where code the
 *   scan could not read may set it (a spread inside the object written at a key of an option's path, a
 *   root spread, a config held in a call: UNREAD_REASON), not where the knowledge base has no verified
 *   default for the version;
 * - reported by a finding only because a risky default stands unless code the scan could not read
 *   changes it (EffectiveSetting.throughUnread; IN6's (a)): named too, as `reported`.
 * Left out: inits in test, story, mock and example files, in a string, a call or an integration tied
 * to no init, and, for replay settings, an init whose recording appears off (they are not in play; the
 * vendor line says so). A finding belongs to the init whose enablement it carries (the same object).
 */
export function untoldSettings(findings: readonly Finding[], inits: readonly ResolvedInit[], rules: readonly Rule[]): { init: ResolvedInit; concerns: Concern[]; reported: Concern[] }[] {
  const judged = new Set<string>(rules.filter((r) => !r.experimental && r.judgesSetting === true).flatMap((r) => ruleConcerns(r)));
  const out: { init: ResolvedInit; concerns: Concern[]; reported: Concern[] }[] = [];
  for (const init of inits) {
    if (init.site.inString || init.site.untiedCall === true || testLikeKind(init.reachability) !== null) continue;
    if (init.enablement.provenance.some((p) => p.kind === "unresolved" && p.reason.startsWith(INTEGRATION_ONLY))) continue;
    const replayOff = init.enablement.replay === "impossible";
    const listed = (e: EffectiveSetting): boolean =>
      e.concern.startsWith("replay.") ? !replayOff : e.provenance.some((p) => p.kind === "unresolved" && p.reason === UNREAD_REASON);
    const covered = (e: EffectiveSetting): boolean => findings.some((f) => f.concern === e.concern && f.enablement === init.enablement);
    const judgedHere = init.effective.filter((e) => e.options.length > 0 && judged.has(e.concern));
    const open = judgedHere.filter((e) => e.state === "unknown" && listed(e) && !covered(e));
    const reported = judgedHere.filter((e) => e.state === "exposed" && e.throughUnread === true && covered(e));
    const concerns = judgedHere.filter((e) => open.includes(e) || reported.includes(e)).map((e) => e.concern);
    if (concerns.length > 0) out.push({ init, concerns, reported: reported.map((e) => e.concern) });
  }
  return out;
}

/** The same list as the report carries it: vendor, the setup call, and each setting with the rules that judge it. Sorted by place. */
export function couldNotTell(findings: readonly Finding[], inits: readonly ResolvedInit[], rules: readonly Rule[]): UntoldSettings[] {
  const ruleIds = (c: Concern): string[] => rules.filter((r) => !r.experimental && r.judgesSetting === true && ruleConcerns(r).includes(c)).map((r) => r.id).sort();
  return untoldSettings(findings, inits, rules)
    .map(({ init, concerns, reported }) => ({
      vendor: init.site.vendor,
      location: init.site.location,
      settings: concerns.map((concern) => ({ concern, ruleIds: ruleIds(concern), ...(reported.includes(concern) ? { reported: true as const } : {}) })),
    }))
    .sort((a, b) => (a.location.file < b.location.file ? -1 : a.location.file > b.location.file ? 1 : a.location.startLine - b.location.startLine || a.location.startColumn - b.location.startColumn || (a.vendor < b.vendor ? -1 : a.vendor > b.vendor ? 1 : 0)));
}
