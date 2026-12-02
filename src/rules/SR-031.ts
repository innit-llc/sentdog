// SR-031: Replay records request URLs (concern replay.network.timing).
//
//
// Reports every init whose replay.network.timing setting is exposed (concernHits): network timing
// capture (the URL and timing of each request recorded with the replay) turned on by a value
// written in code, by a default of the resolved version, or by a dashboard value code does not
// override. Gates, reach and the floor are already in the setting's certainty.

import type { Rule } from "../types.ts";
import { concernHits } from "./core.ts";

export const SR_031: Rule = {
  id: "SR-031",
  title: "Replay records request URLs",
  checkTitle: "Replay may record request URLs",
  concern: "replay.network.timing",
  severity: "note",
  experimental: false,
  judgesSetting: true,
  looksAt: "Whether session replay records the URL and timing of each network request the page makes, from the options written in code and the defaults of the SDK version in use.",
  why: "Request URLs often carry identifiers and personal data in their path and query string (user ids, email addresses, search terms, tokens). Recorded with the session, they travel to the vendor and are kept there.",
  remediation: "Turn network timing capture off (for example capture_performance: false), or keep personal data out of request URLs (send it in request bodies or headers the replay does not record).",
  fix: { neutral: "Turn network timing capture off in the replay settings, or keep personal data out of request URLs (send it in request bodies or headers the replay does not record).", tail: "or keep personal data out of request URLs" },
  sends: "Sends the URLs the page requests, with any ids, emails or tokens in them, to {vendor}",
  evaluate(input) {
    return concernHits(this, input);
  },
};
