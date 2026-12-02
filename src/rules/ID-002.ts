// ID-002: Direct identifiers are attached to the user profile (concern identity.traits).
//
//
// Reports a call that sets profile fields on the user (a knowledge-base data call that carries user
// traits) when a field is named as an email address, a person's name, a phone number or an IP
// address. Names are matched as the name lists are (normalised exact = "code", a key that ends as an
// email address is named, such as `contactEmail`, = "unresolved", other looser = "heuristic"); a
// looser hit must contain the listed word as a whole word of the name (`userName` yes, `zip` no), so
// a short entry such as `ip` does not match inside unrelated words. One hit per call and certainty,
// at the first matching key where it is written (a key in the call's own file first), with the call
// line as evidence; two calls that pass the same written key give one finding (buildFindings keeps
// one per location). The calls come from the knowledge base (`dataCalls`, see ID-001.ts). A key that
// `x.<key> = ...` may add to the object before the call (ResolvedValue possibleKeys) is reported at
// the assignment, at most "unresolved", one finding per call and kind of match at the first
// assignment; a call on an instance whose SDK import could not be traced (a typed parameter, A12) is
// at most "unresolved" and says so. A key that is one of the vendor's reserved profile fields for a
// direct identifier (KbVendor reservedFields, such as `$email`), written exactly so, is an exact
// match; any other key with a leading "$" keeps the name rules of names.ts (at most "heuristic").
// A call written as (name, value) (KbDataCall.nameArgIndex: a
// profile builder's `set`) names its field in its name argument; the calls made on one object
// (CallSite.receiver) are read as one call, at the first matching name. Such an object is sent by
// another call (the user's profile, or a group's): an object only seen sent as a group's is no
// finding (KbDataCall.sentBy; group traits describe the group); otherwise the sending call's own
// conditions are not read, so the finding is at most "unresolved".
// How a call names its fields is one reading (KbDataCall.fields): a (name, value) call that sets the
// field on what the SDK itself sends (`sets: true`: a context field, a trait) is read as a keyed field
// is, at the certainty of its name; a call whose method names its one field (`sets: "email"`) is read
// as an object with that key (the rule core); a vendor's own short field names (`names`: Meta's `em`,
// `ph`, `fn`) are matched only in that vendor's calls, exactly after normalising, when the knowledge
// base verified them.
// A matched field whose value is fixed in code (a literal, a template with no expression, in every
// alternative) is the same text for every user: alone in its call it is a finding at most "unresolved",
// with that reason (a test page's `name: 'demo'`); beside a field that is not fixed, the call's finding
// names it as a fact.

import { weakest } from "../effective/certainty.ts";
import type { Certainty, KbFieldNames, KbReservedField, ResolvedValue, Rule, RuleHit, RuleInput, SourceLocation, TraitKind, VendorId } from "../types.ts";
import { alternatives, callSiteHit, type DataCallSite, dataCallSites, firstKeyAt, holdsLoopChunk, shapeCertainty } from "./core.ts";
import { EMAIL_NAMES, endsAsEmailName, matchName, nameWords, normaliseName } from "./names.ts";

/** Profile field names that are direct identifiers (normalised: lower case, no "_" or "-"). */
const TRAIT_NAMES: readonly string[] = [...EMAIL_NAMES, "name", "fullname", "firstname", "lastname", "displayname", "username", "phone", "phonenumber", "ip", "ipaddress"];
/** The words a looser hit must contain as a whole word of the name. */
const TRAIT_WORDS: ReadonlySet<string> = new Set(["email", "name", "phone", "ip"]);

/** The kind of direct identifier a vendor's own short field name is (KbCallFields.names, verified only), or null. */
function vendorFieldKind(key: string, fields: KbFieldNames | undefined): TraitKind | null {
  if (fields === undefined || fields.status === "unverified" || key.startsWith("$")) return null;
  const norm = normaliseName(key);
  for (const [name, kind] of Object.entries(fields.names)) if (normaliseName(name) === norm) return kind;
  return null;
}

/** The certainty each kind of key match starts from. */
const LEVEL: Readonly<Record<"exact" | "ends-as-email" | "heuristic", Certainty>> = { exact: "code", "ends-as-email": "unresolved", heuristic: "heuristic" };

const KIND_WORDS: Readonly<Record<TraitKind, string>> = { email: "an email address", phone: "a phone number", name: "a person's name", ip: "an IP address" };

