// SR-021: Declared-sensitive view is not masked (concern replay.text).
//
// A view file the user declares sensitive (`declared.sensitivePaths` in the configuration file,
// globs from the target root, an entry also covering the files under the folder it names; a
// declaration counts as strongly as code) whose elements carry no verified marker of the vendor
// that keeps text out of the replay, for an init whose replay text setting is exposed. Reported at
// the view's first element. The pipeline reads the declared files even when they never mention an
// SDK.
//
// Nothing is reported when the view is covered: an element of it carries such a marker (a class
// written in place, or a word a class expression always holds, such as `clsx("<marker>", x)`), or
// a definite mask or block selector of the init matches one of its elements. The selectors read are
// those of every option of the vendor whose matched elements keep text out and whose type is a
// string: a mask list beside a switch that masks all text, and a block list (a blocked element is
// recorded as an empty placeholder, so its text is not recorded either; KbOption.protects), not only
// the options the setting is decided by. A covered view is still reported, at most "unresolved", when
// an option that undoes a mask or a block for the elements it matches (an unmask or unblock list) is
// written for the init, or its default may match an element of the view.
//
// Certainty is the setting's own, at most "unresolved" when the scan cannot decide:
// - the view cannot be tied to one init (RuleInput.initFor: no init in its file and not exactly one
//   whose file one entry loads together with it);
// - a class attribute of the view is an expression that may hold a marker;
// - an element of the view carries a marker of the vendor the knowledge base has not verified, or
//   a marker name is written in the view in a form the element reading does not see (a constant, a
//   spread, a Vue or Svelte class binding);
// - a marker name is written in another file read (an element there may wrap this view; nesting
//   across files is not read), or a mask or block selector is written in code;
// - a mask or block selector of the init could match an element of the view (not readable, or a form
//   this check does not match), or holds only for another version;
// - the view is covered, but an unmask or unblock list may undo that for an element of it.

import { weakest } from "../effective/certainty.ts";
import { pathEntryRegExp } from "../effective/value.ts";
import { isTestLikePath } from "../walk/test-like.ts";
import { TOOL_NAME } from "../name.ts";
import type { Certainty, ResolvedInit, Rule, RuleHit } from "../types.ts";
import { carriedMarker, markerNamesOf, protectingMarkers, unverifiedMarkers, viewElements, writtenMarker } from "./markers.ts";
import { concernSelectorLists, matchSelector, settingMessage, settingOf, undoingOptions } from "./core.ts";

const CONCERN = "replay.text" as const;

