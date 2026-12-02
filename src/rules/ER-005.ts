// ER-005: Console output or logs are forwarded as events (concern event.payload).
//
// Reports an init whose event.payload setting is exposed by an option that turns console output or
// logs into events (knowledge-base `payloadKind` "console-output", requested from the rule core),
// at the code line of that option, with the setting's own certainty. A vendor whose knowledge base
// marks no such option reports nothing. An option whose action depends on the init's config per
// version (`exposedWhen`, e.g. a logs switch) is left out where its row says it does nothing, and is
// at most "unresolved" where the row cannot be told (version unread, value not shown).

import { weakest } from "../effective/certainty.ts";
import type { Certainty, Rule, RuleHit } from "../types.ts";
import { codeLine, optionsOfKind, rowFor, settingMessage, settingOf, testGroups, whenRows } from "./core.ts";

export const ER_005: Rule = {
  id: "ER-005",
  title: "Console output or logs are forwarded as events",
  checkTitle: "Console output or logs may be forwarded as events",
  concern: "event.payload",
  severity: "note",
  experimental: false,
  looksAt: "Settings and integrations that turn the browser's or the server's console output and logs into events sent to the vendor.",
  why: "Console output and logs often hold user input, request data, tokens and debugging dumps; forwarded as events, all of it is stored by the vendor.",
  remediation: "Remove the console or log forwarding integration, or limit it to the error level and make sure nothing personal is written to the console.",
  sends: "Sends console output or logs as events to {vendor}",
  evaluate(input) {
    const out: RuleHit[] = [];
    for (const init of input.inits) {
      if (init.site.inString) continue;
      const setting = settingOf(init, this.concern);
      if (setting === null || setting.state !== "exposed") continue;
      const inferences: { text: string; certainty: Certainty }[] = [];
      let certainty = setting.certainty;
      const own = optionsOfKind(input.kb, init.site.vendor, this.concern, "console-output").filter((o) => {
        if (!(setting.exposedBy ?? []).includes(o.id)) return false;
        const rows = whenRows(o, "exposedWhen");
        if (rows === null) return true;
        const { row, known } = rowFor(rows, init);
        const held = !known ? null : row === null ? false : testGroups(init.site.config, row.anyOf);
        if (held === false) return false;
        if (held === null) {
          inferences.push({ text: `${o.id} forwards console output only under init settings ${known ? "the code does not show" : "that depend on the version, which could not be read"}`, certainty: "unresolved" });
          certainty = weakest(certainty, "unresolved");
        }
        return true;
      });
      if (own.length === 0) continue;
      const lines = own.map((o) => codeLine(setting, o.id)).filter((l) => l !== null);
      const at = [...lines].sort((a, b) => a.startLine - b.startLine || a.startColumn - b.startColumn)[0] ?? init.site.location;
      out.push({ ruleId: this.id, initId: init.site.id, vendor: init.site.vendor, concern: this.concern, severity: this.severity, certainty, location: at, effective: setting, message: { facts: settingMessage(setting).facts, inferences: [...settingMessage(setting).inferences, ...inferences] } });
    }
    return out;
  },
};