/** How a key matches: exact (code), a name that ends as an email address is named (unresolved), or looser (heuristic). */
type TraitMatch = "exact" | "ends-as-email" | "heuristic";

function traitMatch(key: string, reserved: ReadonlyMap<string, KbReservedField>, fields?: KbFieldNames): TraitMatch | null {
  if (reserved.has(key)) return "exact";
  // A vendor's own short field name (`em`, `ph`) is a direct identifier only in that vendor's calls.
  if (vendorFieldKind(key, fields) !== null) return "exact";
  const m = matchName(key, TRAIT_NAMES);
  if (m === "exact") return m;
  if (endsAsEmailName(key)) return "ends-as-email";
  if (m === "heuristic" && (nameWords(key).some((w) => TRAIT_WORDS.has(w)) || TRAIT_NAMES.includes(normaliseName(key)))) return m;
  return null;
}

/** The vendor's reserved profile fields for a direct identifier that the knowledge base verifies, by name. */
function reservedFields(input: RuleInput, vendor: VendorId): Map<string, KbReservedField> {
  const list = input.kb.vendors.find((v) => v.vendor === vendor)?.reservedFields ?? [];
  return new Map(list.filter((r) => r.status !== "unverified").map((r) => [r.name, r]));
}

const HOLDS_TEXT: Readonly<Record<KbReservedField["holds"], string>> = { email: "email address", name: "name", phone: "phone number" };

/** A test a key is written under: a spread of alternatives that adds it in one arm. */
interface KeyTest {
  text: string;
  at: SourceLocation;
}

/**
 * The keys of the object(s) a value may be, with the value each key holds and where it is written.
 * A key that one arm of a spread adds (`...(user.email ? { email } : {})`, `...(c && { name })`)
 * is a written key too, with the test it is written under.
 */
function keysOf(v: ResolvedValue, tests: readonly KeyTest[] = []): { key: string; value: ResolvedValue; at: SourceLocation; tests: readonly KeyTest[] }[] {
  return alternatives(v).flatMap((x) => {
    if (x.kind !== "object") return [];
    const own = x.properties.map((p) => ({ key: p.key, value: p.value, at: p.keyAt, tests }));
    const spread = x.opaque.flatMap((o) => (o.kind === "one-of" ? keysOf(o, [...tests, { text: o.testText, at: o.origin.at }]) : []));
    return [...own, ...spread];
  });
}

/** Keys a member assignment may add to the object(s) a value may be (A10), with where each is written. */
function possibleKeysOf(v: ResolvedValue): { key: string; at: SourceLocation }[] {
  return alternatives(v).flatMap((x) => (x.kind === "object" ? (x.possibleKeys ?? []).map((p) => ({ key: p.key, at: p.keyAt })) : []));
}

/**
 * The calls read together: each call on its own, but the (name, value) calls made on one object
 * (KbDataCall.nameArgIndex; CallSite.receiver) as one, in the order they are written.
 */
function callUnits(sites: readonly DataCallSite[]): DataCallSite[][] {
  const units: DataCallSite[][] = [];
  const byReceiver = new Map<string, DataCallSite[]>();
  for (const d of sites) {
    if (d.nameArg === null || d.site.receiver === undefined) {
      units.push([d]);
      continue;
    }
    const k = `${d.site.vendor}\0${d.site.receiver}`;
    const unit = byReceiver.get(k);
    if (unit !== undefined) unit.push(d);
    else {
      const fresh = [d];
      byReceiver.set(k, fresh);
      units.push(fresh);
    }
  }
  return units;
}

/** The field names a (name, value) call writes: each string its name argument may be, with the value. */
function namedKeys(d: DataCallSite): { key: string; value: ResolvedValue | null; at: SourceLocation; tests: readonly KeyTest[] }[] {
  if (d.nameArg === null) return [];
  return alternatives(d.nameArg).flatMap((n) => (n.kind === "literal" && typeof n.value === "string" ? [{ key: n.value, value: d.values[0] ?? null, at: n.origin.at, tests: [] }] : []));
}

/**
 * A value that is the same for every user: a literal (string, number, boolean, null), `undefined`, or a
 * template with no expression, in every alternative it may take.
 */
function isFixedValue(v: ResolvedValue): boolean {
  return alternatives(v).every((x) => x.kind === "literal" || x.kind === "undefined" || (x.kind === "template" && x.expressions.length === 0));
}