export const SR_021: Rule = {
  id: "SR-021",
  title: "Declared-sensitive view is not masked",
  checkTitle: "Declared-sensitive view may not be masked",
  concern: CONCERN,
  severity: "error",
  experimental: false,
  looksAt: "View files listed in declared.sensitivePaths of the configuration file that carry no replay masking marker, for a session replay whose text masking is off.",
  why: "The views you declare sensitive show the data you least want recorded; with text masking off and no marker on them, their text is recorded and sent with every replay.",
  remediation: `Add the vendor's replay masking marker to the root element of the declared view (${TOOL_NAME} kb show <vendor> lists the markers), or mask all text in the replay settings.`,
  sends: "Sends the text of a view you declared sensitive with the replay to {vendor}",
  evaluate(input) {
    const declared = input.config.declared.sensitivePaths;
    if (declared === null || declared.value.length === 0) return [];
    const globs = declared.value.map((g) => pathEntryRegExp(g));
    const configFile = input.config.file ?? "the configuration";
    const files = input.facts.filter((f) => globs.some((g) => g.test(f.file)) && viewElements(f).length > 0 && !isTestLikePath(f.file));
    const out: RuleHit[] = [];
    const vendors = [...new Set(input.inits.filter((i) => !i.site.inString).map((i) => i.site.vendor))].sort();
    for (const vendor of vendors) {
      const rows = protectingMarkers(input.kb, vendor, CONCERN);
      const names = markerNamesOf(rows);
      const unverified = unverifiedMarkers(input.kb, vendor);
      // Every marker name of the vendor that may keep text out (the unverified ones only lower certainty).
      const anyNames = markerNamesOf([...rows, ...unverified]);
      const inits = input.inits.filter((i) => i.site.vendor === vendor && !i.site.inString);
      for (const f of files) {
        const els = viewElements(f);
        const marks = els.map((el) => carriedMarker(el, rows));
        const marked = marks.find((m) => m !== null && m !== "unknown") ?? null;
        const tie = input.initFor(vendor, f.file);
        const candidates: ResolvedInit[] = tie === null ? inits : inits.filter((i) => i.site.id === tie);
        const exposed = candidates.filter((i) => settingOf(i, CONCERN)?.state === "exposed");
        if (exposed.length === 0) continue;
        const init = exposed[0] as ResolvedInit;
        const setting = settingOf(init, CONCERN);
        if (setting === null) continue;
        const lists = concernSelectorLists(input.kb, init, setting);
        // What covers the view: a marker on one of its elements, or a definite selector matching one.
        let covered: string | null = marked === null ? null : `An element of it carries ${marked}`;
        if (covered === null) {
          for (const l of lists) {
            if (!l.definite) continue;
            const hit = l.selectors.map((s) => ({ s, el: els.find((el) => matchSelector(s, el) === true) })).find((x) => x.el !== undefined);
            if (hit !== undefined) {
              covered = `${l.optionId} lists ${hit.s}, which matches <${(hit.el as (typeof els)[number]).tag}> of it`;
              break;
            }
          }
        }
        const undo = covered === null ? [] : undoingOptions(input.kb, init, els);
        if (covered !== null && undo.length === 0) continue;
        const facts = [
          `${f.file} is declared sensitive (${configFile}:${declared.line}, declared.sensitivePaths)`,
          covered ?? (names.length > 0 ? `None of its elements carries ${names.join(", ")}` : "The knowledge base records no marker of this vendor that keeps text out of the replay"),
        ];
        const message = settingMessage(setting, facts);
        const inferences = [...message.inferences];
        let certainty: Certainty = setting.certainty;
        const cap = (text: string): void => {
          certainty = weakest(certainty, "unresolved");
          inferences.push({ text, certainty: "unresolved" });
        };
        if (covered !== null) cap(`${undo.join(", ")} may undo the mask or block for an element of the view (an unblock list wins over a block list; an unmask list nearer than a mask selector unmasks), and its text is then recorded`);
        if (tie === null) cap(`The view could not be tied to one init${inits.length > 1 ? ` (${inits.length} inits of this vendor)` : ""}; it may not be on a page that init records`);
        if (marks.includes("unknown")) cap("A class attribute of the view is written as an expression and may hold a masking marker");
        const carried = els.map((el) => carriedMarker(el, unverified)).find((m) => m !== null && m !== "unknown");
        if (carried !== undefined) cap(`An element of the view carries ${carried}, which the knowledge base has not verified`);
        else {
          const own = writtenMarker(f, anyNames);
          if (own !== null) cap(`${own} is written in the view in a form this check does not read on an element, and an element may carry it`);
        }
        for (const o of input.facts) {
          if (o.file === f.file) continue;
          const name = writtenMarker(o, anyNames);
          if (name === null) continue;
          cap(`${name} is written in ${o.file}; an element there may wrap this view, and nesting across files is not read`);
          break;
        }
        if (covered === null && lists.some((l) => l.source === "code" && l.selectors.length > 0)) cap("A mask or block selector is written for the init and may match an element that wraps this view");
        if (covered === null && lists.some((l) => !l.definite || l.selectors.some((s) => els.some((el) => matchSelector(s, el) === null)))) cap("A mask or block selector of the init may match an element of the view (not read in full, or a form this check does not match)");
        out.push({
          ruleId: this.id,
          initId: tie === null && exposed.length > 1 ? null : init.site.id,
          vendor,
          concern: CONCERN,
          severity: this.severity,
          certainty,
          location: (els[0] as (typeof els)[number]).location,
          effective: setting,
          message: { facts: message.facts, inferences },
        });
      }
    }
    return out;
  },
};
