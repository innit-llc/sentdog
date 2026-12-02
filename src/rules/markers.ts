// Privacy markers on elements, shared by SR-020 and SR-021.

import type { Concern, ElementFact, FileFacts, KbMarker, KnowledgeBase, VendorId } from "../types.ts";
import { markerNames } from "./core.ts";

/** The verified markers of a vendor that keep `concern` out of the recording. */
export function protectingMarkers(kb: KnowledgeBase, vendor: VendorId, concern: Concern): KbMarker[] {
  return (kb.vendors.find((v) => v.vendor === vendor)?.markers ?? []).filter((r) => r.status !== "unverified" && (r.protects ?? []).includes(concern));
}

/** The markers of a vendor the knowledge base has not verified (they never decide; they only lower certainty). */
export function unverifiedMarkers(kb: KnowledgeBase, vendor: VendorId): KbMarker[] {
  return (kb.vendors.find((v) => v.vendor === vendor)?.markers ?? []).filter((r) => r.status === "unverified");
}

/**
 * The marker name an element carries from `rows`, or null; "unknown" when a class written as an
 * expression may hold one. A word such an expression always holds (`clsx("<marker>", x)`,
 * ElementAttribute.words) is carried.
 */
export function carriedMarker(el: ElementFact, rows: readonly KbMarker[]): string | "unknown" | null {
  const classes = el.attributes.filter((a) => a.name === "class" || a.name === "className");
  let unknown = false;
  for (const row of rows) {
    for (const name of markerNames(row.name)) {
      if (row.kind.includes("class")) {
        for (const a of classes) {
          if (a.value === null) {
            if ((a.words ?? []).includes(name)) return name;
            unknown = true;
          } else if (a.value.split(/\s+/).includes(name)) return name;
        }
      }
      if (row.kind.includes("attribute") && el.attributes.some((a) => a.name === name)) return name;
    }
  }
  return unknown ? "unknown" : null;
}

/** Every name the marker rows are written under. */
export function markerNamesOf(rows: readonly KbMarker[]): string[] {
  return [...new Set(rows.flatMap((r) => markerNames(r.name)))].sort();
}

/**
 * The first of `names` written anywhere in a file as a word of its own (not part of a longer name):
 * in its script blocks (the whole file for a script), or in an attribute name or value of its markup
 * (a Vue `:class`, a Svelte `class:` directive). Null when none is. Whatever form it is written in
 * (a constant, a spread, a helper), an element may carry it.
 */
export function writtenMarker(f: FileFacts, names: readonly string[]): string | null {
  if (names.length === 0) return null;
  const texts = [...f.asts.map((a) => a.block.code), ...f.elements.flatMap((el) => el.attributes.flatMap((a) => (a.value === null ? [a.name] : [a.name, a.value])))];
  for (const name of names) {
    const re = new RegExp(`(?<![\\w-])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`);
    if (texts.some((text) => re.test(text))) return name;
  }
  return null;
}

/** The elements of a file that render markup (not script tags), in file order. */
export function viewElements(f: FileFacts): ElementFact[] {
  return f.elements.filter((e) => e.scriptSrc === null && e.tag.toLowerCase() !== "script");
}