export const ID_002: Rule = {
  id: "ID-002",
  title: "Direct identifiers are attached to the user profile",
  checkTitle: "Direct identifiers may be attached to the user profile",
  concern: "identity.traits",
  severity: "note",
  experimental: false,
  looksAt: "Calls that set fields on the user profile, and whether a field is named as an email address, a name, a phone number or an IP address.",
  why: "Profile fields are kept by the vendor with every session and event of the user; an email address, name, phone number or IP address there makes all of it directly identifying.",
  remediation: "Leave direct identifiers out of the profile fields sent to the SDK, or send only what the analysis needs (a plan, a role, a coarse region) and keep contact details in your own systems.",
  sends: "Sends direct identifiers (such as an email address or a name) in the user profile to {vendor}",
  evaluate(input) {
    const out: RuleHit[] = [];
    for (const unit of callUnits(dataCallSites(input, "user-traits"))) {
      const d = unit[0] as DataCallSite;
      const byName = d.nameArg !== null;
      const reserved = reservedFields(input, d.site.vendor);
      // A (name, value) call that sets the field on what the SDK sends itself (KbCallFields.sets true).
      const collected = byName && d.call.fields?.sets !== true;
      const found: { key: string; match: TraitMatch; fixed: boolean; at: SourceLocation; tests: readonly KeyTest[]; call: SourceLocation }[] = [];
      for (const u of unit) {
        for (const { key, value, at, tests } of byName ? namedKeys(u) : u.values.flatMap((v) => keysOf(v))) {
          const match = traitMatch(key, reserved, u.call.fields?.names);
          if (match === null || (value !== null && holdsLoopChunk(input, value))) continue;
          found.push({ key, match, fixed: value !== null && isFixedValue(value), at, tests, call: u.site.location });
        }
      }
      // A field whose value is a fixed literal is the same text for every user, so its name alone does not
      // show a user's identifier: beside another matched field of the call it is named in that finding;
      // alone, it is a finding of its own at most "unresolved".
      const userFields = found.some((f) => !f.fixed);
      const fixedKeys = [...new Set(found.filter((f) => f.fixed).map((f) => f.key))].sort();
      for (const [kind, fixed] of [["exact", false], ["ends-as-email", false], ["heuristic", false], ["exact", true], ["ends-as-email", true], ["heuristic", true]] as const) {
        if (fixed && userFields) continue;
        const of = found.filter((f) => f.match === kind && f.fixed === fixed);
        const keys = [...new Set(of.map((f) => f.key))].sort();
        if (keys.length === 0) continue;
        let certainty: Certainty = shapeCertainty(d.call, LEVEL[kind]);
        const calls = [...new Set(of.map((f) => `${f.call.file}:${f.call.startLine}`))];
        const methods = [...new Set(unit.filter((u) => of.some((f) => f.call === u.site.location)).map((u) => u.site.method))];
        const verb = methods.length > 1 ? `${methods.join(" and ")} set` : `${methods[0] ?? d.site.method} sets`;
        const facts = [`${verb} the profile field${keys.length > 1 ? "s" : ""} ${keys.join(", ")} at ${calls.length > 0 ? calls.join(", ") : `${d.site.location.file}:${d.site.location.startLine}`}`];
        for (const k of keys) {
          const r = reserved.get(k);
          if (r !== undefined) facts.push(`${k} is the vendor's reserved profile field for the user's ${HOLDS_TEXT[r.holds]}`);
          const vk = vendorFieldKind(k, d.call.fields?.names);
          if (vk !== null && kind === "exact") facts.push(`${k} is the vendor's own field name for ${KIND_WORDS[vk]}`);
        }
        const shown = new Set<string>();
        for (const f of of.filter((x) => x.tests.length > 0)) {
          const text = `${f.key} is set only when ${f.tests.map((t) => `${t.text} (${t.at.file}:${t.at.startLine})`).join(" and ")}`;
          if (!shown.has(text)) facts.push(text);
          shown.add(text);
        }
        const inferences: { text: string; certainty: Certainty }[] = [];
        if (kind === "heuristic") inferences.push({ text: `${keys.join(", ")} only looks like a direct identifier by its name`, certainty: "heuristic" });
        if (kind === "ends-as-email") inferences.push({ text: `${keys.join(", ")} only looks like an email address by its name`, certainty: "unresolved" });
        if (fixed) {
          inferences.push({ text: `${keys.join(", ")} ${keys.length > 1 ? "are" : "is"} written as a fixed value in code, the same text for every user; whether the vendor replaces it with a user's data is not read`, certainty: "unresolved" });
          certainty = weakest(certainty, "unresolved");
        } else if (fixedKeys.length > 0) facts.push(`${fixedKeys.join(", ")} ${fixedKeys.length > 1 ? "are" : "is"} also set, written as a fixed value in code`);
        if (d.call.status === "unverified") inferences.push({ text: `The knowledge base has not verified that ${d.call.method} sets profile fields here`, certainty: "unresolved" });
        if (d.site.untracedImport !== undefined) inferences.push({ text: `SDK import not traced: the call is on an instance typed from ${d.site.untracedImport}`, certainty: "unresolved" });
        if (collected) {
          // The fields are collected on an object that another call sends: as the user's profile, or as a
          // group's. An object only seen sent as a group's is no site at all (dataCallSites).
          const senders = [...new Map(unit.flatMap((u) => u.sentAsUser).map((x) => [`${x.location.file}:${x.location.startLine}`, x])).values()];
          if (senders.length === 0) inferences.push({ text: `The fields are collected on an object; which call sends it, and whether as the user's profile or as a group's, is not read`, certainty: "unresolved" });
          else {
            facts.push(`The object is sent as the user's profile by ${senders.map((x) => `${x.method} at ${x.location.file}:${x.location.startLine}`).join(", ")}`);
            inferences.push({ text: `The fields are collected on an object that a later call sends; whether that call runs, and under which conditions, is not read`, certainty: "unresolved" });
          }
          certainty = weakest(certainty, "unresolved");
        }
        const hit = callSiteHit(this, d.site, certainty, { facts, inferences }, this.severity, input);
        const at = firstKeyAt(of.map((f) => f.at), d.site.location.file);
        out.push(at === undefined ? hit : { ...hit, location: at });
      }
      if (byName) continue;
      // Keys a member assignment may add before the call: reported where the key is written.
      const possible = new Map<string, { key: string; at: SourceLocation; match: TraitMatch }>();
      for (const v of d.values) {
        for (const { key, at } of possibleKeysOf(v)) {
          const match = traitMatch(key, reserved, d.call.fields?.names);
          if (match !== null) possible.set(`${at.file}\0${at.startLine}\0${at.startColumn}\0${key}`, { key, at, match });
        }
      }
      // One finding per call and kind of match, at the first assignment (keys assigned one by one are
      // one call's keys, not one finding each).
      const byAt = (a: { at: SourceLocation }, b: { at: SourceLocation }): number => (a.at.file < b.at.file ? -1 : a.at.file > b.at.file ? 1 : a.at.startLine - b.at.startLine || a.at.startColumn - b.at.startColumn);
      for (const kind of ["exact", "ends-as-email", "heuristic"] as const) {
        const group = [...possible.values()].filter((p) => p.match === kind).sort(byAt);
        const at = firstKeyAt(group.map((p) => p.at), d.site.location.file);
        if (at === undefined) continue;
        const keys = [...new Set(group.map((p) => p.key))].sort();
        const facts = group.map((p) => `${p.key} may be added to the profile fields ${d.site.method} sets, at ${p.at.file}:${p.at.startLine} (call at ${d.site.location.file}:${d.site.location.startLine})`);
        const inferences: { text: string; certainty: Certainty }[] = [
          { text: `${keys.join(", ")} ${keys.length > 1 ? "are" : "is"} assigned to the object before the call; whether that assignment runs first could not be proven`, certainty: "unresolved" },
        ];
        if (kind === "heuristic") inferences.push({ text: `${keys.join(", ")} only looks like a direct identifier by its name`, certainty: "heuristic" });
        if (kind === "ends-as-email") inferences.push({ text: `${keys.join(", ")} only looks like an email address by its name`, certainty: "unresolved" });
        if (d.site.untracedImport !== undefined) inferences.push({ text: `SDK import not traced: the call is on an instance typed from ${d.site.untracedImport}`, certainty: "unresolved" });
        const certainty = weakest(shapeCertainty(d.call, LEVEL[kind]), "unresolved");
        const hit = callSiteHit(this, d.site, certainty, { facts, inferences }, this.severity, input);
        out.push({ ...hit, certainty: weakest(hit.certainty, "unresolved"), location: at });
      }
    }
    return out;
  },
};
