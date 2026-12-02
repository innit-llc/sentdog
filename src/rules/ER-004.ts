// ER-004: Whole objects are sent as event data (concern event.payload). Experimental: shown only with
// --experimental and never counted for the exit code.
//
// A guess from names: a call that sends event data (knowledge-base data calls that carry
// "event-data") is passed, as a value anywhere in its arguments, a whole object whose name is a
// user, a request or response, a body, a session, an account, a customer or a profile (`user`,
// `req`, `ctx.session`), not one of its fields. Its fields are not visible from the call, so every
// field travels with the event. Certainty is always "heuristic". A request part that ER-002 matches
// (`req.body`, `request.headers`) is left to ER-002; a call's result and a literal object are never
// matched (the fields of a literal are read by the other rules).

import type { ResolvedValue, Rule, RuleHit } from "../types.ts";
import { alternatives, callSiteHit, dataCallSites } from "./core.ts";
import { matchRequestPath, normaliseName, valuePath } from "./names.ts";

/** Names of objects that hold many personal or request fields, normalised as the name lists are. */
export const WHOLE_OBJECT_NAMES: readonly string[] = ["user", "currentuser", "req", "request", "res", "response", "body", "session", "account", "customer", "profile", "ctx"];

function leaves(v: ResolvedValue, depth = 0): ResolvedValue[] {
  if (depth > 4) return [];
  return alternatives(v).flatMap((x) => {
    if (x.kind === "object") return [...x.properties.flatMap((p) => leaves(p.value, depth + 1)), ...x.opaque.flatMap((o) => leaves(o, depth + 1))];
    if (x.kind === "array") return x.elements.flatMap((e) => leaves(e, depth + 1));
    return [x];
  });
}

export const ER_004: Rule = {
  id: "ER-004",
  title: "Whole objects are sent as event data",
  checkTitle: "Whole objects may be sent as event data",
  concern: "event.payload",
  severity: "note",
  experimental: true,
  looksAt: "Guess from names: event and error calls that are passed a whole user, request, body, session, account, customer or profile object instead of chosen fields.",
  why: "A whole object sends every field it has, including fields added later (an email, a token, an address), without the call showing which.",
  remediation: "Pass only the fields the event needs (an id, a status, a route) instead of the whole object.",
  sends: "Sends every field of the whole object with the event to {vendor}",
  evaluate(input) {
    const out: RuleHit[] = [];
    for (const d of dataCallSites(input, "event-data")) {
      const names = new Set<string>();
      for (const v of d.values.flatMap((x) => leaves(x))) {
        const path = valuePath(v);
        if (path === null || path.length === 0 || matchRequestPath(path) !== null) continue;
        if (WHOLE_OBJECT_NAMES.includes(normaliseName(path[path.length - 1] as string))) names.add(path.join("."));
      }
      if (names.size === 0) continue;
      const list = [...names].sort();
      const facts = [`${d.site.method} is passed ${list.join(", ")} as a whole at ${d.site.location.file}:${d.site.location.startLine}`];
      const inferences = [{ text: `Only the name suggests that ${list.join(", ")} holds personal or request fields`, certainty: "heuristic" as const }];
      out.push(callSiteHit(this, d.site, "heuristic", { facts, inferences }, this.severity, input));
    }
    return out;
  },
};
