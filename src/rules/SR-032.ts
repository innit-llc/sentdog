// SR-032: Privacy marker has no effect on replay (concern replay.text).
//
// An element that carries a privacy marker the knowledge base records as having no effect on the
// replay's text (the requested machine field `noEffectOn`; verified rows only), and no marker of the same vendor that does keep its text out, is reported
// for an init of that vendor whose replay.text setting is not protected. The element's text is then
// recorded although the marker suggests otherwise. Nothing is reported:
// - when a mask selector of the init (written in code or the version's default) matches the element;
// - when a verified marker that protects replay.text is on `<html>` or `<body>` in the init's own
//   file (SR-001 reads the page as protected), or, in a JSX file, on an element that encloses it.
// Certainty is the setting's own, at most "unresolved" when the element is in another file than the
// init, when a protecting marker in the same markup file may enclose it, or when a mask selector
// could not be read in full.

import { weakest } from "../effective/certainty.ts";
import type { Concern, ElementFact, KbMarker, Rule, RuleHit, SourceLocation } from "../types.ts";
import { classTokens, type ElementCandidate, elementHit, locCmp, markerNames, matchSelector, pageMarkers, selectorLists, settingMessage, settingOf } from "./core.ts";

const CONCERN: Concern = "replay.text";

/** Local until the rule core adds it to KbMarker: the replay concerns a privacy marker does not keep out. */
type MarkerRow = KbMarker & { noEffectOn?: Concern[] };

function carries(el: ElementFact, row: KbMarker): string | null {
  const classes = classTokens(el);
  for (const name of markerNames(row.name)) {
    if (row.kind.includes("class") && classes !== null && classes.has(name)) return name;
    if (row.kind.includes("attribute") && el.attributes.some((a) => a.name === name)) return name;
  }
  return null;
}

function encloses(outer: SourceLocation, inner: SourceLocation): boolean {
  if (outer.file !== inner.file) return false;
  const startsBefore = outer.startLine < inner.startLine || (outer.startLine === inner.startLine && outer.startColumn <= inner.startColumn);
  const endsAfter = outer.endLine > inner.endLine || (outer.endLine === inner.endLine && outer.endColumn >= inner.endColumn);
  return startsBefore && endsAfter && !(outer.startLine === inner.startLine && outer.startColumn === inner.startColumn);
}

function where(l: SourceLocation): string {
  return `${l.file}:${l.startLine}`;
}

export const SR_032: Rule = {
  id: "SR-032",
  title: "Privacy marker has no effect on replay",
  checkTitle: "Privacy marker may have no effect on replay",
  concern: CONCERN,
  severity: "warning",
  experimental: false,
  looksAt: "Elements that carry a privacy marker which, according to the knowledge base, does not keep text out of session replay (it acts only on other data collection), where the init's replay text masking does not cover them otherwise.",
  why: "A marker that hides an element from event collection but not from the replay looks like protection in the code while the element's text is still recorded and sent with the replay.",
  remediation: "Add the vendor's replay masking or blocking marker to the element as well (the finding lists the markers the knowledge base records; see also `kb show <vendor>`), or cover the element with a mask selector in the replay settings.",
  sends: "Sends the marked element's text with the replay to {vendor}, although the marker keeps it out of events",
  evaluate(input) {
    const out: RuleHit[] = [];
    const vendors = [...new Set(input.inits.map((i) => i.site.vendor))].sort();
    for (const vendor of vendors) {
      const rows = (input.kb.vendors.find((v) => v.vendor === vendor)?.markers ?? []) as MarkerRow[];
      const inert = rows.filter((r) => r.status !== "unverified" && (r.noEffectOn ?? []).includes(CONCERN));
      if (inert.length === 0) continue;
      const protecting = rows.filter((r) => r.status !== "unverified" && (r.protects ?? []).includes(CONCERN));
      const protectNames = protecting.flatMap((r) => markerNames(r.name)).sort();
      const page = pageMarkers(input, vendor, CONCERN).filter((m) => m.verified);
      const inits = input.inits.filter((i) => i.site.vendor === vendor && !i.site.inString);
      const all = input.facts.flatMap((f) => f.elements);
      const guards = all.filter((el) => protecting.some((r) => carries(el, r) !== null));
      const elements = all
        .map((el) => ({ el, marker: inert.map((r) => carries(el, r)).find((n) => n !== null) ?? null }))
        .filter((x): x is { el: ElementFact; marker: string } => x.marker !== null && !protecting.some((r) => carries(x.el, r) !== null))
        .sort((a, b) => locCmp(a.el.location, b.el.location));
      for (const { el, marker } of elements) {
        // Proven enclosed by a protecting element (a JSX element's location spans its children).
        if (guards.some((g) => g.source === "jsx" && encloses(g.location, el.location))) continue;
        const candidates: ElementCandidate[] = [];
        for (const init of inits) {
          const setting = settingOf(init, CONCERN);
          if (setting === null || setting.state === "protected") continue;
          if (page.some((m) => m.location.file === init.site.location.file)) continue;
          const lists = selectorLists(input.kb, init, setting);
          if (lists.some((l) => l.definite && l.selectors.some((s) => matchSelector(s, el) === true))) continue;
          const facts = [`<${el.tag}> at ${where(el.location)} carries ${marker}, which the knowledge base records as having no effect on the replay's text`];
          if (protectNames.length > 0) facts.push(`Markers that keep text out of the replay: ${protectNames.join(", ")}`);
          const message = settingMessage(setting, facts);
          const inferences = [...message.inferences];
          let certainty = setting.certainty;
          const open = lists.filter((l) => !l.definite || l.selectors.some((s) => matchSelector(s, el) === null)).map((l) => l.optionId);
          if (open.length > 0) {
            certainty = weakest(certainty, "unresolved");
            inferences.push({ text: `${[...new Set(open)].join(", ")} may cover the element (a value under a condition, a value not read in full, or a selector this check cannot match)`, certainty: "unresolved" });
          }
          const guard = guards.find((g) => g.source !== "jsx" && g.location.file === el.location.file && locCmp(g.location, el.location) < 0);
          if (guard !== undefined) {
            certainty = weakest(certainty, "unresolved");
            inferences.push({ text: `A protecting marker at ${where(guard.location)} may enclose the element`, certainty: "unresolved" });
          }
          candidates.push({ init, setting, certainty, facts: message.facts, inferences });
        }
        const hit = elementHit(this, vendor, el, candidates);
        if (hit !== null) out.push(hit);
      }
    }
    return out;
  },
};
