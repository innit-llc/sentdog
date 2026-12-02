// SR-033: Unmask marker value is ignored (concern replay.unmaskScope).
//
// A knowledge-base marker that unmasks its element and subtree and whose value the SDK never reads
// (KbMarker.valueIgnored: the SDK checks only that the attribute is there), written on an inner
// element with a value meant to turn it off (`"false"`, `"0"`, `"no"`, `"off"`): the element is
// unmasked all the same. A value written as an expression may be such a value, so it is at most
// "unresolved"; any other written value (`"true"`, none) is the intended unmask and is not reported.
// On `<html>` or `<body>` the marker reaches the whole page, which is SR-004's (any value). Found
// and tied to an init by markerElementHits (core.ts), as AC-002's markers are.

import type { Rule } from "../types.ts";
import { markerElementHits } from "./core.ts";
import { isPageRoot } from "./SR-004.ts";

/** Values that read as "off" (compared without case and surrounding space). */
const OFF_VALUES = new Set(["false", "0", "no", "off"]);

export const SR_033: Rule = {
  id: "SR-033",
  title: "Unmask marker value is ignored",
  checkTitle: "Unmask marker value may be ignored",
  concern: "replay.unmaskScope",
  severity: "warning",
  experimental: false,
  looksAt: "Unmask markers on elements whose value the session replay SDK never reads (it checks only that the attribute is there), written with a value meant to keep the element masked, such as \"false\".",
  why: "The SDK unmasks an element that carries the attribute whatever its value, so a value written to keep the element masked unmasks it and everything below it, and what it shows is recorded.",
  remediation: "Remove the unmask attribute from the element instead of setting it to \"false\"; render the attribute only on the elements that are meant to be unmasked.",
  sends: "Sends the text and content under the element, unmasked, to {vendor}",
  evaluate(input) {
    return markerElementHits(this, input, ({ el, row, name, attribute }) => {
      if (row.valueIgnored !== true || isPageRoot(el.tag) || !row.kind.includes("attribute") || attribute.name !== name) return null;
      const at = `${attribute.location.file}:${attribute.location.startLine}`;
      if (attribute.value === null) {
        return {
          facts: [`<${el.tag}> at ${at} carries ${name} with a value written as an expression`],
          inferences: [{ text: `If the expression can be "false", the element is unmasked all the same: the SDK reads only that ${name} is there`, certainty: "unresolved" }],
          certainty: "unresolved",
        };
      }
      if (!OFF_VALUES.has(attribute.value.trim().toLowerCase())) return null;
      return { facts: [`<${el.tag}> at ${at} carries ${name}="${attribute.value}", and the SDK reads only that ${name} is there, not its value, so the element and everything below it are unmasked`], inferences: [] };
    });
  },
};
