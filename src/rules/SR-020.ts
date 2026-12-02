// SR-020: Sibling views are masked inconsistently (concern replay.text). Experimental: shown only with
// --experimental and never counted for the exit code.
//
// A guess from names: in one folder, view files whose names start with the same word
// (`InvoiceList.tsx`, `InvoiceDetail.tsx`) differ in whether any of their elements carries a
// verified marker of a vendor that keeps text out of the replay. Each sibling without one is
// reported, for a vendor with an init whose replay text setting is not protected, at its first
// element. Certainty is always "heuristic": similar names do not prove similar content. The
// pipeline reads the views beside every marked view for the experimental rules only.

import { isTestLikePath } from "../walk/test-like.ts";
import type { FileFacts, KnowledgeBase, RelPath, Rule, RuleHit } from "../types.ts";
import { carriedMarker, protectingMarkers, viewElements } from "./markers.ts";
import { markerNames, settingOf } from "./core.ts";

const GENERIC = new Set(["index", "page", "app", "main", "layout", "root", "base", "default", "use", "the", "my", "new"]);

/** The first word of a file name (`InvoiceList.tsx` gives "invoice"), or null when it says nothing. */
export function firstWord(file: RelPath): string | null {
  const base = file.slice(file.lastIndexOf("/") + 1);
  const stem = base.includes(".") ? base.slice(0, base.indexOf(".")) : base;
  const word = stem.replace(/([a-z0-9])([A-Z])/g, "$1 $2").split(/[\s_.-]+/)[0]?.toLowerCase() ?? "";
  return word.length < 3 || GENERIC.has(word) ? null : word;
}

function dirOf(file: RelPath): string {
  return file.includes("/") ? file.slice(0, file.lastIndexOf("/")) : "";
}

/** Files with an element that carries a verified marker keeping replay text out, for any vendor. */
export function markedViewFiles(facts: readonly FileFacts[], kb: KnowledgeBase): RelPath[] {
  const rows = kb.vendors.flatMap((v) => protectingMarkers(kb, v.vendor, "replay.text"));
  if (rows.length === 0) return [];
  return facts.filter((f) => viewElements(f).some((el) => typeof carriedMarker(el, rows) === "string" && carriedMarker(el, rows) !== "unknown")).map((f) => f.file);
}

export const SR_020: Rule = {
  id: "SR-020",
  title: "Sibling views are masked inconsistently",
  checkTitle: "Sibling views may be masked inconsistently",
  concern: "replay.text",
  severity: "note",
  experimental: true,
  looksAt: "Guess from names: view files in one folder whose names start with the same word, where some carry a replay masking marker and others carry none.",
  why: "Views with similar names often show similar data; when one is masked in the replay and its sibling is not, the sibling's text may be recorded by oversight.",
  remediation: "Check whether the unmarked view shows the same kind of data as its marked siblings, and if so add the same replay masking marker to it.",
  sends: "Sends the unmarked view's text with the replay to {vendor}",
  evaluate(input) {
    const out: RuleHit[] = [];
    const views = input.facts.filter((f) => viewElements(f).length > 0 && !isTestLikePath(f.file));
    const groups = new Map<string, FileFacts[]>();
    for (const f of views) {
      const w = firstWord(f.file);
      if (w === null) continue;
      const key = `${dirOf(f.file)}\0${w}`;
      groups.set(key, [...(groups.get(key) ?? []), f]);
    }
    const vendors = [...new Set(input.inits.filter((i) => !i.site.inString).map((i) => i.site.vendor))].sort();
    for (const vendor of vendors) {
      const rows = protectingMarkers(input.kb, vendor, "replay.text");
      if (rows.length === 0) continue;
      const open = input.inits.filter((i) => i.site.vendor === vendor && !i.site.inString && (settingOf(i, "replay.text")?.state ?? "protected") !== "protected");
      if (open.length === 0) continue;
      const names = rows.flatMap((r) => markerNames(r.name)).sort();
      for (const files of [...groups.values()]) {
        if (files.length < 2) continue;
        const state = files.map((f) => {
          const marks = viewElements(f).map((el) => carriedMarker(el, rows));
          return { f, marked: marks.some((m) => m !== null && m !== "unknown"), unknown: marks.includes("unknown") };
        });
        const marked = state.filter((s) => s.marked);
        if (marked.length === 0) continue;
        for (const s of state) {
          if (s.marked || s.unknown) continue;
          const el = viewElements(s.f)[0];
          if (el === undefined) continue;
          const tie = input.initFor(vendor, s.f.file);
          const init = open.find((i) => i.site.id === tie) ?? (open.length === 1 ? open[0] : undefined);
          out.push({
            ruleId: this.id,
            initId: init?.site.id ?? null,
            vendor,
            concern: this.concern,
            severity: this.severity,
            certainty: "heuristic",
            location: el.location,
            effective: init === undefined ? null : settingOf(init, this.concern),
            message: {
              facts: [`${s.f.file} carries none of ${names.join(", ")}, while ${marked.map((m) => m.f.file).join(", ")} in the same folder, with a name that starts with the same word, does`],
              inferences: [{ text: "Only the similar names suggest that the views show the same kind of data", certainty: "heuristic" }],
            },
          });
        }
      }
    }
    return out;
  },
};
