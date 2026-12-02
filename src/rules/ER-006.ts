// ER-006: Request or response bodies or headers are attached to events or spans (concern
// network.bodies).
//
// Reports every init whose network.bodies setting is exposed (concernHits): outside session replay,
// an error event, a performance event, a trace span or a report the user sends carries the bodies or
// headers of the page's requests and responses. The state comes from a value written in code, a
// verified default of the SDK version in use, or a later call the knowledge base names. Replay's own
// network capture is SR-005 and SR-006; request data an error-monitoring integration attaches to an
// error event is ER-002.
//
// The network recording switch a body or header option sits under (on by default in every SDK the
// design names) is a knowledge-base option that only activates (KbOption.activatesOnly), named in the
// body option's activatedBy: switched off with a literal, a body option written in code is kept at
// most "unresolved" with the switch as its evidence; written as an expression, the switch is shown as
// what decides it. Gates, reach and the floor are already in the setting's certainty; buildFindings
// applies the gates again. The rule reads nothing but the effective setting.

import type { Rule } from "../types.ts";
import { concernHits } from "./core.ts";

export const ER_006: Rule = {
  id: "ER-006",
  title: "Request or response bodies or headers are attached to events or spans",
  checkTitle: "Request or response bodies or headers may be attached to events or spans",
  concern: "network.bodies",
  severity: "warning",
  experimental: false,
  judgesSetting: true,
  looksAt: "Whether an error-monitoring, performance or feedback SDK attaches the bodies or headers of the page's fetch and XHR requests and responses to the events, spans or reports it sends (outside session replay), from the options and calls written in code and the defaults of the SDK version in use; a network recording switch written off is said.",
  why: "Request and response bodies and headers carry what the page sends and receives: form submissions, profile data, messages, session cookies and tokens. Attached to events or spans, they travel to the vendor and are kept with the telemetry.",
  remediation: "Switch off the SDK option that attaches request and response bodies or headers to events, spans or reports, or restrict it to endpoints whose data holds no personal data or credentials.",
  fix: { neutral: "Turn request and response body and header capture off in the SDK's network settings, or limit it to endpoints whose bodies and headers hold no personal data or credentials.", tail: "or keep the capture only for endpoints whose bodies and headers hold no personal data or credentials" },
  sends: "Sends the bodies or headers of the page's requests and responses (form data, profile data, tokens) to {vendor} with its events",
  evaluate(input) {
    return concernHits(this, input);
  },
};
