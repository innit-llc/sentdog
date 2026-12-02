// ID-001: An email-named value is used as the user identifier (concern identity.userId).
//
//
// Reports a call that identifies the user (a knowledge-base data call that carries the user id)
// when the id is an expression whose last name is on the email-name list: exact after normalising is
// "code"; a name that ends as an email address is named (`newEmail`, names.ts endsAsEmailName) is
// "unresolved"; any other looser hit "heuristic". Never matched: a function call's result (`sha256(user.email)`),
// a template, a literal, plural and count forms, and the variable of a `for await` loop.
//
// The calls and their argument positions are vendor facts: they come from the knowledge base field
// `dataCalls` (a field requested from the rule core; read here through the local type below until
// src/types.ts carries it). A vendor without the field reports
// nothing. A call shape the knowledge base has not verified caps the hit at "unresolved". This file
// also holds the data-call helpers ID-002, ER-002 and ER-003 share (one copy; to move to core.ts).

import type { Certainty, ResolvedValue, Rule, RuleHit, RuleInput } from "../types.ts";
import { alternatives, callSiteHit, dataCallSites, firstKeyAt, isLoopChunk, shapeCertainty } from "./core.ts";
import { matchEmailName, matchName, type NameMatch, valuePath } from "./names.ts";

/** A name's match against a list, with a for-await variable never matched. */
export function matchValueName(input: Pick<RuleInput, "facts">, value: ResolvedValue, list: readonly string[]): { name: string; match: NameMatch } | null {
  const m = matchValueWith(input, value, (name) => matchName(name, list));
  return m === null ? null : { name: m.name, match: m.match as NameMatch };
}

/** As matchValueName, with the email names' own match (names.ts matchEmailName). */
function matchValueEmail(input: Pick<RuleInput, "facts">, value: ResolvedValue): { name: string; match: NameMatch | "ends-as-email" } | null {
  return matchValueWith(input, value, matchEmailName);
}

function matchValueWith<M extends string>(input: Pick<RuleInput, "facts">, value: ResolvedValue, matcher: (name: string) => M | null): { name: string; match: M } | null {
  const path = valuePath(value);
  if (path === null || path.length === 0) return null;
  const name = path[path.length - 1] as string;
  const match = matcher(name);
  if (match === null) return null;
  if (isLoopChunk(input, path[0] as string, value)) return null;
  return { name: path.join("."), match };
}

export const ID_001: Rule = {
  id: "ID-001",
  title: "An email-named value is used as the user identifier",
  checkTitle: "An email-named value may be used as the user identifier",
  concern: "identity.userId",
  severity: "warning",
  experimental: false,
  looksAt: "Calls that identify the user to the SDK, and whether the identifier passed is an expression named as an email address (user.email, emailAddress).",
  why: "The identifier is stored with every event and profile and is hard to change later; an email address used as the identifier spreads a direct identifier through all the data the vendor keeps.",
  remediation: "Pass a stable internal user id (a database id or a random id) to the identify call, and send the email address, if at all, as a profile field only where it is needed.",
  sends: "Sends an email-named value as the user identifier with every event to {vendor}",
  evaluate(input) {
    const out: RuleHit[] = [];
    for (const d of dataCallSites(input, "user-id")) {
      const found = d.values
        .flatMap(alternatives)
        .map((v) => {
          const m = matchValueEmail(input, v);
          return m === null ? null : { ...m, at: v.origin.at };
        })
        .filter((m) => m !== null);
      if (found.length === 0) continue;
      // The strongest kind of match decides: an exact name (code), a name that ends as an email
      // address is named (unresolved: shown to check), else a looser one (heuristic).
      const exact = found.filter((m) => m.match === "exact");
      const ending = found.filter((m) => m.match === "ends-as-email");
      const level = exact.length > 0 ? "exact" : ending.length > 0 ? "ends-as-email" : "heuristic";
      const certainty: Certainty = shapeCertainty(d.call, level === "exact" ? "code" : level === "ends-as-email" ? "unresolved" : "heuristic");
      const chosen = exact.length > 0 ? exact : ending.length > 0 ? ending : found;
      const names = [...new Set(chosen.map((m) => m.name))].sort();
      const facts = [`${d.site.method} is called with ${names.join(", ")} as the user identifier at ${d.site.location.file}:${d.site.location.startLine}`];
      const inferences = level === "exact" ? [] : [{ text: `${names.join(", ")} only looks like an email address by its name`, certainty: (level === "ends-as-email" ? "unresolved" : "heuristic") as Certainty }];
      if (d.call.status === "unverified") inferences.push({ text: `The knowledge base has not verified that ${d.call.method} takes the user identifier here`, certainty: "unresolved" });
      // An identifier the SDK hashes before sending (KbDataCall.sentAs) reaches the vendor only as its
      // hash: a note, not a warning (an unsalted hash of an email address is still linkable).
      const hashed = d.call.sentAs === "sha256";
      if (hashed) facts.push(`The SDK sends the unsalted SHA-256 hash of the identifier, computed in the browser, not the value itself`);
      // The finding sits at the written value (findings sit at the written value's line; corpus
      // convention C1), the call's own file first, as ID-002 and ER-003 place theirs.
      const at = firstKeyAt(chosen.map((m) => m.at), d.site.location.file) ?? d.site.location;
      // The call that sends it, when the identifier is written elsewhere: a second location (SARIF relatedLocations).
      const call = d.site.location;
      const apart = at.file !== call.file || at.startLine !== call.startLine;
      const related = apart ? { relatedLocations: [{ location: call, message: `Sent by the ${d.site.method} call` }] } : {};
      out.push({ ...callSiteHit(this, d.site, certainty, { facts, inferences }, hashed ? "note" : this.severity, input), location: at, ...related });
    }
    return out;
  },
};
