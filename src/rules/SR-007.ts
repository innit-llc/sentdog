// SR-007: Replay attaches console output (concern replay.console).
//
//
// Reports every init whose replay.console setting is exposed (concernHits): console capture turned
// on by a value written in code, by a default of the resolved version, or by a dashboard value code
// does not override. An SDK that attaches console output to every replay with no option to turn it
// off has no option row for this concern: the setting is "unknown", nothing is reported, and the
// fact belongs to the vendor's summary in the report header (header items). Gates, reach and the
// floor are already in the setting's certainty.

import type { Rule } from "../types.ts";
import { concernHits } from "./core.ts";

export const SR_007: Rule = {
  id: "SR-007",
  title: "Replay attaches console output",
  checkTitle: "Replay may attach console output",
  concern: "replay.console",
  severity: "note",
  experimental: false,
  judgesSetting: true,
  looksAt: "Whether session replay attaches the page's console output (log, warning and error messages) to the recording, from the options written in code and the defaults of the SDK version in use.",
  why: "Console messages often hold what the code was handling: user records, request payloads, tokens and error details. Attached to a replay, they travel to the vendor and are kept with the session.",
  remediation: "Turn console capture off in the replay settings (for example enable_recording_console_log: false), or make sure production code writes nothing personal to the console.",
  fix: {
    neutral: "Turn console capture off in the replay settings, or make sure production code writes nothing personal to the console.",
    tail: "or make sure production code writes nothing personal to the console",
  },
  sends: "Sends the browser console output with each replay to {vendor}",
  evaluate(input) {
    return concernHits(this, input);
  },
};
