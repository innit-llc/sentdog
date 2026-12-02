// AC-001: Element text is sent as event data (concern autocapture.text).
//
// Reports an init whose code switches on the collection of element text with automatic event capture:
// the autocapture.text setting is exposed and an option that exposes it is written in code. A setting
// exposed only by defaults nobody wrote is not reported ("code turns text collection on"). The
// knowledge base decides the AND of the SDK: automatic capture is an option that only activates the
// text options (KbOption.activatesOnly, `activatedBy`), so a text option written while capture is
// written off is at most "unresolved", and a project setting that can turn capture off makes the
// finding depend on the dashboard (the option's dashboard rule). The form "replay masks text while
// click names send it" needs knowledge-base fields for the vendors that have it (none of
// the vendors read so far; the fields are requested).

import type { Rule } from "../types.ts";
import { concernHits, writtenOptions } from "./core.ts";

export const AC_001: Rule = {
  id: "AC-001",
  title: "Element text is sent as event data",
  checkTitle: "Element text may be sent as event data",
  concern: "autocapture.text",
  severity: "note",
  experimental: false,
  judgesSetting: true,
  looksAt: "Automatic event capture settings written in code that send the text of clicked or copied elements with each event.",
  why: "Element text is whatever the page shows on a button, a link or a selection: names, addresses, messages and account details then travel with every captured click or copy.",
  remediation: "Turn element text collection off in the capture settings (or mask all text for automatic capture) and add text only for the elements known to hold no personal data.",
  sends: "Sends the text of clicked or copied elements with each event to {vendor}",
  evaluate(input) {
    return concernHits(this, input, {
      adjust(hit, _init, setting) {
        const by = new Set(setting.exposedBy ?? []);
        return writtenOptions(setting).some((p) => by.has(p.optionId)) ? hit : null;
      },
    });
  },
};
