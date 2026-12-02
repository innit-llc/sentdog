// SR-009: Replay records cross-origin iframes (concern replay.iframes).
//
//
// Reports every init whose replay.iframes setting is exposed (concernHits): recording of iframes
// from other origins turned on by a value written in code, by a default of the resolved version, or
// by a dashboard value code does not override. Gates, reach and the floor are already in the
// setting's certainty.

import type { Rule } from "../types.ts";
import { concernHits } from "./core.ts";

export const SR_009: Rule = {
  id: "SR-009",
  title: "Replay records cross-origin iframes",
  checkTitle: "Replay may record cross-origin iframes",
  concern: "replay.iframes",
  severity: "warning",
  experimental: false,
  judgesSetting: true,
  looksAt: "Whether session replay records the content of iframes from other origins embedded in the page, from the options written in code and the defaults of the SDK version in use.",
  why: "Frames from other origins are normally left out of a page's recording; recording them adds what users see and type inside embedded content that the page itself does not control.",
  remediation: "Turn cross-origin iframe recording off in the replay settings (for example recordCrossOriginIframes: false), or record only frames whose content is known to hold no personal data.",
  fix: {
    neutral: "Turn cross-origin iframe recording off in the replay settings, or record only frames whose content is known to hold no personal data.",
    tail: "or record only frames whose content is known to hold no personal data",
  },
  sends: "Sends what users see and type in embedded frames from other origins to {vendor}",
  evaluate(input) {
    return concernHits(this, input);
  },
};
