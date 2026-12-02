// ID-003: Identifiers are passed between services (concern identity.forwarded).
//
// Reports every init whose identity.forwarded setting is exposed (concernHits): the SDK reads another
// product's identifiers (its cookies) and puts them in its own events, or hands its own identifiers
// to another product's SDK on the page. The state comes from a value written in code (a cookie list
// naming another product's identifier cookie, a switch left on) or from a verified default of the SDK
// version in use; the switch that stops it is a knowledge-base option that only activates
// (KbOption.activatesOnly), so a literal "off" keeps a written value at most "unresolved".
//
// Nothing is passed while the other product's cookie or page object is absent, and a file read alone
// cannot show that it is there. The certainty could be raised only when the other product's init is
// reached from the same entry and the knowledge base verifies that it creates the identifier; no such
// counterpart field exists, so every hit is capped at "unresolved" and says what it waits for.
// Gates, reach and the floor are already in the setting's certainty; buildFindings applies the gates
// again. The rule reads nothing but the effective setting.

import { weakest } from "../effective/certainty.ts";
import type { Rule } from "../types.ts";
import { concernHits } from "./core.ts";

const WAITS =
  "Identifiers pass only while the other product's cookie or page object is present; whether that product runs on these pages is not shown by this code";

export const ID_003: Rule = {
  id: "ID-003",
  title: "Identifiers are passed between services",
  checkTitle: "Identifiers may be passed between services",
  concern: "identity.forwarded",
  severity: "note",
  experimental: false,
  judgesSetting: true,
  looksAt:
    "Whether an analytics SDK reads the identifier cookies of other products (advertising and analytics cookies) and sends them with its own events, or hands its own identifiers to another product's SDK on the page, from the options written in code and the defaults of the SDK version in use.",
  why: "Identifiers carried from one service to another let both link the same person's activity across their data, beyond what either collects alone.",
  remediation:
    "Switch off the SDK's capture of other products' identifier cookies, or list only cookies of your own, unless the link between the two services is intended.",
  fix: {
    neutral: "Switch off the SDK's capture of other products' identifier cookies, or list only cookies of your own.",
    tail: "or keep only cookies of your own in the list",
  },
  sends: "Sends identifiers set by other products (their cookies) with each event to {vendor}, when those cookies are present",
  evaluate(input) {
    return concernHits(this, input, {
      adjust: (hit) => ({
        ...hit,
        certainty: weakest(hit.certainty, "unresolved"),
        message: { facts: hit.message.facts, inferences: [...hit.message.inferences, { text: WAITS, certainty: "unresolved" }] },
      }),
    });
  },
};
