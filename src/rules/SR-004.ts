// SR-004: Replay unmask rule covers most of the page (concern replay.unmaskScope).
//
// Two ways an unmask rule reaches the whole page:
// 1. A broad selector (`body`, `html`, `*`, ...) in an option of the concern: the setting is exposed
//    (the knowledge base's `broad-selector` predicate) and concernHits reports it at the code line.
// 2. An unmask selector of the init (written in code, or the default of the resolved version) that
//    matches an `<html>` or `<body>` element: the marker on the element unmasks the page (a class or
//    attribute the SDK unmasks by default in one major version, or a class the code lists). Reported
//    at the element. A marker on one inner element is the intended narrow use and is never reported.
// 3. A knowledge-base marker that unmasks its element and subtree (`exposes` replay.unmaskScope; a
//    marker fixed in the SDK, with no option that lists it) on `<html>` or `<body>`, whatever its
//    value: reported at the marker by markerElementHits (core.ts). On an inner element a marker
//    written with a value meant to turn it off is SR-033's.
// The element step reads the selector values the effective setting names (a code value of an
// option, else its knowledge-base default), so it never decides differently from the setting about
// which source holds. An element in another file than the init, a value that holds only under a
// condition, or a list that could not be read in full gives at most "unresolved".
//
// The selector and element helpers it shares with SR-032 are in core.ts.

import { weakest } from "../effective/certainty.ts";
import type { Concern, Rule, SourceLocation } from "../types.ts";
import { concernHits, type ElementCandidate, elementHit, markerElementHits, matchSelector, pageElements, selectorLists, settingMessage, settingOf } from "./core.ts";

/** The page root elements a marker reaches the whole page from. */
export function isPageRoot(tag: string): boolean {
  const t = tag.toLowerCase();
  return t === "html" || t === "body";
}

function where(l: SourceLocation): string {
  return `${l.file}:${l.startLine}`;
}

const CONCERN: Concern = "replay.unmaskScope";

export const SR_004: Rule = {
  id: "SR-004",
  title: "Replay unmask rule covers most of the page",
  checkTitle: "Replay unmask rule may cover most of the page",
  concern: CONCERN,
  severity: "warning",
  experimental: false,
  judgesSetting: true,
  looksAt: "Whether an unmask or unblock rule of session replay reaches the whole page: a broad selector (body, html, *) written in code, or an unmask selector of the init (written in code or the SDK version's default) that matches a class or attribute on <html> or <body>.",
  why: "An unmask rule exempts everything below the element it matches from masking; on the page root it undoes text, input or media masking for the whole page, so what masking was meant to keep out of the replay is recorded.",
  remediation: "Remove the unmask or unblock rule from <html> and <body> (the marker or the broad selector) and put it only on the elements that are known to hold no personal data.",
  sends: "Sends the text, inputs or media under the unmasked element, up to the whole page, to {vendor}",
  evaluate(input) {
    const hits = concernHits(this, input);
    const reported = new Set(hits.map((h) => h.initId));
    hits.push(
      ...markerElementHits(this, input, ({ el, name, attribute }) =>
        isPageRoot(el.tag) ? { facts: [`<${el.tag}> at ${attribute.location.file}:${attribute.location.startLine} carries ${name}, which unmasks the element and everything below it, so unmasking reaches the whole page`], inferences: [] } : null,
      ),
    );
    const elements = pageElements(input);
    if (elements.length === 0) return hits;
    const vendors = [...new Set(input.inits.map((i) => i.site.vendor))].sort();
    for (const vendor of vendors) {
      const inits = input.inits.filter((i) => i.site.vendor === vendor && !i.site.inString && !reported.has(i.site.id));
      for (const el of elements) {
        const candidates: ElementCandidate[] = [];
        for (const init of inits) {
          const setting = settingOf(init, CONCERN);
          if (setting === null) continue;
          for (const list of selectorLists(input.kb, init, setting)) {
            const sel = list.selectors.find((x) => matchSelector(x, el) === true);
            if (sel === undefined) continue;
            const fact = `The ${list.source === "code" ? "selector" : "default selector"} "${sel}" of ${list.optionId} matches <${el.tag}> at ${where(el.location)}, so unmasking reaches the whole page`;
            const message = settingMessage(setting, [fact]);
            const inferences = [...message.inferences];
            // Never more certain than the list that matched: a default list is at most "sdk-default".
            // A protected setting takes the weakest of its options, so a code list beside another
            // option's verified default reads "sdk-default"; the finding rests on the code list and the
            // element alone, so it is "code" there when nothing in the setting is unresolved (gates and
            // reach are applied again by buildFindings).
            const onlyDefaultsBeside = setting.certainty === "sdk-default" && !setting.provenance.some((p) => p.kind === "unresolved" || (p.kind === "code" && p.absent === true));
            let certainty = list.source === "code" && list.definite && onlyDefaultsBeside ? "code" : weakest(setting.certainty, list.source === "default" ? "sdk-default" : "code");
            if (!list.definite) {
              certainty = weakest(certainty, "unresolved");
              inferences.push({ text: `${list.optionId} holds this selector only under a condition, or part of its value could not be read`, certainty: "unresolved" });
            }
            candidates.push({ init, setting, certainty, facts: message.facts, inferences });
            break;
          }
        }
        const hit = elementHit(this, vendor, el, candidates);
        if (hit !== null) hits.push(hit);
      }
    }
    return hits;
  },
};
