// SR-002: Session replay records input values unmasked (concern replay.inputs).
//
// Reports every init whose replay.inputs setting is exposed: a value written in code, a default of
// the resolved version, or a dashboard value declared in the configuration. Recording that appears
// not to happen, an SDK that appears off and an unreached file lower certainty (buildFindings); they
// never remove the finding. A knowledge-base marker that keeps inputs out of the recording, on
// `<html>` or `<body>` in the init's own file, makes the inputs protected, so nothing is reported;
// one elsewhere (another page, a layout component) or an unverified one lowers certainty to
// "unresolved".
//
// The marker step is `pageMarkerAdjust` in core.ts, shared with SR-001, SR-003 and SR-030.

import type { Rule } from "../types.ts";
import { concernHits, pageMarkerAdjust } from "./core.ts";

export const SR_002: Rule = {
  id: "SR-002",
  title: "Session replay records input values unmasked",
  checkTitle: "Session replay may record input values unmasked",
  concern: "replay.inputs",
  severity: "error",
  experimental: false,
  judgesSetting: true,
  looksAt: "Whether session replay records what users type into inputs, text areas and selects, from the input masking options written in code, the defaults of the SDK version in use, a dashboard value declared in the configuration, and masking markers on <html> or <body>.",
  why: "Inputs are where people type their names, addresses, messages, search terms and account details; recorded unmasked, every keystroke's result travels to the vendor and is kept there with the replay.",
  remediation: "Mask all inputs in the replay settings (for example maskAllInputs: true) and unmask only fields that are known to hold no personal data.",
  fix: { neutral: "Mask all inputs in the replay settings and unmask only fields that are known to hold no personal data.", tail: "unmask only fields that are known to hold no personal data" },
  sends: "Sends what users type into fields (names, addresses, messages) to {vendor}",
  evaluate(input) {
    return concernHits(this, input, { adjust: pageMarkerAdjust(input, "replay.inputs", "input values") });
  },
};
