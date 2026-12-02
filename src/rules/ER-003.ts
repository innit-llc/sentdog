// ER-003: Secret-named keys in event data (concern event.payload).
//
// Reports a key in the data passed to an event call (a knowledge-base data call that carries event
// data: an object's keys at any depth, or the name argument of a (name, value) call) whose name is
// on the secret-name list: exact after normalising is "code", a looser hit "heuristic". Never
// matched: plural and count forms (`total_tokens`, `tokenCount`) and a key whose value is the
// variable of a `for await` loop (a chunk of a stream). The SDK does not filter these keys. A
// vendor that scrubs key names on its servers by default, in the event fields the call fills, is
// described by a knowledge-base option of the concern with `scrubs` (requested from the rule core):
// a key whose lower-cased name contains one of its snippets is then "dashboard" (the dashboard can
// turn scrubbing off), unless the user declared that setting; other keys and fields stay as they
// are. One hit per call and certainty, at the first written key (in the call's own file first; like
// ID-002), with the call line in its facts.
//
// An SDK that redacts key names before sending (a redacted-keys list option) is described by a
// knowledge-base option of the concern with `redacts`: the list in effect is the array written in code at
// the call's init, else the option's default list (in the versions the knowledge base verifies). A key in
// one of the redacted event fields whose name equals a listed name, ignoring case, is left out. A regular
// expression in the written array may redact other names (the scan does not apply it): the other keys in
// those fields are then "unresolved". A list written as an expression, a call tied to no init, or a version
// outside the verified range leaves nothing out; a key the default list names is then "unresolved".

import { weakest } from "../effective/certainty.ts";
import { readLocator } from "../effective/effective.ts";
import { parseDeclared } from "../effective/value.ts";
import type { Certainty, KbOption, KbRedacts, OptionLocator, ResolvedValue, Rule, RuleHit, RuleInput, SourceLocation } from "../types.ts";
import { satisfies } from "../version/semver.ts";
import { alternatives, callSiteHit, type DataCallSite, dataCallSites, firstKeyAt, holdsLoopChunk, initVersion, shapeCertainty } from "./core.ts";
import { matchName, SECRET_NAMES } from "./names.ts";

/** Requested knowledge-base field on a dashboard-side option: what the vendor's server scrubs by default. */
export interface KbScrubs {
  /** Lower-case snippets: a key whose lower-cased name contains one is scrubbed. */
  keySnippets: string[];
  /** The event fields scrubbed (as in KbDataCall.eventField). */
  eventFields: string[];
}

interface FoundKey {
  key: string;
  certainty: Certainty;
  note: string | null;
  /** Where the key is written. */
  at: SourceLocation;
}

/** Every key at any depth (to a small depth) of the object(s) a value may be, with its value and where it is written. */
function keysDeep(v: ResolvedValue, depth = 0): { key: string; value: ResolvedValue; at: SourceLocation }[] {
  if (depth > 4) return [];
  return alternatives(v).flatMap((x) => {
    if (x.kind === "object") return x.properties.flatMap((p) => [{ key: p.key, value: p.value, at: p.keyAt }, ...keysDeep(p.value, depth + 1)]);
    if (x.kind === "array") return x.elements.flatMap((e) => keysDeep(e, depth + 1));
    return [];
  });
}

/** The vendor's scrubbing option for an event field, and whether the user declared it. */
function scrubbingFor(input: RuleInput, d: DataCallSite): { option: KbOption; scrubs: KbScrubs; declared: boolean | null } | null {
  const field = d.call.eventField;
  if (field === undefined) return null;
  const v = input.kb.vendors.find((x) => x.vendor === d.site.vendor);
  for (const o of v?.options ?? []) {
    const scrubs = (o as KbOption & { scrubs?: KbScrubs }).scrubs;
    if (o.concern !== "event.payload" || scrubs === undefined || !scrubs.eventFields.includes(field)) continue;
    const decl = input.config.declared.dashboard[d.site.vendor]?.[o.id];
    const parsed = decl === undefined ? null : parseDeclared(decl.value);
    return { option: o, scrubs, declared: typeof parsed === "boolean" ? parsed : null };
  }
  return null;
}

/** The names an SDK redacts in the call's event field, as far as the code shows them. */
interface Redaction {
  option: KbOption;
  /** Lower-cased names known to be redacted (empty when the list cannot be read). */
  names: Set<string>;
  /** Lower-cased names the default list holds when the list in effect is not known (lowered, never left out). */
  maybe: Set<string>;
  /** Why the keys in the field are lowered (a regular expression in the written list), or null. */
  lowerAll: string | null;
  /** Why the maybe names are lowered, or null. */
  maybeWhy: string | null;
}

