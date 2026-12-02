// SR-001: Session replay records page text unmasked (concern replay.text).
//
// Reports every init whose replay.text setting is exposed: a value written in code, a default of the
// resolved version, or a code selector narrower than the dashboard's. Recording that appears not to
// happen, an SDK that appears off and an unreached file lower certainty (buildFindings); they never
// remove the finding. A masking marker on `<html>` or `<body>` (a knowledge-base marker that protects
// replay.text) in the init's own file makes the text protected, so nothing is reported; one elsewhere
// (another page, a layout component) may cover the page this init records, so it lowers certainty
// to "unresolved", and so does an unverified marker anywhere.

import type { Rule } from "../types.ts";
import { concernHits, pageMarkerAdjust } from "./core.ts";

export const SR_001: Rule = {
  id: "SR-001",
  title: "Session replay records page text unmasked",
  checkTitle: "Session replay may record page text unmasked",
  concern: "replay.text",
  severity: "error",
  experimental: false,
  judgesSetting: true,
  looksAt: "Whether session replay records the text on the page as it is, from the masking options written in code, the defaults of the SDK version in use, and masking markers on <html> or <body>.",
  why: "A replay keeps what was on screen; with text unmasked, names, messages, account details and anything else shown on the page travel to the vendor and are kept there.",
  remediation: "Mask all text in the replay settings (for example maskAllText: true, or a mask selector that covers the whole page) and unmask only the elements that are known to hold no personal data.",
  fix: { neutral: "Mask all text in the replay settings and unmask only the elements that are known to hold no personal data.", tail: "unmask only the elements that are known to hold no personal data" },
  sends: "Sends the text shown on recorded pages (names, messages, account details) to {vendor}",
  evaluate(input) {
    return concernHits(this, input, { adjust: pageMarkerAdjust(input, "replay.text", "page text") });
  },
};
