// ER-002: Request data is attached to error reports (concern event.payload).
//
// Two forms. (1) A call that reports an error or attaches data to error reports (a knowledge-base
// data call marked `errorReport`: every capture call that sends an event, whether an error, a
// message or a raw event, as for ER-003) is passed a request expression: the request names of names.ts
// (`req.body`, `request.headers`, `ctx.request.cookies`) are "code", a looser hit "heuristic". (2)
// An option of the concern that attaches request data (knowledge-base `payloadKind` "request-data",
// requested from the rule core) exposes the setting. Its severity comes from the option's
// `headersWhen` rows for the SDK version: values copied as they are and headers or cookies attached
// is an error, the SDK replacing sensitive-looking values is a warning, nothing attached is a note;
// when the rows cannot be read the hit keeps the highest severity at "unresolved". The message
// names only the parts (request headers, response headers, cookies) whose group of the row holds
// (KbWhenRow.parts), and says which ones the code leaves open.

import { weakest } from "../effective/certainty.ts";
import { KB_ATTACHED_PARTS, type Certainty, type KbAttachedPart, type KbWhenRow, type ResolvedValue, type Rule, type RuleHit, type Severity } from "../types.ts";
import { alternatives, callSiteHit, codeLine, dataCallSites, groupResults, initVersion, optionsOfKind, rowFor, settingMessage, settingOf, shapeCertainty, whenRows } from "./core.ts";
import { matchRequestPath, valuePath } from "./names.ts";

/** Every leaf of a value: object property values, array elements and the arms of an operator, to a small depth. */
function leaves(v: ResolvedValue, depth = 0): ResolvedValue[] {
  if (depth > 4) return [];
  return alternatives(v).flatMap((x) => {
    if (x.kind === "object") return [...x.properties.flatMap((p) => leaves(p.value, depth + 1)), ...x.opaque.flatMap((o) => leaves(o, depth + 1))];
    if (x.kind === "array") return x.elements.flatMap((e) => leaves(e, depth + 1));
    return [x];
  });
}

const SEVERITY_ORDER: readonly Severity[] = ["error", "warning", "note"];

const PART_WORDS: Record<KbAttachedPart, string> = { "request-headers": "request headers", "response-headers": "response headers", cookies: "cookies" };

/** "request headers, response headers and cookies" (or "... or cookies"), in a fixed order. */
function partsText(parts: ReadonlySet<KbAttachedPart>, joiner: "and" | "or"): string {
  const words = KB_ATTACHED_PARTS.filter((p) => parts.has(p)).map((p) => PART_WORDS[p]);
  return words.length <= 1 ? words.join("") : `${words.slice(0, -1).join(", ")} ${joiner} ${words[words.length - 1]}`;
}

/** The parts the groups that hold attach, and those of the groups the code leaves open (not already held). */
function partsOf(row: KbWhenRow, results: readonly (boolean | null)[]): { held: Set<KbAttachedPart>; open: Set<KbAttachedPart> } {
  const held = new Set<KbAttachedPart>();
  const open = new Set<KbAttachedPart>();
  results.forEach((r, i) => {
    for (const p of row.parts?.[i] ?? KB_ATTACHED_PARTS) (r === true ? held : r === null ? open : null)?.add(p);
  });
  for (const p of held) open.delete(p);
  return { held, open };
}

