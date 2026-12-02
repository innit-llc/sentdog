// SR-008: Replay records canvas content (concern replay.canvas).
//
//
// Reports every init whose replay.canvas setting is exposed (concernHits): canvas recording turned
// on by a value written in code (an option, or a canvas recording integration the init takes), by
// a default of the resolved version, or by a dashboard value code does not override. No
// knowledge-base marker protects this concern today; if one is added, this rule should take
// SR-001's page-marker handling. Gates, reach and the floor are already in the setting's certainty.

import type { Rule } from "../types.ts";
import { concernHits } from "./core.ts";

export const SR_008: Rule = {
  id: "SR-008",
  title: "Replay records canvas content",
  checkTitle: "Replay may record canvas content",
  concern: "replay.canvas",
  severity: "warning",
  experimental: false,
  judgesSetting: true,
  looksAt: "Whether session replay records what is drawn on <canvas> elements, from the canvas options and integrations written in code and the defaults of the SDK version in use.",
  why: "Canvas content is captured as images, so the masking of page text does not reach it: anything drawn on a canvas (charts of user data, documents, signatures, maps) is kept as drawn.",
  remediation: "Remove canvas recording from the replay settings (for example the canvas recording integration, or captureCanvas.recordCanvas: true), or block the canvas elements that can show personal data.",
  fix: {
    neutral: "Turn canvas recording off in the replay settings, or block the canvas elements that can show personal data.",
    tail: "or block the canvas elements that can show personal data",
  },
  sends: "Sends canvas content as drawn, without text masking, to {vendor}",
  evaluate(input) {
    return concernHits(this, input);
  },
};
