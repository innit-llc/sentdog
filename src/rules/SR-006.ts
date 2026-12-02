// SR-006: Replay attaches request or response headers (concern replay.network.headers).
//
//
// Reports every init whose replay.network.headers setting is exposed (concernHits). The severity
// is decided from what the exposing options hold in code:
// - error: code names a credential header to attach (a header name that, without an `x-` prefix,
//   is exactly one of the secret names other than the cookie names: `Authorization`,
//   `X-Api-Key`, `Token`). A looser name (`X-Auth-Token`) is said as a guess from names and does not
//   raise the severity.
// - warning: header capture is on for every header (an option written `true`; an SDK may still
//   redact some headers itself, which the knowledge base says in prose only), or the setting is
//   exposed by a default or a declared value rather than by a value written in code.
// - note: anything else (named headers that carry no credential by their name).
// `Cookie` and `Set-Cookie`, the two headers named here from the Fetch Standard's forbidden
// header names, are headers page scripts can neither set nor read: the browser's cookies never
// reach a replay through a header list, so they never raise the severity and are said as facts. A
// setting exposed only by header lists that are proven, in the init's own file, to name nothing
// else (SR-005's provenHere) attaches no header the page can see and is not reported: the rule's
// own semantics, decided per file as SR-001 decides a marker. One that comes from another file,
// cannot be read, or may be set by a call not tied to the init is reported. Whether the app sends a
// credential header on its requests is not visible from code, and the finding says so. A URL allow
// list that matches every request is said as in SR-005 (shared helpers). A written header list
// whose activating option does not hold is already "unresolved" in the setting.

import { literalString, valueText } from "../effective/value.ts";
import type { Certainty, EffectiveSetting, ResolvedInit, ResolvedValue, Rule, RuleInput, Severity } from "../types.ts";
import { at, concernHits, optionRows, provenHere, urlBreadthFacts, writtenRead } from "./core.ts";
import { matchName, SECRET_NAMES } from "./names.ts";

/** The secret names without the cookie names (page scripts cannot read those headers). */
const CREDENTIAL_NAMES: readonly string[] = SECRET_NAMES.filter((n) => n !== "cookie" && n !== "setcookie");

/** The Fetch Standard's forbidden header names this rule reads: page scripts can neither set nor read them. */
const COOKIE_HEADERS: ReadonlySet<string> = new Set(["cookie", "set-cookie"]);

function isCookieHeader(v: ResolvedValue): boolean {
  const name = literalString(v);
  return name !== null && COOKIE_HEADERS.has(name.trim().toLowerCase());
}

/** A written header list (or single name) that names only cookie headers. */
function cookieOnly(leaf: ResolvedValue): boolean {
  if (leaf.kind === "array") return leaf.elements.every(isCookieHeader);
  return isCookieHeader(leaf);
}

interface HeaderReading {
  severity: Severity;
  /** Every exposing option is proven, in the init's own file, to name only cookie headers. */
  attachesNothing: boolean;
  facts: string[];
  inferences: { text: string; certainty: Certainty }[];
}

/** What the exposing options hold in code, and the severity that follows from it. */
function readHeaders(input: Pick<RuleInput, "kb" | "callSites">, init: ResolvedInit, setting: EffectiveSetting): HeaderReading {
  const by = setting.exposedBy ?? [];
  const written = new Set(setting.provenance.flatMap((p) => (p.kind === "code" && p.absent !== true ? [p.optionId] : [])));
  const rows = optionRows(input.kb, init, by);
  const facts: string[] = [];
  const inferences: HeaderReading["inferences"] = [];
  let credential = false;
  let everyHeader = by.length > 0 && by.every((id) => !written.has(id));
  let cookies = 0;
  for (const o of rows) {
    for (const leaf of writtenRead(input.kb, init, o).leaves) {
      if (leaf.kind === "literal" && leaf.value === true) {
        everyHeader = true;
        facts.push(`${o.id} at ${at(leaf.origin.at)} turns header capture on for every header, not for a list of names`);
        continue;
      }
      const entries: readonly ResolvedValue[] = leaf.kind === "array" ? leaf.elements : [leaf];
      for (const e of entries) {
        const name = literalString(e);
        if (name === null) continue;
        if (isCookieHeader(e)) {
          cookies++;
          facts.push(`${valueText(e)} at ${at(e.origin.at)} is a header page scripts can neither set nor read (a forbidden header name), so the browser's cookies are not attached through it`);
          continue;
        }
        const m = matchName(name.trim().replace(/^x-/i, ""), CREDENTIAL_NAMES);
        if (m === "exact") {
          credential = true;
          facts.push(`${valueText(e)} at ${at(e.origin.at)} names a credential header to attach`);
        } else if (m !== null) {
          inferences.push({ text: `${valueText(e)} at ${at(e.origin.at)} may carry a credential`, certainty: "heuristic" });
        }
      }
    }
  }
  const attachesNothing =
    !everyHeader && cookies > 0 && rows.length === by.length && rows.length > 0 && rows.every((o) => written.has(o.id) && provenHere(input, init, o, cookieOnly));
  if (credential || everyHeader) inferences.push({ text: "Whether the app sends credentials in request headers is not visible from code", certainty: "unresolved" });
  const severity: Severity = credential ? "error" : everyHeader ? "warning" : "note";
  return { severity, attachesNothing, facts: [...new Set(facts)], inferences };
}

export const SR_006: Rule = {
  id: "SR-006",
  title: "Replay attaches request or response headers",
  checkTitle: "Replay may attach request or response headers",
  concern: "replay.network.headers",
  severity: "error",
  experimental: false,
  judgesSetting: true,
  looksAt: "Whether session replay attaches the headers of fetch and XHR requests and responses to the recording, from the header options written in code and the defaults of the SDK version in use: error when code names a credential header such as Authorization, warning when header capture covers every header, note otherwise.",
  why: "Request headers carry credentials (Authorization, API keys, session tokens) and response headers can carry identifiers. Attached to a replay, they travel to the vendor and are kept with the session, where anyone with access to the replay can read them.",
  remediation: "Remove credential headers from the header list of the replay settings (for example networkRequestHeaders), or turn header capture off (for example recordHeaders: false); keep only headers known to carry no personal data or secrets.",
  fix: { neutral: "Remove credential headers from the headers the replay records, or turn header capture off; keep only headers known to carry no personal data or secrets.", tail: "keep only headers known to carry no personal data or secrets" },
  sends: "Sends the headers of the page's requests and responses (credentials, session tokens) to {vendor}",
  evaluate(input) {
    const readings = new Map<string, HeaderReading>();
    const reading = (init: ResolvedInit, setting: EffectiveSetting): HeaderReading => {
      let r = readings.get(init.site.id);
      if (r === undefined) readings.set(init.site.id, (r = readHeaders(input, init, setting)));
      return r;
    };
    return concernHits(this, input, {
      severity: (init, setting) => reading(init, setting).severity,
      adjust(hit, init, setting) {
        const r = reading(init, setting);
        if (r.attachesNothing) return null;
        const breadth = urlBreadthFacts(input.kb, init, setting.exposedBy ?? []);
        const facts = [...hit.message.facts];
        for (const f of [...r.facts, ...breadth]) if (!facts.includes(f)) facts.push(f);
        return { ...hit, message: { facts, inferences: [...hit.message.inferences, ...r.inferences] } };
      },
    });
  },
};