export const ER_002: Rule = {
  id: "ER-002",
  title: "Request data is attached to error reports",
  checkTitle: "Request data may be attached to error reports",
  concern: "event.payload",
  severity: "error",
  experimental: false,
  looksAt: "Error-report calls that are passed a request's body, headers or cookies, and integrations that attach request headers and cookies to error events, read against the SDK version in use.",
  why: "Request bodies, headers and cookies carry passwords, session tokens and personal data; attached to an error report they are stored by the vendor and shown to everyone with access to the project.",
  remediation: "Pass only the fields an error needs (a request id, a route, a status) instead of the request's body, headers or cookies, and leave header and cookie capture off in the SDK settings.",
  sends: "Sends request data (bodies, headers, cookies) with error reports to {vendor}",
  evaluate(input) {
    const out: RuleHit[] = [];
    for (const d of dataCallSites(input, "event-data")) {
      if (d.call.errorReport !== true) continue;
      const found: { name: string; match: "exact" | "heuristic" }[] = [];
      for (const v of d.values.flatMap((x) => leaves(x))) {
        const path = valuePath(v);
        const match = path === null ? null : matchRequestPath(path);
        if (path !== null && match !== null) found.push({ name: path.join("."), match });
      }
      for (const kind of ["exact", "heuristic"] as const) {
        const names = [...new Set(found.filter((f) => f.match === kind).map((f) => f.name))].sort();
        if (names.length === 0) continue;
        const certainty = shapeCertainty(d.call, kind === "exact" ? "code" : "heuristic");
        const inferences: { text: string; certainty: Certainty }[] = [];
        if (kind === "heuristic") inferences.push({ text: `${names.join(", ")} only looks like request data by its name`, certainty: "heuristic" });
        if (d.call.status === "unverified") inferences.push({ text: `The knowledge base has not verified that ${d.call.method} attaches this argument to error reports`, certainty: "unresolved" });
        const facts = [`${d.site.method} is passed ${names.join(", ")} at ${d.site.location.file}:${d.site.location.startLine}`];
        out.push(callSiteHit(this, d.site, certainty, { facts, inferences }, this.severity, input));
      }
    }
    for (const init of input.inits) {
      if (init.site.inString) continue;
      const setting = settingOf(init, this.concern);
      if (setting === null || setting.state !== "exposed") continue;
      const own = optionsOfKind(input.kb, init.site.vendor, this.concern, "request-data").filter((o) => (setting.exposedBy ?? []).includes(o.id));
      if (own.length === 0) continue;
      let severity: Severity = "note";
      let certainty: Certainty = setting.certainty;
      const inferences: { text: string; certainty: Certainty }[] = [];
      let at = init.site.location;
      for (const o of own) {
        const line = codeLine(setting, o.id);
        if (line !== null && (at === init.site.location || line.startLine < at.startLine)) at = line;
        const rows = whenRows(o, "headersWhen");
        if (rows === null) {
          severity = this.severity;
          continue;
        }
        const { row, known } = rowFor(rows, init);
        const attached: Severity = row?.copy === "filtered" ? "warning" : "error";
        const parts = !known ? null : row === null ? { held: new Set<KbAttachedPart>(), open: new Set<KbAttachedPart>() } : partsOf(row, groupResults(init.site.config, row.anyOf));
        if (parts === null) {
          inferences.push({ text: `Whether ${o.id} attaches request headers, response headers or cookies could not be told from the version`, certainty: "unresolved" });
          if (SEVERITY_ORDER.indexOf(attached) < SEVERITY_ORDER.indexOf(severity)) severity = attached;
          certainty = weakest(certainty, "unresolved");
        } else if (parts.held.size > 0) {
          const open = parts.open.size > 0 ? `; whether it also attaches ${partsText(parts.open, "or")} could not be told from the code` : "";
          inferences.push({ text: `With version ${initVersion(init)}, ${o.id} attaches ${partsText(parts.held, "and")}${open}${row?.copy === "filtered" ? "; the SDK replaces values whose names look sensitive with a placeholder" : ", copied as they are"} (knowledge base, ${row?.versions})`, certainty: setting.certainty });
          if (SEVERITY_ORDER.indexOf(attached) < SEVERITY_ORDER.indexOf(severity)) severity = attached;
        } else if (parts.open.size > 0) {
          inferences.push({ text: `Whether ${o.id} attaches ${partsText(parts.open, "or")} could not be told from the code (knowledge base, ${row?.versions})`, certainty: "unresolved" });
          if (SEVERITY_ORDER.indexOf(attached) < SEVERITY_ORDER.indexOf(severity)) severity = attached;
          certainty = weakest(certainty, "unresolved");
        } else {
          inferences.push({ text: `With version ${initVersion(init)}, ${o.id} attaches no request headers, response headers or cookies; error events carry the URL, method and status`, certainty: setting.certainty });
        }
      }
      const base = settingMessage(setting);
      out.push({ ruleId: this.id, initId: init.site.id, vendor: init.site.vendor, concern: this.concern, severity, certainty, location: at, effective: setting, message: { facts: base.facts, inferences: [...base.inferences, ...inferences] } });
    }
    return out;
  },
};
