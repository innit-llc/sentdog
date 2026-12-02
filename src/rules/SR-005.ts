// SR-005: Replay attaches request or response bodies (concern replay.network.bodies).
//
//
// Reports every init whose replay.network.bodies setting is exposed (concernHits): a value written
// in code, a default of the resolved version, or a dashboard value code does not override. Gates,
// reach and the floor are already in the setting's certainty; buildFindings applies the gates again.
// One addition, read from the knowledge base's machine fields only:
// - URL breadth (the breadth of the URL allow list). An option with the broad-url-match
//   predicate that exposes the setting, or that activates an option exposing it, selects the
//   requests whose details are attached. An entry of it that matches every request URL ('', '/',
//   /.*/) or every request to the page's own origin (location.origin) is said as a fact; a narrower
//   list says nothing more.
// An option that only selects requests (a URL allow list, KbOption.activatesOnly) exposes no body by
// itself: the combination leaves it out of the alternatives and names it in `exposedBy` only beside an
// option it activates that exposes the setting, so its breadth is said there.
//
// The helpers it shares with SR-006 (provenHere, urlBreadthFacts, optionRows, writtenRead) are in
// core.ts. They read an option's values in code through its knowledge-base locators, never through
// a vendor's names.

import type { Rule } from "../types.ts";
import { concernHits, urlBreadthFacts } from "./core.ts";

export const SR_005: Rule = {
  id: "SR-005",
  title: "Replay attaches request or response bodies",
  checkTitle: "Replay may attach request or response bodies",
  concern: "replay.network.bodies",
  severity: "warning",
  experimental: false,
  judgesSetting: true,
  looksAt: "Whether session replay attaches the bodies of fetch and XHR requests and responses to the recording, from the body capture options and URL allow lists written in code and the defaults of the SDK version in use; an allow list that matches every request is said.",
  why: "Request and response bodies carry what the page sends and receives: form submissions, profile data, messages and tokens. Attached to a replay, they travel to the vendor and are kept with the session.",
  remediation: "Turn body capture off in the replay settings (for example networkCaptureBodies: false, or recordBody: false), or narrow the URL allow list to endpoints whose bodies hold no personal data.",
  fix: { neutral: "Turn request and response body capture off in the replay settings, or limit it to endpoints whose bodies hold no personal data.", tail: "or keep body capture only for endpoints whose bodies hold no personal data" },
  sends: "Sends the bodies of the page's requests and responses (form data, profile data, tokens) to {vendor}",
  evaluate(input) {
    return concernHits(this, input, {
      adjust(hit, init, setting) {
        const breadth = urlBreadthFacts(input.kb, init, setting.exposedBy ?? []);
        const facts = [...hit.message.facts, ...breadth.filter((f) => !hit.message.facts.includes(f))];
        return { ...hit, message: { facts, inferences: hit.message.inferences } };
      },
    });
  },
};
