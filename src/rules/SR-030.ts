// SR-030: Replay records element attributes unmasked (concern replay.attributes).
//
// Reports every init whose replay.attributes setting is exposed: a value written in code or a
// default of the resolved version. Gates and reach lower certainty (buildFindings), never remove
// the finding. A knowledge-base marker that keeps attributes out of the recording, on `<html>` or
// `<body>`, is read as in SR-001 (none is recorded with that effect today, so the step is inert).
//
// A second case (up to a version, turning text masking off also turns attribute masking off)
// needs a machine field the knowledge base does not have, so such an init's attributes read
// "could not tell" and nothing is reported.

import type { Rule } from "../types.ts";
import { concernHits, pageMarkerAdjust } from "./core.ts";

export const SR_030: Rule = {
  id: "SR-030",
  title: "Replay records element attributes unmasked",
  checkTitle: "Replay may record element attributes unmasked",
  concern: "replay.attributes",
  severity: "note",
  experimental: false,
  judgesSetting: true,
  looksAt: "Whether session replay records the values of element attributes (title, placeholder, aria-label, alt, data attributes and the like) as they are, from the attribute masking options written in code and the defaults of the SDK version in use.",
  why: "Attributes often repeat what the page shows or hide what it does not: a title with a user's name, a placeholder with an address, a data attribute with an account id; recorded unmasked, they travel to the vendor with the replay.",
  remediation: "Mask element attributes in the replay settings (for example maskAllElementAttributes: true, or a maskAttributes list that names every attribute that can hold personal data).",
  fix: { neutral: "Mask the element attributes that can hold personal data (titles, placeholders, data attributes) in the replay settings." },
  sends: "Sends element attributes (titles, placeholders, data attributes) unmasked to {vendor}",
  evaluate(input) {
    return concernHits(this, input, { adjust: pageMarkerAdjust(input, "replay.attributes", "attributes") });
  },
};