function redactionFor(input: RuleInput, d: DataCallSite): Redaction | null {
  const field = d.call.eventField;
  if (field === undefined) return null;
  const v = input.kb.vendors.find((x) => x.vendor === d.site.vendor);
  const option = (v?.options ?? []).find((o) => o.concern === "event.payload" && o.redacts !== undefined && o.redacts.eventFields.includes(field));
  const redacts = option?.redacts as KbRedacts | undefined;
  if (option === undefined || redacts === undefined) return null;
  const lower = (xs: readonly string[]) => new Set(xs.map((x) => x.toLowerCase()));
  const tied = d.site.initId === null ? undefined : input.inits.find((i) => i.site.id === d.site.initId);
  if (tied === undefined) return { option, names: new Set(), maybe: lower(redacts.defaultKeys), lowerAll: null, maybeWhy: `${option.id} may be written at an init this call is not tied to` };
  const reads = ((option.locate ?? []) as OptionLocator[]).map((l) => readLocator(tied.site, v ?? null, l)).filter((r) => r !== null);
  const leaves = reads.flatMap((r) => r.read.leaves).filter((x) => x.kind !== "undefined");
  const blocked = reads.some((r) => r.read.blockers.length > 0);
  if (leaves.length === 0 && !blocked) {
    const version = initVersion(tied);
    if (version !== null && satisfies(version, redacts.versions) === true) return { option, names: lower(redacts.defaultKeys), maybe: new Set(), lowerAll: null, maybeWhy: null };
    return { option, names: new Set(), maybe: lower(redacts.defaultKeys), lowerAll: null, maybeWhy: `the default of ${option.id} is not verified for this version` };
  }
  const arrays = leaves.flatMap(alternatives);
  if (blocked || arrays.length !== 1 || arrays[0]?.kind !== "array") {
    return { option, names: new Set(), maybe: new Set(), lowerAll: null, maybeWhy: null };
  }
  const names = new Set<string>();
  let regex = false;
  for (const e of arrays[0].elements) {
    if (e.kind === "literal" && typeof e.value === "string") names.add(e.value.toLowerCase());
    else if (e.kind === "regex") regex = true;
    else return { option, names: new Set(), maybe: new Set(), lowerAll: null, maybeWhy: null };
  }
  return { option, names, maybe: new Set(), lowerAll: regex ? `${option.id} written in code holds a regular expression, which may redact these keys` : null, maybeWhy: null };
}

export const ER_003: Rule = {
  id: "ER-003",
  title: "Secret-named keys in event data",
  checkTitle: "Secret-named keys may be in event data",
  concern: "event.payload",
  severity: "error",
  experimental: false,
  looksAt: "The keys of the data passed to error and event calls (extra data, contexts, breadcrumb data, event properties), and whether a key is named as a password, a secret, a token, an API key, an authorization header or a cookie.",
  why: "Event data is stored by the vendor as it is sent; a value under such a key is usually a credential, and once stored it can be read by everyone with access to the project.",
  remediation: "Remove the key from the data passed to the event call, or pass a redacted marker in its place; never send credentials as event data.",
  sends: "Sends the values under secret-named keys with event data to {vendor}",
  evaluate(input) {
    const out: RuleHit[] = [];
    for (const d of dataCallSites(input, "event-data")) {
      const keys: { key: string; value: ResolvedValue | null; at: SourceLocation }[] = [];
      if (d.nameArg !== null) {
        for (const n of alternatives(d.nameArg)) if (n.kind === "literal" && typeof n.value === "string") keys.push({ key: n.value, value: d.values[0] ?? null, at: n.origin.at });
      } else {
        for (const v of d.values) keys.push(...keysDeep(v));
      }
      const scrubbing = scrubbingFor(input, d);
      const redaction = redactionFor(input, d);
      const found: FoundKey[] = [];
      for (const { key, value, at } of keys) {
        const match = matchName(key, SECRET_NAMES);
        if (match === null || (value !== null && holdsLoopChunk(input, value))) continue;
        let certainty: Certainty = shapeCertainty(d.call, match === "exact" ? "code" : "heuristic");
        let note: string | null = null;
        const lower = key.toLowerCase();
        if (redaction !== null) {
          if (redaction.names.has(lower)) continue;
          const why = redaction.maybe.has(lower) ? redaction.maybeWhy : redaction.lowerAll;
          if (why !== null) {
            certainty = weakest(certainty, "unresolved");
            note = why;
          }
        }
        if (scrubbing !== null && scrubbing.scrubs.keySnippets.some((s) => lower.includes(s))) {
          if (scrubbing.declared === true) continue;
          if (scrubbing.declared === null) {
            certainty = weakest(certainty, "dashboard");
            note = `The vendor's server-side scrubbing (${scrubbing.option.id}, on by default) replaces values under keys like ${key} in ${d.call.eventField}; the dashboard can turn it off`;
          }
        }
        found.push({ key, certainty, note, at });
      }
      for (const certainty of [...new Set(found.map((f) => f.certainty))].sort()) {
        const group = found.filter((f) => f.certainty === certainty);
        const names = [...new Set(group.map((f) => f.key))].sort();
        const inferences: { text: string; certainty: Certainty }[] = [];
        for (const n of [...new Set(group.map((f) => f.note).filter((x): x is string => x !== null))]) inferences.push({ text: n, certainty: certainty === "unresolved" ? "unresolved" : "dashboard" });
        if (certainty === "heuristic") inferences.push({ text: `${names.join(", ")} only looks like a secret by its name`, certainty: "heuristic" });
        if (d.call.status === "unverified") inferences.push({ text: `The knowledge base has not verified that ${d.call.method} sends this argument as event data`, certainty: "unresolved" });
        const facts = [`${d.site.method} sends event data with the key${names.length > 1 ? "s" : ""} ${names.join(", ")} at ${d.site.location.file}:${d.site.location.startLine}`];
        const hit = callSiteHit(this, d.site, certainty, { facts, inferences }, this.severity, input);
        const at = firstKeyAt(group.map((f) => f.at), d.site.location.file);
        out.push(at === undefined ? hit : { ...hit, location: at });
      }
    }
    return out;
  },
};
