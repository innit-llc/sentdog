// AC-002: Input values or extra attributes are sent as event data (concerns autocapture.inputs and
// autocapture.attributes, Rule.alsoConcerns: each is judged the same way, one hit per concern).
//
// Two forms. (1) An init whose autocapture.inputs or autocapture.attributes setting is exposed by an
// option written in code (a selector list or function that makes automatic capture send field values,
// a switch that adds element attributes to captured events). A default nobody
// wrote is reported only when the knowledge base marks its option `reportDefault`
// (automatic matching of an ad tag that reads input values, an SDK default that puts input
// values into events): the setting's own certainty then says who decides it (`dashboard`,
// `vendor-default`, `sdk-default`); every other default stays in the header. (2) An element carrying a knowledge-base marker that adds input values
// or attributes to captured events (`exposes`, with the SDK versions where it acts): reported at the element by markerElementHits
// (core.ts), which ties it to an init and reads its versions, the options it waits for (KbMarker.activatedBy: a switch
// that only installs the listener gives no hit by itself) and the elements the SDK
// reads it on (KbMarker.onElements).

import type { Rule, RuleHit } from "../types.ts";
import { concernHits, markerElementHits, writtenOptions } from "./core.ts";

export const AC_002: Rule = {
  id: "AC-002",
  title: "Input values or extra attributes are sent as event data",
  checkTitle: "Input values or extra attributes may be sent as event data",
  concern: "autocapture.inputs",
  alsoConcerns: ["autocapture.attributes"],
  severity: "warning",
  experimental: false,
  judgesSetting: true,
  looksAt: "Automatic event capture settings written in code, markers on elements, and defaults the knowledge base has verified (an ad tag's automatic matching), that add the values typed into fields or extra element attributes to captured events.",
  why: "Field values are what users type: names, addresses, search terms, messages and sometimes passwords; sent with captured events, they are stored by the vendor as event data.",
  remediation: "Remove the setting or marker that adds field values to captured events, and send a value explicitly, if at all, only for fields known to hold no personal data.",
  // The knowledge base's own change for the exposing option (an ad tag's switch, a dashboard toggle), when it has one.
  fix: { neutral: "Turn off what adds field values to captured events (a capture setting, a marker, an ad tag's automatic matching), and send a value explicitly, if at all, only for fields known to hold no personal data." },
  sends: "Sends input values or extra element attributes with each event to {vendor}",
  evaluate(input) {
    const out: RuleHit[] = concernHits(this, input, {
      adjust(hit, init, setting) {
        const by = new Set(setting.exposedBy ?? []);
        if (writtenOptions(setting).some((p) => by.has(p.optionId))) return hit;
        const options = input.kb.vendors.find((v) => v.vendor === init.site.vendor)?.options ?? [];
        return options.some((o) => by.has(o.id) && o.reportDefault === true) ? hit : null;
      },
    });
    out.push(...markerElementHits(this, input, ({ el, name, attribute }) => ({ facts: [`<${el.tag}> at ${attribute.location.file}:${attribute.location.startLine} carries ${name}`], inferences: [] })));
    return out;
  },
};
