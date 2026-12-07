// What every rule is built from (the rule contract, ARCHITECTURE.md "Rules").
//
// A rule is one file, `src/rules/<RULE-ID>.ts`, exporting one `Rule`. It reads RuleInput only:
// effective settings (`inits`), facts (elements, ASTs), call sites (`callSites`), the configuration
// and the knowledge base; it never names a vendor (test:rule-vendor-free). It never applies a gate
// (buildFindings caps a hit whose init is under one), never reads `startsAtLoad` as a gate, and
// never looks for later calls in other files. The helpers below are the shared ways to do the common
// things:
// - concernHits: one hit per init whose setting of the rule's concern is exposed, at the code line of
//   the value that exposes it (ruleLocation), else at the init, with the setting's own certainty; a
//   default the init sets in motion sits at the init, with the values that make it apply as related
//   locations (KbOption.relatedOnly).
// - callSiteHit: a hit at a call site, tied to the call's init; at most "unresolved" when the call is
//   tied to none.
// - pageMarkers: knowledge-base markers on `<html>` or `<body>` that protect a concern.
// - settingMessage: the division into code facts and labelled inferences for a setting.
// - pageMarkerAdjust: the marker step of a replay rule (SR-001, SR-002, SR-003, SR-030).
// Below them, in sections named after the rule each came from, the helpers two or more rules share
// (one implementation each): selectors and page elements (SR-004, SR-032), reading an option's
// values per locator (SR-005, SR-006), data calls and names (ID-001, ID-002, ER-002, ER-003,
// AC-001), version rows and config tests (ER-001, ER-002, ER-005, AC-002), payload kinds (ER-002,
// ER-005), written options (AC-001, AC-002), start and declared facts (CN-001, RG-001), and keys
// (SH-001, SH-002, SH-003). The machine fields some of them read through local types (dataCalls,
// exposedWhen, headersWhen, payloadKind) wait for the knowledge base.

import { weakest } from "../effective/certainty.ts";
import { type LocatorRead, locatorVersion, readLocator } from "../effective/effective.ts";
import { evalPredicate, integrationCalls, isRisky, literalString, mergeReads, type PathRead, readPath, readStatus, syntheticValue, valueText } from "../effective/value.ts";
import { locOf, walk } from "../facts/ast.ts";
import { keyPatterns } from "../facts/facts.ts";
import { packageName } from "../facts/init.ts";
import { looseSecretKeySource, lookupDefault, unanchoredKeySource, vendorOf } from "../kb/lookup.ts";
import { type ActivatorState, type CallSite, type Certainty, CERTAINTY_ORDER, type Concern, type EffectiveSetting, type ElementAttribute, type ElementFact, type Finding, type KbConfigTest, type KbDataCall, type KbExposes, type KbKey, type KbMarker, type KbOption, type KbPayloadKind, type KbStatus, type KbVendor, type KbWhenRow, type KeyStringFact, type KnowledgeBase, type ProvenanceEntry, type RelatedLocation, type ResolvedInit, type ResolvedValue, type Rule, type RuleHit, type RuleInput, type Severity, type SourceLocation, type VendorId, ruleConcerns } from "../types.ts";
import { satisfies } from "../version/semver.ts";
import { classifyFile } from "../walk/walk.ts";
import { isForAwaitVariable, valuePath } from "./names.ts";
import type { Node as BabelNode } from "@babel/types";

/** The part of a rule the helpers need. */
export type RuleHead = Pick<Rule, "id" | "concern" | "severity" | "alsoConcerns">;

/** The setting of one concern of an init (every concern but own.payload is present). */
export function settingOf(init: ResolvedInit, concern: Concern): EffectiveSetting | null {
  return init.effective.find((s) => s.concern === concern) ?? null;
}

/**
 * Where a finding about a setting is reported: the first code line (file, line, column order) of an
 * option that exposes it (EffectiveSetting.exposedBy; an activated option written inside the value of
 * the one that activates it, with a settled risky value, before that one: insideActivator), else of a
 * value the scan could not read that is written in place of such an option (`telemetry: build(p)`: ProvenanceEntry unresolved `holds`).
 * When options expose it and none is written, the integration call whose config is the only place
 * those options can be written (integrationAt), else the init itself (a default, a dashboard value,
 * an absent call, code the scan could not read beside the option's keys). Only a setting no option
 * exposes sits at any code value of the concern's options, else at the init.
 */
export function ruleLocation(init: ResolvedInit, setting: EffectiveSetting, kb?: KnowledgeBase): SourceLocation {
  const related = relatedOnlyIds(init, kb);
  const code = writtenValues(setting).filter((p) => !related.has(p.optionId));
  const by = new Set(setting.exposedBy ?? []);
  const own = new Set(setting.options);
  const pick = (list: readonly { location: SourceLocation }[]): SourceLocation | null => [...list].sort((a, b) => locCmp(a.location, b.location))[0]?.location ?? null;
  // An option that only activates (KbOption.activatesOnly) is named beside the option it activates.
  // When that option is written inside the activating one's value and its own written value is
  // settled and risky (an extra-attributes list in the capture object), the finding sits there, not at
  // the object around it; otherwise at the first exposing line (a switch beside the option it turns
  // on, an activated value the scan could not read).
  const exposing = pick(code.filter((p) => by.has(p.optionId) && insideActivator(init, kb, p.optionId, code, by))) ?? pick(code.filter((p) => by.has(p.optionId)));
  if (exposing !== null) return exposing;
  const held = pick(setting.provenance.flatMap((p) => (p.kind === "unresolved" && p.holds !== undefined && by.has(p.holds.optionId) ? [p.holds] : [])));
  if (held !== null) return held;
  // A default the init sets in motion (KbOption.relatedOnly): where it takes effect, the init.
  if ([...by].some((id) => related.has(id))) return init.site.location;
  // Options expose it and none is written: the finding rests on their default, which takes effect
  // where they would be written (the integration call), else at the init; never at another option's
  // written value, which says nothing about this default (a safe `inlineImages: false` beside an
  // unwritten `blockSelector`).
  if (by.size > 0) return integrationAt(init, setting, kb) ?? init.site.location;
  return pick(code.filter((p) => own.has(p.optionId))) ?? init.site.location;
}

/** The values of a setting written in code (not a call proven absent). */
function writtenValues(setting: EffectiveSetting): Extract<ProvenanceEntry, { kind: "code" }>[] {
  return setting.provenance.filter((p): p is Extract<ProvenanceEntry, { kind: "code" }> => p.kind === "code" && p.absent !== true);
}

/**
 * Whether an option that exposes a setting is written inside the value of an activating-only option
 * that activates it and is written too (its config path extends that option's at one init shape),
 * with its own written value settled and risky at this init: every alternative read, none unset,
 * each risky.
 */
function insideActivator(init: ResolvedInit, kb: KnowledgeBase | undefined, optionId: string, code: readonly { optionId: string }[], by: ReadonlySet<string>): boolean {
  const vendor = kb === undefined ? null : vendorOf(kb, init.site.vendor);
  const option = vendor?.options.find((o) => o.id === optionId);
  if (kb === undefined || vendor === null || option === undefined || option.activatesOnly === true) return false;
  const outer = (option.activatedBy ?? [])
    .filter((id) => by.has(id) && code.some((p) => p.optionId === id))
    .flatMap((id) => vendor.options.filter((o) => o.id === id && o.activatesOnly === true));
  const under = (o: KbOption): boolean =>
    (option.locate ?? []).some((l) => l.in === "init-config" && (o.locate ?? []).some((a) => a.in === "init-config" && a.shapeId === l.shapeId && a.property.length < l.property.length && a.property.every((k, i) => l.property[i] === k)));
  if (!outer.some(under)) return false;
  const read = readCode(kb, init, optionId);
  return read.leaves.length > 0 && read.blockers.length === 0 && !read.partlyUnset && read.leaves.every((v) => isRisky(option.risky ?? [], v) === true);
}

/** The init's vendor options whose written values are related locations only (KbOption.relatedOnly). */
function relatedOnlyIds(init: ResolvedInit, kb: KnowledgeBase | undefined): ReadonlySet<string> {
  const vendor = kb === undefined ? null : vendorOf(kb, init.site.vendor);
  return new Set((vendor?.options ?? []).filter((o) => o.relatedOnly === true).map((o) => o.id));
}

/**
 * The written values of the options named in a setting's exposure that are related locations only
 * (KbOption.relatedOnly): each makes the default the finding rests on apply. Absent when none.
 */
export function relatedValues(init: ResolvedInit, setting: EffectiveSetting, kb: KnowledgeBase | undefined): { relatedLocations?: RelatedLocation[] } {
  const related = relatedOnlyIds(init, kb);
  const by = new Set(setting.exposedBy ?? []);
  const seen = new Set<string>();
  const out: RelatedLocation[] = [];
  for (const p of [...writtenValues(setting)].sort((a, b) => locCmp(a.location, b.location))) {
    if (!related.has(p.optionId) || !by.has(p.optionId)) continue;
    const key = `${p.optionId}\0${where(p.location)}:${p.location.startColumn}`;
    if (seen.has(key)) continue;
    seen.add(key);
    // A written value the scan could not read (`isEnabled: flags.t`) may make it apply.
    const unread = setting.provenance.some((u) => u.kind === "unresolved" && u.location.file === p.location.file && u.location.startLine === p.location.startLine && u.location.startColumn === p.location.startColumn);
    out.push({ location: p.location, message: unread ? `May make the default apply (${p.optionId}, a value the scan could not read)` : `Makes the default apply (${p.optionId})` });
  }
  return out.length === 0 ? {} : { relatedLocations: out };
}

/**
 * A setting exposed by options that nothing writes, where every option that exposes it can be
 * written only in the config of an integration this init takes (a replay plugin added to an
 * analytics init): the first such integration call. The default is that integration's, so the
 * finding sits where the integration is set up, as a written value would (findings sit at the line
 * where the value is written or would be written). Null otherwise.
 */
function integrationAt(init: ResolvedInit, setting: EffectiveSetting, kb: KnowledgeBase | undefined): SourceLocation | null {
  const vendor = kb === undefined ? null : vendorOf(kb, init.site.vendor);
  const ids = setting.exposedBy ?? [];
  if (vendor === null || ids.length === 0) return null;
  const at: SourceLocation[] = [];
  for (const id of ids) {
    const option = vendor.options.find((o) => o.id === id);
    if (option === undefined) return null;
    const applicable = (option.locate ?? []).filter((l) => readLocator(init.site, vendor, l) !== null);
    if (applicable.length === 0 || !applicable.every((l) => l.in === "init-config" && l.shapeId !== init.site.shapeId)) return null;
    for (const l of applicable) {
      const shape = l.in === "init-config" ? vendor.initShapes.find((s) => s.id === l.shapeId) : undefined;
      if (shape !== undefined) for (const call of integrationCalls(init.site, shape)) at.push(call.origin.at);
    }
  }
  return [...at].sort(locCmp)[0] ?? null;
}

function where(l: SourceLocation): string {
  return `${l.file}:${l.startLine}`;
}

/** Why a fetched setting turns recording off: the switch says nothing more; a rate of 0 is named. */
export function recordingOffWhy(p: Extract<ProvenanceEntry, { kind: "remote" }>): string {
  if (p.field === "sessionRecording") return "";
  const n = typeof p.value === "string" ? Number.parseFloat(p.value) : p.value;
  return `: a sample rate of ${typeof n === "number" ? n : JSON.stringify(p.value)}`;
}

/** A fetched project setting, as a fact (the time it was fetched is part of it). */
export function remoteFact(p: Extract<ProvenanceEntry, { kind: "remote" }>): string {
  if (p.recordingOff === true) return `recording off in the project${recordingOffWhy(p)} (fetched ${p.fetchedAt})`;
  const limited = p.limits === undefined ? "" : `; the project records only some sessions: ${p.limits.join(", ")}`;
  if (p.field === "sessionRecording") return `recording on in the project (fetched ${p.fetchedAt})${limited}`;
  const shown = p.value === undefined ? "not set" : JSON.stringify(p.value);
  return `${p.field} is ${shown} in the project settings (fetched ${p.fetchedAt})${limited}`;
}

/**
 * What code says (lines), kept apart from what defaults, the dashboard and unresolved parts add,
 * each of the latter labelled with the certainty it supports (the words shown in brackets).
 */
export function settingMessage(setting: EffectiveSetting, extraFacts: readonly string[] = []): Finding["message"] {
  const facts: string[] = [...extraFacts];
  const inferences: { text: string; certainty: Certainty }[] = [];
  const seen = new Set<string>();
  const once = (k: string): boolean => (seen.has(k) ? false : (seen.add(k), true));
  for (const p of setting.provenance) {
    switch (p.kind) {
      case "code":
        if (p.absent === true) {
          if (once(`a${p.optionId}`)) inferences.push({ text: `No call of ${p.optionId} was found for this init (not proven absent)`, certainty: "unresolved" });
        } else if (once(`c${p.optionId}${where(p.location)}`)) facts.push(`${p.optionId} is written at ${where(p.location)}`);
        break;
      case "declared":
        if (once(`d${p.key}`)) facts.push(`${p.key} is declared at ${p.configFile}:${p.line}`);
        break;
      case "kb-default": {
        const c: Certainty = setting.certainty === "code" ? "sdk-default" : weakest("sdk-default", setting.certainty);
        if (once(`k${p.optionId}`)) inferences.push({ text: `${p.optionId} defaults to ${JSON.stringify(p.value)} for ${p.matched}`, certainty: c });
        break;
      }
      case "delivered-script":
        if (once(`s${p.optionId}`)) inferences.push({ text: `${p.optionId} comes from the vendor's delivered script (checked ${p.checked})`, certainty: "vendor-default" });
        break;
      case "dashboard":
        if (once(`b${p.optionId}`)) inferences.push({ text: `${p.optionId} can be set in the dashboard`, certainty: "dashboard" });
        break;
      case "remote":
        if (once(`r${p.optionId}${p.field}`)) facts.push(remoteFact(p));
        break;
      case "unresolved":
        if (once(`u${p.text}${p.reason}`)) inferences.push({ text: `${p.text} at ${where(p.location)}: ${p.reason}`, certainty: "unresolved" });
        break;
    }
  }
  return { facts, inferences };
}

export interface ConcernHitOptions {
  /** The severity of one hit (for rules whose severity depends on the value); the rule's severity otherwise. */
  severity?: (init: ResolvedInit, setting: EffectiveSetting) => Severity;
  /** Change or drop one hit (null drops it; dropping is for rule semantics only, never for a gate). */
  adjust?: (hit: RuleHit, init: ResolvedInit, setting: EffectiveSetting) => RuleHit | null;
}

/**
 * One hit per init whose setting of `rule.concern` is exposed, whatever its certainty: the
 * certainty is the setting's own (gates, reach and the floor are already in it, and buildFindings
 * applies the gates again). A snippet inside a string is listed, never reported.
 */
export function concernHits(rule: RuleHead, input: RuleInput, options: ConcernHitOptions = {}): RuleHit[] {
  const out: RuleHit[] = [];
  for (const init of input.inits) {
    if (init.site.inString) continue;
    for (const concern of ruleConcerns(rule)) {
    const setting = settingOf(init, concern);
    if (setting === null || setting.state !== "exposed") continue;
    const hit: RuleHit = {
      ruleId: rule.id,
      initId: init.site.id,
      vendor: init.site.vendor,
      concern,
      severity: options.severity?.(init, setting) ?? rule.severity,
      certainty: setting.certainty,
      location: ruleLocation(init, setting, input.kb),
      ...relatedValues(init, setting, input.kb),
      effective: setting,
      message: settingMessage(setting),
    };
    const adjusted = options.adjust === undefined ? hit : options.adjust(hit, init, setting);
    if (adjusted !== null) out.push(adjusted);
    }
  }
  return out;
}

/**
 * A hit at a call site (identify, capture, event payload), tied to the call's init. A call tied to
 * no init (CallSite.initId null) is never capped by a gate, so it is at most "unresolved" here;
 * buildFindings enforces the same, and caps a tied call by its init exactly as the init's own
 * findings are (initCap: the SDK or recording off or unknown gives at most "unresolved").
 */
export function callSiteHit(rule: RuleHead, site: CallSite, certainty: Certainty, message: Finding["message"], severity: Severity = rule.severity, input?: RuleInput): RuleHit {
  const tied = site.initId === null ? null : (input?.inits.find((i) => i.site.id === site.initId) ?? null);
  const inferences = [...message.inferences];
  // A data call that sends only while options of its init hold (KbDataCall.activatedBy).
  if (site.activation !== undefined) {
    for (const text of site.activation.reasons) inferences.push({ text, certainty: site.activation.certainty });
    certainty = weakest(certainty, site.activation.certainty);
  }
  if (site.initId === null && site.initNotOnLoad !== undefined) {
    inferences.push({ text: `The init at ${site.initNotOnLoad.file}:${site.initNotOnLoad.startLine} runs only when a callback or function around it is called (an event listener, an effect), not when its code loads, so the call is not tied to it: whether the SDK has started when the call runs is not shown`, certainty: "unresolved" });
  } else if (site.initId === null) inferences.push({ text: "The call could not be tied to one init found in this project", certainty: "unresolved" });
  return {
    ruleId: rule.id,
    initId: site.initId,
    vendor: site.vendor,
    concern: rule.concern,
    severity,
    certainty: site.initId === null ? weakest(certainty, "unresolved") : certainty,
    location: site.location,
    effective: tied === null ? null : settingOf(tied, rule.concern),
    message: { facts: message.facts, inferences },
    callSite: true,
    ...(site.initId === null ? callPackage(site) : {}),
  };
}

/** The package an untied call resolves to: its import's, else its receiver's written type's (A12). */
function callPackage(site: CallSite): { package?: string } {
  const source = site.callee.module ?? site.untracedImport ?? null;
  if (source === null || source.startsWith(".") || source.startsWith("/")) return {};
  return { package: packageName(source) };
}

/**
 * Where a call-site finding sits (for ER-003 and keys assigned one
 * by one): the first of the written keys' locations, one in the call's own file first, then by
 * file, line and column.
 */
export function firstKeyAt(ats: readonly SourceLocation[], callFile: string): SourceLocation | undefined {
  return [...ats].sort((a, b) => Number(a.file !== callFile) - Number(b.file !== callFile) || (a.file < b.file ? -1 : a.file > b.file ? 1 : 0) || a.startLine - b.startLine || a.startColumn - b.startColumn)[0];
}

/** A knowledge-base marker found on an element. */
export interface MarkerHit {
  vendor: VendorId;
  marker: string;
  verified: boolean;
  element: ElementFact;
  location: SourceLocation;
}

const PAGE_TAGS: ReadonlySet<string> = new Set(["html", "body"]);

/**
 * Markers of `vendor` that protect `concern` (KbMarker.protects) on an `<html>` or `<body>` element in
 * the files read: they cover the page. Sorted by location. A rule decides what one means for an init:
 * only a marker in the init's own file may make a setting protected (presence is decided per file);
 * one elsewhere may only lower certainty, and an unverified one never decides.
 */
export function pageMarkers(input: Pick<RuleInput, "facts" | "kb">, vendor: VendorId, concern: Concern): MarkerHit[] {
  const v = input.kb.vendors.find((x) => x.vendor === vendor);
  const rows = (v?.markers ?? []).filter((m) => (m.protects ?? []).includes(concern));
  if (rows.length === 0) return [];
  const out: MarkerHit[] = [];
  for (const f of input.facts) {
    for (const el of f.elements) {
      if (!PAGE_TAGS.has(el.tag.toLowerCase())) continue;
      const classes = classTokens(el) ?? new Set<string>();
      const attrs = new Set(el.attributes.map((a) => a.name));
      for (const row of rows) {
        for (const name of markerNames(row.name)) {
          const onEl = (row.kind.includes("class") && classes.has(name)) || (row.kind.includes("attribute") && attrs.has(name));
          if (onEl) out.push({ vendor, marker: name, verified: row.status !== "unverified", element: el, location: el.location });
        }
      }
    }
  }
  return out.sort((a, b) => locCmp(a.location, b.location) || (a.marker < b.marker ? -1 : a.marker > b.marker ? 1 : 0));
}

/** The vendors that have at least one init in the input, sorted. */
export function vendorsWithInits(input: Pick<RuleInput, "inits">): VendorId[] {
  return [...new Set(input.inits.map((i) => i.site.vendor))].sort();
}

/** A knowledge base's vendor ids, for rules that iterate over vendors without naming one. */
export function kbVendors(kb: KnowledgeBase): VendorId[] {
  return kb.vendors.map((v) => v.vendor);
}

// ---------------------------------------------------------------------------------------------
// Shared with other rules (from SR-002)

/**
 * The marker step of a replay rule: drops a hit when a verified marker that protects `concern` is on
 * `<html>` or `<body>` in the init's own file (presence is decided per file); caps it at "unresolved"
 * with an inference when such a marker is only elsewhere or is unverified.
 */
export function pageMarkerAdjust(input: RuleInput, concern: Concern, what: string): (hit: RuleHit, init: ResolvedInit) => RuleHit | null {
  const markers = new Map<string, ReturnType<typeof pageMarkers>>();
  return (hit, init) => {
    let list = markers.get(hit.vendor);
    if (list === undefined) markers.set(hit.vendor, (list = pageMarkers(input, hit.vendor, concern)));
    if (list.some((m) => m.verified && m.location.file === init.site.location.file)) return null;
    const m = list[0];
    if (m === undefined) return hit;
    const text = `A marker that keeps ${what} out of the replay (${m.marker}) is on <${m.element.tag}> at ${m.location.file}:${m.location.startLine} and may cover the page this init records${m.verified ? "" : " (its effect is not verified)"}`;
    return { ...hit, certainty: weakest(hit.certainty, "unresolved"), message: { facts: hit.message.facts, inferences: [...hit.message.inferences, { text, certainty: "unresolved" }] } };
  };
}

// ---------------------------------------------------------------------------------------------
// Shared with other rules (from SR-004)

const IDENT = "-?[_A-Za-z][\\w-]*";

/** The selectors one option holds for an init, from the source the effective setting names. */
export interface SelectorList {
  optionId: string;
  selectors: string[];
  /** "code": the setting names a value written in code; "default": the knowledge-base default it names. */
  source: "code" | "default";
  /** False when the value holds only under a condition, or part of it could not be read. */
  definite: boolean;
}

/**
 * An option's value in code, read through its knowledge-base locators (init and integration configs,
 * integration arguments, later calls; readLocator, the effective stage's own reading). A call's
 * presence and the init's key are not values here.
 */
export function readCode(kb: KnowledgeBase, init: ResolvedInit, optionId: string): PathRead {
  const vendor = vendorOf(kb, init.site.vendor);
  const option = vendor?.options.find((o) => o.id === optionId);
  const reads: PathRead[] = [];
  for (const loc of option?.locate ?? []) {
    const r = readLocator(init.site, vendor, loc, locatorVersion(init.key));
    if (r !== null && r.presence !== true && r.place !== "key") reads.push(r.read);
  }
  return mergeReads(reads);
}

/** Splits a selector list at top-level commas (not inside brackets or quotes). */
export function splitSelectors(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote !== null) {
      if (c === quote) quote = null;
    } else if (c === '"' || c === "'") quote = c;
    else if (c === "[" || c === "(") depth++;
    else if (c === "]" || c === ")") depth--;
    else if (c === "," && depth === 0) {
      out.push(text.slice(start, i));
      start = i + 1;
    }
  }
  out.push(text.slice(start));
  return out.map((s) => s.trim()).filter((s) => s !== "");
}

/** The selector strings of a value: a string or a list of strings; null when some part is not one. */
export function selectorsOf(value: unknown): string[] | null {
  if (typeof value === "string") return splitSelectors(value);
  if (value === null || value === undefined) return [];
  if (Array.isArray(value)) {
    const out: string[] = [];
    for (const v of value) {
      const s = selectorsOf(v);
      if (s === null || typeof v !== "string") return null;
      out.push(...s);
    }
    return out;
  }
  return null;
}

export function selectorsOfResolved(value: ResolvedValue): string[] | null {
  const s = literalString(value);
  if (s !== null) return splitSelectors(s);
  if (value.kind === "literal" && value.value === null) return [];
  if (value.kind === "undefined") return [];
  if (value.kind === "array") {
    const out: string[] = [];
    for (const e of value.elements) {
      const t = literalString(e);
      if (t === null) return null;
      out.push(...splitSelectors(t));
    }
    return out;
  }
  return null;
}

/**
 * The selector lists of a setting's options for an init: for an option the setting names in code,
 * the values written (every alternative), and beside them the knowledge-base default of the init's
 * version when that default is added to a written list (KbDefault.appended: the SDK uses both);
 * else the knowledge-base default the setting names. Only string and string-list values are
 * selectors; an option holding anything else gives no list.
 */
export function selectorLists(kb: KnowledgeBase, init: ResolvedInit, setting: EffectiveSetting): SelectorList[] {
  const out: SelectorList[] = [];
  for (const optionId of setting.options) {
    const code = setting.provenance.some((p) => p.kind === "code" && p.optionId === optionId && p.absent !== true);
    if (code) {
      out.push(...codeSelectorLists(kb, init, optionId, readCode(kb, init, optionId)));
      continue;
    }
    const def = setting.provenance.find((p) => p.kind === "kb-default" && p.optionId === optionId);
    if (def === undefined || def.kind !== "kb-default") continue;
    const selectors = selectorsOf(def.value);
    if (selectors !== null && selectors.length > 0) out.push({ optionId, selectors, source: "default", definite: true });
  }
  return out;
}

/** The lists of an option written in code: the values read, and the knowledge-base default the SDK adds to them. */
function codeSelectorLists(kb: KnowledgeBase, init: ResolvedInit, optionId: string, read: PathRead): SelectorList[] {
  const out: SelectorList[] = [];
  const selectors: string[] = [];
  let readable = read.blockers.length === 0;
  for (const leaf of read.leaves) {
    const s = selectorsOfResolved(leaf);
    if (s === null) readable = false;
    else selectors.push(...s);
  }
  if (selectors.length === 0 && !readable) out.push({ optionId, selectors: [], source: "code", definite: false });
  else if (selectors.length > 0 || read.leaves.length > 0) out.push({ optionId, selectors, source: "code", definite: readable && read.leaves.length === 1 && !read.partlyUnset });
  const option = vendorOf(kb, init.site.vendor)?.options.find((o) => o.id === optionId);
  const lookup = option === undefined ? null : lookupDefault(kb, init.key, optionId);
  if (lookup !== null && lookup.appended === true && lookup.found !== "none" && lookup.status !== null && lookup.status !== "unverified") {
    const defaults = selectorsOf(lookup.value);
    if (defaults !== null && defaults.length > 0) out.push({ optionId, selectors: defaults, source: "default", definite: true });
  }
  return out;
}

/** Whether a knowledge-base option holds selectors: its type is a string or a list of strings (a switch such as a boolean never does). */
export function isSelectorOption(option: KbOption | undefined): boolean {
  return /string/.test(String(option?.type ?? ""));
}

/** Whether the elements an option's selectors match keep `concern` out: its own concern, or one its `protects` lists (a block list keeps text out). */
export function optionCovers(option: KbOption, concern: Concern): boolean {
  return option.concern === concern || (option.protects?.concerns ?? []).includes(concern);
}

/**
 * Every selector list that bears on the concern of `setting` for an init (SR-021): those of the
 * setting's own options that hold selectors (selectorLists), and those of every other option of the
 * vendor whose matched elements the knowledge base says keep that concern out and whose type is a
 * string — a mask list such as `replay.mask` beside the switch the setting is decided by, and a block
 * list such as `replay.block` (KbOption.protects: a blocked element is recorded as an empty
 * placeholder, so its text is not recorded) — read from code when written there, else its
 * knowledge-base default for the init's version.
 */
export function concernSelectorLists(kb: KnowledgeBase, init: ResolvedInit, setting: EffectiveSetting): SelectorList[] {
  const options = vendorOf(kb, init.site.vendor)?.options ?? [];
  const out = selectorLists(kb, init, setting).filter((l) => isSelectorOption(options.find((o) => o.id === l.optionId)));
  for (const option of options) {
    if (!optionCovers(option, setting.concern) || setting.options.includes(option.id) || !isSelectorOption(option)) continue;
    const read = readCode(kb, init, option.id);
    if (read.leaves.length > 0 || read.blockers.length > 0) {
      out.push(...codeSelectorLists(kb, init, option.id, read));
      continue;
    }
    const lookup = lookupDefault(kb, init.key, option.id);
    if (lookup.found === "none" || lookup.status === null || lookup.status === "unverified") continue;
    // A default read for another version than the init's may not hold for it.
    const selectors = selectorsOf(lookup.value);
    if (selectors !== null && selectors.length > 0) out.push({ optionId: option.id, selectors, source: "default", definite: lookup.found === "exact" });
  }
  return out;
}

/**
 * The options of the init's vendor that undo a mask or a block for the elements they match (concern
 * replay.unmaskScope: an unblock list wins over a block list, and an unmask list nearer than a mask
 * selector unmasks): those written for the init in code with any selector or a value not read, and those whose
 * knowledge-base default for the init's version may match one of `elements` (SR-021). A mask or a
 * block that covers a view does not settle it while one of these may apply.
 */
export function undoingOptions(kb: KnowledgeBase, init: ResolvedInit, elements: readonly ElementFact[]): string[] {
  const out: string[] = [];
  for (const option of vendorOf(kb, init.site.vendor)?.options ?? []) {
    if (option.concern !== "replay.unmaskScope" || !isSelectorOption(option)) continue;
    const read = readCode(kb, init, option.id);
    if (read.blockers.length > 0 || read.leaves.some((leaf) => (selectorsOfResolved(leaf) ?? [""]).length > 0)) {
      out.push(option.id);
      continue;
    }
    // A default the SDK adds to a written list (KbDefault.appended) still applies beside it.
    const lookup = lookupDefault(kb, init.key, option.id);
    if (read.leaves.length > 0 && lookup.appended !== true) continue;
    if (lookup.found === "none" || lookup.status === null || lookup.status === "unverified") continue;
    const selectors = selectorsOf(lookup.value) ?? [];
    if (selectors.some((s) => elements.some((el) => matchSelector(s, el) !== false))) out.push(option.id);
  }
  return out;
}

/** The names a marker row is written under (`a / b`), without placeholder rows (`x-<key>`). */
export function markerNames(name: string): string[] {
  return name.split("/").map((n) => n.trim()).filter((n) => n !== "" && !n.includes("<"));
}

/** The class tokens of an element; null when a class attribute's value cannot be read statically. */
export function classTokens(el: ElementFact): Set<string> | null {
  const out = new Set<string>();
  for (const a of el.attributes) {
    if (a.name !== "class" && a.name !== "className") continue;
    if (a.value === null) return null;
    for (const t of a.value.split(/\s+/)) if (t !== "") out.add(t);
  }
  return out;
}

export function attribute(el: ElementFact, name: string): ElementFact["attributes"][number] | undefined {
  const want = name.toLowerCase();
  return el.attributes.find((a) => a.name.toLowerCase() === want);
}

export const TAG_RE = new RegExp(`^(?:(${IDENT})|\\*)`);
export const PART_RES = {
  cls: new RegExp(`^\\.(${IDENT})`),
  id: new RegExp(`^#(${IDENT})`),
  attr: /^\[\s*([\w:-]+)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([\w-]+))\s*)?\]/,
};

/**
 * Whether one selector matches an element on its own: true, false, or null when it cannot be told
 * (a combinator, a pseudo-class or another form this reads no further; a value written as an
 * expression). Only compound selectors of a tag, `*`, classes, ids and attributes are read.
 */
export function matchSelector(selector: string, el: ElementFact): boolean | null {
  const s = selector.trim();
  const head = TAG_RE.exec(s);
  let i = head === null ? 0 : head[0].length;
  const tag = head?.[1];
  let unknown = false;
  let parts = 0;
  if (tag !== undefined && tag.toLowerCase() !== el.tag.toLowerCase()) return false;
  while (i < s.length) {
    const rest = s.slice(i);
    let m: RegExpExecArray | null;
    if ((m = PART_RES.cls.exec(rest)) !== null) {
      const classes = classTokens(el);
      if (classes === null) unknown = true;
      else if (!classes.has(m[1] as string)) return false;
    } else if ((m = PART_RES.id.exec(rest)) !== null) {
      const a = attribute(el, "id");
      if (a === undefined) return false;
      if (a.value === null) unknown = true;
      else if (a.value !== m[1]) return false;
    } else if ((m = PART_RES.attr.exec(rest)) !== null) {
      const a = attribute(el, m[1] as string);
      if (a === undefined) return false;
      const want = m[2] ?? m[3] ?? m[4];
      if (want !== undefined) {
        if (a.value === null) unknown = true;
        else if (a.value !== want) return false;
      }
    } else return null;
    parts++;
    i += m[0].length;
  }
  if (head === null && parts === 0) return null;
  return unknown ? null : true;
}

/** `<html>` and `<body>` elements in the files read, sorted by location. */
export function pageElements(input: Pick<RuleInput, "facts">): ElementFact[] {
  const out: ElementFact[] = [];
  for (const f of input.facts) for (const el of f.elements) if (el.tag.toLowerCase() === "html" || el.tag.toLowerCase() === "body") out.push(el);
  return out.sort((a, b) => locCmp(a.location, b.location));
}

export function locCmp(a: SourceLocation, b: SourceLocation): number {
  return (a.file < b.file ? -1 : a.file > b.file ? 1 : 0) || a.startLine - b.startLine || a.startColumn - b.startColumn;
}

/** One init that an element-level hit could belong to, with what it rests on. */
export interface ElementCandidate {
  init: ResolvedInit;
  setting: EffectiveSetting;
  certainty: Certainty;
  facts: readonly string[];
  inferences: { text: string; certainty: Certainty }[];
}

/**
 * One hit for an element: tied to an init in the element's own file when there is one; else to the
 * only candidate, at most "unresolved" (the element may not be on a page that init records); with
 * several candidates in other files, to none (buildFindings keeps it at most "unresolved").
 */
export function elementHit(rule: Pick<Rule, "id" | "concern" | "severity">, vendor: VendorId, el: ElementFact, candidates: readonly ElementCandidate[]): RuleHit | null {
  if (candidates.length === 0) return null;
  const rank = (c: ElementCandidate): number => CERTAINTY_ORDER.indexOf(c.certainty);
  const sorted = [...candidates].sort(
    (a, b) =>
      Number(b.init.site.location.file === el.location.file) - Number(a.init.site.location.file === el.location.file) ||
      rank(a) - rank(b) ||
      (a.init.site.id < b.init.site.id ? -1 : a.init.site.id > b.init.site.id ? 1 : 0),
  );
  const best = sorted[0] as ElementCandidate;
  const sameFile = best.init.site.location.file === el.location.file;
  const inferences = [...best.inferences];
  let certainty = best.certainty;
  if (!sameFile) {
    certainty = weakest(certainty, "unresolved");
    inferences.push({ text: `The element is in another file than the init at ${best.init.site.location.file}:${best.init.site.location.startLine}; it may not be on a page that init records`, certainty: "unresolved" });
  }
  const tied = sameFile || candidates.length === 1;
  if (!tied) inferences.push({ text: `${candidates.length} inits of this vendor may record this page`, certainty: "unresolved" });
  return {
    ruleId: rule.id,
    initId: tied ? best.init.site.id : null,
    vendor,
    concern: rule.concern,
    severity: rule.severity,
    certainty,
    location: el.location,
    effective: tied ? best.setting : null,
    message: { facts: best.facts, inferences },
  };
}

// ---------------------------------------------------------------------------------------------
// Shared with other rules (from SR-005)

/** The knowledge-base option rows of an init's vendor, by id (unknown ids are left out). */
export function optionRows(kb: KnowledgeBase, init: ResolvedInit, ids: readonly string[]): KbOption[] {
  const v = kb.vendors.find((x) => x.vendor === init.site.vendor);
  const out: KbOption[] = [];
  for (const id of ids) {
    const o = v?.options.find((x) => x.id === id);
    if (o !== undefined) out.push(o);
  }
  return out;
}

/**
 * The option's values written for this init, one read per locator that applies: its config (or the
 * config of an integration it takes) at the option's property paths, and the arguments of later
 * calls tied to it (readLocator, the effective stage's own reading: a later call on an integration's
 * instance is read with the instance check). Only what is in the init's own resolved values; nothing
 * is looked up in other files. A config locator of another init shape, or of an integration the init
 * does not visibly take, does not apply and is left out; so is a later call of the method that was
 * not made, and a call whose presence is the option.
 */
export function locatorReads(kb: KnowledgeBase, init: ResolvedInit, option: KbOption): LocatorRead[] {
  const vendor = vendorOf(kb, init.site.vendor);
  const out: LocatorRead[] = [];
  for (const loc of option.locate ?? []) {
    const r = readLocator(init.site, vendor, loc, locatorVersion(init.key));
    if (r !== null && r.presence !== true && (r.place === "config" || r.place === "later-call")) out.push(r);
  }
  return out;
}

/** The option's values written for this init, every locator together (see locatorReads). */
export function writtenRead(kb: KnowledgeBase, init: ResolvedInit, option: KbOption): PathRead {
  return mergeReads(locatorReads(kb, init, option).map((r) => r.read));
}

/** True when the value and every reference it was reached through are in `file` (presence is per file). */
export function writtenHere(v: ResolvedValue, file: string): boolean {
  return v.origin.at.file === file && v.origin.via.every((l) => l.file === file);
}

/** True when the option's default for the init's resolved version is known and none of its risky predicates matches it. */
export function defaultIsSafe(kb: KnowledgeBase, init: ResolvedInit, option: KbOption): boolean {
  const risky = option.risky ?? [];
  if (risky.length === 0) return false;
  const lookup = lookupDefault(kb, init.key, option.id);
  if (lookup.found === "none" || lookup.status === null || lookup.status === "unverified") return false;
  return isRisky(risky, syntheticValue(lookup.value, init.site.location)) === false;
}

export function locKey(l: SourceLocation): string {
  return `${l.file}:${l.startLine}:${l.startColumn}`;
}

/**
 * True when every value the option can take for this init is proven, from the init's own file, to
 * pass `ok`: every config path that applies holds only values written in that file that pass `ok`
 * (a path left unset, on every or on some alternative, takes the default, which must be known and
 * not risky), every later call tied to the init does the same, nothing on the way is unreadable,
 * and no call that could set the option is left untied to this init. At least one written value is
 * required. Anything less is not a proof, and the caller keeps the hit.
 */
export function provenHere(input: Pick<RuleInput, "kb" | "callSites">, init: ResolvedInit, option: KbOption, ok: (leaf: ResolvedValue) => boolean): boolean {
  const file = init.site.location.file;
  const reads = locatorReads(input.kb, init, option);
  if (!reads.some((r) => r.place === "config")) return false;
  let written = 0;
  let unsetSomewhere = false;
  for (const { place, read } of reads) {
    if (read.blockers.length > 0) return false;
    if (place === "config" && (read.partlyUnset || read.leaves.length === 0)) unsetSomewhere = true;
    for (const leaf of read.leaves) {
      if (!writtenHere(leaf, file) || !ok(leaf)) return false;
      written++;
    }
  }
  if (written === 0) return false;
  if (unsetSomewhere && !defaultIsSafe(input.kb, init, option)) return false;
  // A later call of the option's method that the scan saw but did not tie to this init may set it.
  const laterMethods = (option.locate ?? []).flatMap((l) => (l.in === "later-call" ? [l.method] : []));
  if (laterMethods.length > 0) {
    const tied = new Set(init.site.laterCalls.map((c) => locKey(c.location)));
    const names = [...new Set(laterMethods.map((m) => m.split(".").pop() ?? m))].sort();
    if (input.callSites(init.site.vendor, names).some((site) => !tied.has(locKey(site.location)))) return false;
  }
  return true;
}

export const ORIGIN = /^(?:(?:window|globalThis|self|document)\.)?location\.origin$/;

/** How one URL pattern entry covers requests, or null when it is narrower than that (or unknown). */
export function breadthOf(v: ResolvedValue): string | null {
  if (evalPredicate({ op: "broad-url-match" }, v) === true) return `${valueText(v)}, which matches every request URL`;
  if (v.kind === "unknown" && ORIGIN.test(v.text.replace(/\?\./g, "."))) return `${v.text}, which matches every request to the page's own origin`;
  return null;
}

/**
 * Facts about URL allow lists that bear on the setting: options with the broad-url-match predicate
 * among `ids` and among the options those are activated by (activatedBy), whose written entries
 * match every request or every same-origin request. Sorted and unique.
 */
export function urlBreadthFacts(kb: KnowledgeBase, init: ResolvedInit, ids: readonly string[]): string[] {
  const rows = optionRows(kb, init, ids);
  const lists = new Set<string>();
  for (const o of rows) {
    if ((o.risky ?? []).some((p) => p.op === "broad-url-match")) lists.add(o.id);
    for (const a of optionRows(kb, init, o.activatedBy ?? [])) if ((a.risky ?? []).some((p) => p.op === "broad-url-match")) lists.add(a.id);
  }
  const out = new Set<string>();
  for (const o of optionRows(kb, init, [...lists].sort())) {
    for (const leaf of writtenRead(kb, init, o).leaves) {
      const entries = leaf.kind === "array" ? leaf.elements : [leaf];
      for (const e of entries) {
        const b = breadthOf(e);
        if (b !== null) out.add(`${o.id} at ${at(e.origin.at)} includes ${b}`);
      }
    }
  }
  return [...out].sort();
}

// ---------------------------------------------------------------------------------------------
// Shared with other rules (from ID-001)

export type { KbDataCall } from "../types.ts";

/** The data calls of a vendor (KbVendor.dataCalls; empty when the knowledge base has none). */
export function dataCallsOf(kb: KnowledgeBase, vendor: VendorId): readonly KbDataCall[] {
  return kb.vendors.find((x) => x.vendor === vendor)?.dataCalls ?? [];
}

/** One call site of a data call, with the value found at its argument and property path. */
export interface DataCallSite {
  site: CallSite;
  call: KbDataCall;
  /** The values at the argument and property (several for `a ? x : y`); empty when not set. */
  values: readonly ResolvedValue[];
  /** For a (name, value) call: the key-name argument. */
  nameArg: ResolvedValue | null;
  /**
   * For a (name, value) call on an object (KbDataCall.sentBy): the calls seen sending the object as
   * the user's profile. Empty: none seen (an object only seen sent as a group's is not a site at all).
   */
  sentAsUser: readonly { method: string; location: SourceLocation }[];
}

/** The calls seen sending the object a (name, value) call is made on, by the row's sentBy. */
function sentBy(input: RuleInput, site: CallSite, call: KbDataCall): { as: "user" | "group"; method: string; location: SourceLocation }[] {
  if (call.sentBy === undefined || site.receiver === undefined || input.objectPasses === undefined) return [];
  const passes = input.objectPasses(site.receiver);
  return call.sentBy.flatMap((s) => passes.filter((p) => p.method === s.method && p.argIndex === s.argIndex).map((p) => ({ as: s.as, method: s.method, location: p.location })));
}

export function endsWith(path: readonly string[], tail: readonly string[]): boolean {
  if (tail.length === 0 || path.length < tail.length) return false;
  return tail.every((t, i) => path[path.length - tail.length + i] === t);
}

/** Whether a callee's module is one of the packages or a subpath of one (a global never is). */
function fromPackages(module: string | null, packages: readonly string[]): boolean {
  return module !== null && packages.some((m) => module === m || module.startsWith(`${m}/`));
}

/**
 * A (name, value) call on an object type (`Identify.set`) made in a chain of such calls on one object
 * (`new Identify().set(..).set(..)`: each returns the object): the path holds the type, then only
 * methods of that type's rows of the same kind, the last one this row's.
 */
function inChain(path: readonly string[], call: KbDataCall, calls: readonly KbDataCall[]): boolean {
  const parts = call.method.split(".");
  if (call.nameArgIndex === undefined || parts.length < 2 || path[path.length - 1] !== parts[parts.length - 1]) return false;
  const type = parts.slice(0, -1);
  const prefix = `${type.join(".")}.`;
  const chained = new Set(calls.filter((c) => c.nameArgIndex !== undefined && c.method.startsWith(prefix) && c.method.split(".").length === parts.length).map((c) => c.method.split(".").pop() as string));
  let end = path.length - 1;
  while (end > 0 && chained.has(path[end - 1] as string)) end--;
  return end < path.length - 1 && endsWith(path.slice(0, end), type);
}

/**
 * Whether a data call that waits for options (KbDataCall.activatedBy) sends at its init: "off" when
 * one is provably off there (the call sends nothing to the vendor), null when every one is on as
 * written in code, else the most a hit can be and why. An untied call is "off" only when every init
 * of the vendor in the project has one off; otherwise it waits for an init the scan cannot name.
 */
function activationAt(input: RuleInput, site: CallSite, call: KbDataCall, tied: ResolvedInit | undefined): CallSite["activation"] | "off" | null {
  return activationOf(input, site.vendor, call.activatedBy ?? [], tied, `${site.method} sends to the vendor`);
}

/**
 * Whether what waits for activating options (a data call's or a marker's `activatedBy`) acts at its
 * init: "off" when one is provably off there, null when every one is on as written in code, else the
 * most a hit can be and why. Untied: "off" only when every init of the vendor has one off.
 */
function activationOf(input: RuleInput, vendor: VendorId, ids: readonly string[], tied: ResolvedInit | undefined | null, what: string): { certainty: Certainty; reasons: string[] } | "off" | null {
  if (ids.length === 0) return null;
  const stateAt = (init: ResolvedInit, id: string): ActivatorState => init.activators?.[id] ?? { state: "unknown", certainty: "unresolved", reason: `${id} could not be read at this init` };
  if (tied === undefined || tied === null) {
    const inits = input.inits.filter((i) => i.site.vendor === vendor);
    if (inits.length > 0 && inits.every((i) => ids.some((id) => stateAt(i, id).state === "protected"))) return "off";
    return { certainty: "unresolved", reasons: [`${what} only while ${ids.join(" and ")} ${ids.length > 1 ? "hold" : "holds"} at its init, which could not be named`] };
  }
  const states = ids.map((id) => stateAt(tied, id));
  if (states.some((s) => s.state === "protected")) return "off";
  let certainty: Certainty = "code";
  const reasons: string[] = [];
  states.forEach((s, i) => {
    const c = s.state === "exposed" ? s.certainty : s.state === "dashboard-dependent" ? weakest(s.certainty, "dashboard") : "unresolved";
    certainty = weakest(certainty, c);
    if (c !== "code") reasons.push(`${what} only when ${ids[i] ?? ""} is on; ${s.reason}`);
  });
  return reasons.length === 0 ? null : { certainty, reasons };
}

/**
 * A marker's activation (KbMarker.activatedBy) at its tied init; untied, at every init of the vendor,
 * as its versions are read: "off" when it is off at each, null when it is on as written at each, else
 * the weakest, with an init where it is off read as "unresolved" (the element may render under another).
 */
function markerActivation(input: RuleInput, vendor: VendorId, ids: readonly string[], tied: ResolvedInit | null, inits: readonly ResolvedInit[], what: string): { certainty: Certainty; reasons: string[] } | "off" | null {
  if (tied !== null || ids.length === 0 || inits.length === 0) return activationOf(input, vendor, ids, tied, what);
  const each = inits.map((i) => activationOf(input, vendor, ids, i, what));
  if (each.every((x) => x === "off")) return "off";
  if (each.every((x) => x === null)) return null;
  let certainty: Certainty = "code";
  const reasons: string[] = [];
  for (const x of each) {
    if (x === null) continue;
    if (x === "off") {
      certainty = weakest(certainty, "unresolved");
      reasons.push(`${what} only while ${ids.join(" and ")} ${ids.length > 1 ? "hold" : "holds"} at its init; it is off at one of the vendor's inits, and which one the element is rendered under could not be named`);
    } else {
      certainty = weakest(certainty, x.certainty);
      reasons.push(...x.reasons);
    }
  }
  return { certainty, reasons: [...new Set(reasons)] };
}

/** A component tag (capitalised or dotted, as JSX writes one): the element it renders is not read. */
function isComponentTag(tag: string): boolean {
  return /^[A-Z]/.test(tag) || tag.includes(".");
}

/** A value set as the one field its method names (KbCallFields.sets): an object with that key, written where the value is. */
function namedField(field: string, value: ResolvedValue): ResolvedValue {
  return { kind: "object", properties: [{ key: field, value, keyAt: value.origin.at }], opaque: [], origin: value.origin };
}

/** Every call site of the vendors' data calls of one kind, sorted by location then method. */
export function dataCallSites(input: RuleInput, carries: KbDataCall["carries"]): DataCallSite[] {
  const out: DataCallSite[] = [];
  for (const vendor of kbVendors(input.kb)) {
    const calls = dataCallsOf(input.kb, vendor).filter((c) => c.carries === carries);
    if (calls.length === 0) continue;
    const names = [...new Set(calls.map((c) => c.method.split(".").pop() as string))].sort();
    for (const site of input.callSites(vendor, names)) {
      const tied = site.initId === null ? undefined : input.inits.find((i) => i.site.id === site.initId);
      const version = tied === undefined ? null : initVersion(tied);
      for (const call of calls) {
        if (!endsWith(site.callee.path, call.method.split(".")) && !inChain(site.callee.path, call, calls)) continue;
        if (call.packages !== undefined && !fromPackages(site.callee.module, call.packages)) continue;
        if (call.global !== undefined && (site.callee.module !== null || !call.global.every((g, i) => site.callee.path[i] === g))) continue;
        // A call the tied init's version does not have does nothing there (an unknown version keeps it).
        if (call.versions !== undefined && version !== null && satisfies(version, call.versions) === false) continue;
        const activation = activationAt(input, site, call, tied);
        if (activation === "off") continue;
        const arg = site.args[call.argIndex] ?? null;
        const read = readPath(arg, call.property);
        // KbCallFields.sets (a string): the method names the one field it sets; its value is the argument.
        const field = typeof call.fields?.sets === "string" ? call.fields.sets : undefined;
        const leaves = field === undefined ? [...read.leaves, ...read.blockers] : read.leaves.map((v) => namedField(field, v));
        const nameArg = call.nameArgIndex === undefined ? null : (site.args[call.nameArgIndex] ?? null);
        // An object that a group call sends describes the group, never the user's profile.
        const sent = sentBy(input, site, call);
        if (sent.length > 0 && sent.every((x) => x.as === "group")) continue;
        const written = field === undefined ? leaves : [...leaves, ...read.blockers];
        const values = call.multiKind === undefined ? written : written.flatMap((v) => userKindOf(v, call.multiKind as NonNullable<KbDataCall["multiKind"]>));
        out.push({ site: activation === null ? site : { ...site, activation }, call, values: call.keepsKeys === undefined ? values : values.map((v) => keepOnly(v, call.keepsKeys as readonly string[])), nameArg, sentAsUser: sent.filter((x) => x.as === "user").map(({ method, location }) => ({ method, location })) });
      }
    }
  }
  return out;
}

/**
 * The user's part of a context that may hold several kinds (KbDataCall.multiKind): an object whose
 * kind key is written as the multi-kind value gives only its user kind's context (nothing when it has
 * none: the other kinds describe other subjects); anything else is read whole.
 */
function userKindOf(v: ResolvedValue, m: NonNullable<KbDataCall["multiKind"]>): ResolvedValue[] {
  if (v.kind === "one-of") return v.options.flatMap((o) => userKindOf(o, m));
  if (v.kind !== "object") return [v];
  const kind = v.properties.find((p) => p.key === m.key);
  const kinds = kind === undefined ? [] : alternatives(kind.value);
  if (kinds.length === 0 || !kinds.every((k) => k.kind === "literal" && k.value === m.value)) return [v];
  const read = readPath(v, [m.userKey]);
  return [...read.leaves, ...read.blockers];
}

/**
 * The value with only the keys the SDK keeps (KbDataCall.keepsKeys): an object's written keys, the
 * keys a member assignment may add, and the arms of a conditional spread; anything else as it is.
 */
function keepOnly(v: ResolvedValue, keys: readonly string[]): ResolvedValue {
  if (v.kind === "one-of") return { ...v, options: v.options.map((o) => keepOnly(o, keys)) };
  if (v.kind !== "object") return v;
  const out = { ...v, properties: v.properties.filter((p) => keys.includes(p.key)), opaque: v.opaque.map((o) => (o.kind === "one-of" ? keepOnly(o, keys) : o)) };
  return v.possibleKeys === undefined ? out : { ...out, possibleKeys: v.possibleKeys.filter((p) => keys.includes(p.key)) };
}

/** Whether `root` at the value's location is the variable of a `for await` loop. */
export function isLoopChunk(input: Pick<RuleInput, "facts">, root: string, value: ResolvedValue): boolean {
  const at = value.origin.at;
  const file = input.facts.find((f) => f.file === at.file);
  return (file?.asts ?? []).some(({ ast }) => isForAwaitVariable(ast, root, at));
}

/** Whether a value is (an arm of) the variable of a `for await` loop: a stream chunk. */
export function holdsLoopChunk(input: Pick<RuleInput, "facts">, value: ResolvedValue): boolean {
  return alternatives(value).some((v) => {
    const path = valuePath(v);
    return path !== null && path.length === 1 && isLoopChunk(input, path[0] as string, v);
  });
}

/** Every value a resolved value may take (the arms of `?:`, `||`, `&&`, `??`). */
export function alternatives(v: ResolvedValue): ResolvedValue[] {
  return v.kind === "one-of" ? v.options.flatMap(alternatives) : [v];
}

/** The certainty a hit on a data call can have: an unverified call shape never decides. */
export function shapeCertainty(call: KbDataCall, certainty: Certainty): Certainty {
  return call.status === "unverified" ? weakest(certainty, "unresolved") : certainty;
}

// ---------------------------------------------------------------------------------------------
// Shared with other rules (from ER-001)

export type Scalar = string | number | boolean | null;

export type { KbConfigTest, KbWhenRow } from "../types.ts";

/** An option's rows of one kind (`exposedWhen`, `headersWhen`), or null when it has none. */
export function whenRows(option: KbOption | undefined, field: "exposedWhen" | "headersWhen"): readonly KbWhenRow[] | null {
  const rows = option?.[field];
  return Array.isArray(rows) ? rows : null;
}

/** The version an init's options are read against (the init package's own version first). */
export function initVersion(init: ResolvedInit): string | null {
  // A package on its own version line (KbLookupKey.ownLine): the rows read here name no package.
  if (init.key.ownLine === true) return null;
  return init.key.initVersion?.version ?? init.version?.version ?? null;
}

/**
 * The row for the init's version. `known` is false when the version cannot be read or no row covers
 * it (a version the knowledge base did not check is never read as "does nothing"); a row with no
 * groups is how the knowledge base says a value does nothing in its versions.
 */
export function rowFor(rows: readonly KbWhenRow[], init: ResolvedInit): { row: KbWhenRow | null; known: boolean } {
  // Rows that name packages apply at those packages' own version; the others never at a package on
  // its own version line (KbLookupKey.ownLine).
  const pkg = init.key.defaultsPackage;
  const own = rows.filter((r) => r.packages !== undefined && pkg !== null && r.packages.includes(pkg));
  const v = own.length > 0 ? (init.key.version?.version ?? null) : initVersion(init);
  if (v === null) return { row: null, known: false };
  for (const r of own.length > 0 ? own : rows.filter((r) => r.packages === undefined)) {
    const s = satisfies(v, r.versions);
    if (s === null) return { row: null, known: false };
    // An unverified row never decides: the version is then not known to the knowledge base.
    if (s) return r.status === "unverified" ? { row: null, known: false } : { row: r, known: true };
  }
  return { row: null, known: false };
}

export function leafTest(leaf: ResolvedValue, t: KbConfigTest): boolean | null {
  if (t.equals === undefined && t.notEquals === undefined) return null;
  let eq: boolean | null;
  if (leaf.kind === "literal") eq = leaf.value === (t.equals ?? t.notEquals);
  else if (leaf.kind === "object" || leaf.kind === "array" || leaf.kind === "function" || leaf.kind === "regex") eq = false;
  else eq = null;
  if (eq === null) return null;
  return t.equals !== undefined ? eq : !eq;
}

/** One test on a config: true, false, or null when the code does not let it be told. */
export function testConfig(config: ResolvedValue | null, t: KbConfigTest): boolean | null {
  const read = readPath(config, t.path);
  const status = readStatus(read);
  if (t.present !== undefined) {
    if (read.blockers.length > 0 && read.leaves.length === 0) return null;
    if (status === "set" && read.partlyUnset) return null;
    return (status === "set") === t.present;
  }
  const outcomes: (boolean | null)[] = read.leaves.map((l) => leafTest(l, t));
  if (read.blockers.length > 0) outcomes.push(null);
  if (status === "unset" || read.partlyUnset) outcomes.push(t.equals !== undefined ? false : true);
  if (outcomes.every((o) => o === true)) return true;
  if (outcomes.every((o) => o === false)) return false;
  return null;
}

/** Each group's own result: true when every test holds, false when one fails, otherwise null. */
export function groupResults(config: ResolvedValue | null, anyOf: readonly KbConfigTest[][]): (boolean | null)[] {
  return anyOf.map((group) => {
    const results = group.map((t) => testConfig(config, t));
    if (results.every((r) => r === true)) return true;
    return results.some((r) => r === false) ? false : null;
  });
}

/** Any group of tests holds in full: true; none can: false; otherwise null. */
export function testGroups(config: ResolvedValue | null, anyOf: readonly KbConfigTest[][]): boolean | null {
  let unknown = false;
  for (const group of anyOf) {
    const results = group.map((t) => testConfig(config, t));
    if (results.every((r) => r === true)) return true;
    if (!results.some((r) => r === false)) unknown = true;
  }
  return unknown ? null : false;
}

/** The code line of an option in a setting's provenance, if written. */
export function codeLine(setting: EffectiveSetting | null, optionId: string): SourceLocation | null {
  const list = (setting?.provenance ?? []).filter((p): p is Extract<ProvenanceEntry, { kind: "code" }> => p.kind === "code" && p.absent !== true && p.optionId === optionId);
  return [...list].sort((a, b) => (a.location.file < b.location.file ? -1 : a.location.file > b.location.file ? 1 : 0) || a.location.startLine - b.location.startLine || a.location.startColumn - b.location.startColumn)[0]?.location ?? null;
}

// ---------------------------------------------------------------------------------------------
// Shared with other rules (from ER-002)

/** What kind of event data an option of event.payload adds (KbOption.payloadKind). */
export type PayloadKind = KbPayloadKind;

/** The options of a vendor's concern that add one kind of event data (requested field `payloadKind`). */
export function optionsOfKind(kb: KnowledgeBase, vendor: VendorId, concern: Concern, kind: PayloadKind): KbOption[] {
  const v = kb.vendors.find((x) => x.vendor === vendor);
  return (v?.options ?? []).filter((o) => o.concern === concern && o.payloadKind === kind);
}

// ---------------------------------------------------------------------------------------------
// Shared with other rules (from AC-001)

/** The options of a setting written in code (not an absent call). */
export function writtenOptions(setting: EffectiveSetting): Extract<ProvenanceEntry, { kind: "code" }>[] {
  return setting.provenance.filter((p): p is Extract<ProvenanceEntry, { kind: "code" }> => p.kind === "code" && p.absent !== true);
}

// ---------------------------------------------------------------------------------------------
// Shared with other rules (from CN-001)

/**
 * Whether an init site starts the SDK: not a snippet inside a string, not a later call tied to no
 * init, not a site of an integration or later-call shape (they never decide the SDK). Shared by the
 * rules that ask about an init itself (CN-001, RG-001).
 */
export function startsSdk(init: ResolvedInit, kb: KnowledgeBase): boolean {
  if (init.site.inString || init.site.untiedCall === true) return false;
  const shape = vendorOf(kb, init.site.vendor)?.initShapes.find((s) => s.id === init.site.shapeId);
  const match = shape?.match;
  const role = match !== undefined && (match.kind === "call" || match.kind === "new") ? match.role : undefined;
  return role !== "integration" && role !== "later";
}

/** "<file>:<line>", the way findings name a place. */
export function at(l: SourceLocation): string {
  return `${l.file}:${l.startLine}`;
}

/** The declared fact a finding rests on, as a code fact (declared values count as code). */
export function declaredFact(input: Pick<RuleInput, "config">, key: string, value: unknown, line: number): string {
  return `${key} is declared as ${JSON.stringify(value)} at ${input.config.file ?? "the configuration"}:${line}`;
}

// ---------------------------------------------------------------------------------------------
// Shared with other rules (from SH-001)

/** Literal leaves of a resolved value (objects, arrays, alternatives, template parts and call arguments). */
function literalLeaves(v: ResolvedValue | null, out: SourceLocation[] = [], depth = 0): SourceLocation[] {
  if (v === null || depth > 12) return out;
  switch (v.kind) {
    case "literal":
      out.push(v.origin.at);
      break;
    case "object":
      for (const p of v.properties) literalLeaves(p.value, out, depth + 1);
      break;
    case "array":
      for (const e of v.elements) literalLeaves(e, out, depth + 1);
      break;
    case "one-of":
      for (const o of v.options) literalLeaves(o, out, depth + 1);
      break;
    case "template":
      out.push(v.origin.at);
      for (const e of v.expressions) literalLeaves(e, out, depth + 1);
      break;
    case "call":
      for (const a of v.args) literalLeaves(a, out, depth + 1);
      break;
    default:
      break;
  }
  return out;
}

export function sameStart(a: SourceLocation, b: SourceLocation): boolean {
  return a.file === b.file && a.startLine === b.startLine && a.startColumn === b.startColumn;
}

/** The knowledge-base row of a key fact. */
export function keyRow(input: Pick<RuleInput, "kb">, k: KeyStringFact): KbKey | null {
  return input.kb.vendors.find((v) => v.vendor === k.vendor)?.keys.find((x) => x.name === k.keyName) ?? null;
}

/** Every key fact of the files read, with its file, sorted by location (facts are sorted already). */
export function keyFacts(input: Pick<RuleInput, "facts">): KeyStringFact[] {
  return input.facts.flatMap((f) => f.keyStrings);
}

/** Whether a file is a deployment file (Dockerfile, compose, dotenv files, Helm values), read for key lines only. */
export function isDeployFile(file: string): boolean {
  return classifyFile(file) === "deploy";
}

/** Whether a deployment file holds defaults every install keeps (isDeploymentDefaultsFile). */
export { isDeploymentDefaultsFile } from "../walk/walk.ts";

/** A URL whose user info holds the key (`scheme://<key>@host/...`). */
const URL_WITH_USER_INFO = /^[a-z][a-z0-9+.-]*:\/\/[^\s@/]+@/i;

/** Words that, as a whole part of a key-shaped value, mark it as a filler (`sk-…-your-access-key`). */
const FILLER_WORDS: ReadonlySet<string> = new Set(["your", "example", "placeholder", "changeme", "replaceme", "dummy", "fake", "redacted"]);

/** Whether each character of `s` is one more (or each one less) than the one before; digits wrap (`1234567890`). */
function isRun(s: string): boolean {
  const kind = (c: string): number => (/[0-9]/.test(c) ? 0 : /[a-z]/.test(c) ? 1 : /[A-Z]/.test(c) ? 2 : 3);
  const step = (a: string, b: string): number | null => {
    if (kind(a) !== kind(b) || kind(a) === 3) return null;
    const d = b.charCodeAt(0) - a.charCodeAt(0);
    if (kind(a) === 0 && (d === -9 || d === 9)) return d === -9 ? 1 : -1;
    return d === 1 || d === -1 ? d : null;
  };
  const first = step(s[0] as string, s[1] as string);
  if (first === null) return false;
  for (let i = 2; i < s.length; i++) if (step(s[i - 1] as string, s[i] as string) !== first) return false;
  return true;
}

/**
 * Whether one part of a key-shaped value (the letters and digits between two other characters) is an
 * obvious filler: only the letter x (3 or more: `xxx`), one character repeated (6 or more: `aaaaaaa`,
 * `000000`), a run of consecutive digits or letters (8 or more: `1234567890`, `abcdefgh`), or a
 * placeholder word (FILLER_WORDS). The lengths are chosen so that no part of a key the vendor issues
 * at random has one of these shapes by chance in practice (a 4-digit group of a UUID never counts).
 */
export function isFillerPart(part: string): boolean {
  const p = part.toLowerCase();
  if (p.length >= 3 && /^x+$/.test(p)) return true;
  if (p.length >= 6 && new Set(p).size === 1) return true;
  if (part.length >= 8 && isRun(part)) return true;
  return FILLER_WORDS.has(p);
}

/** Whether a key-shaped text has a filler part (isFillerPart). */
export function hasFillerPart(text: string): boolean {
  return text.split(/[^A-Za-z0-9]+/).some(isFillerPart);
}

/**
 * Whether every match of the key's shape in the fact's text is an obvious filler (a value written to
 * be replaced, never a key the vendor issued): `sk-…-xxxxxxxxxxxxxxxx`, `sk-…-your-access-key`,
 * `sk-…-1234567890`, a value of one repeated letter per part. Only the matched text is read, never
 * the words around it in the same literal, and of a URL-shaped key only its user info or path.
 */
function isFillerKey(input: Pick<RuleInput, "kb">, k: KeyStringFact, text: string): boolean {
  const p = keyPatterns(input.kb).find((x) => x.vendor === k.vendor && x.keyName === k.keyName);
  const matches = p === undefined ? [] : [...text.matchAll(p.inLine)].map((m) => m[0]).filter((m) => m.length > 0);
  return matches.length > 0 && matches.every((m) => hasFillerPart(keyPartOf(m)));
}

/** A URL's user info (or, without one, its path), where a URL-shaped key carries the key; any other text as it is. The host is never read: `example.io` names no key. */
function keyPartOf(match: string): string {
  const url = /^[a-z][a-z0-9+.-]*:\/\/(?:([^\s@/]+)@)?[^\s/]*(.*)$/i.exec(match);
  if (url === null) return match;
  return url[1] ?? url[2] ?? "";
}

/**
 * The values a capture group of a key's pattern holds in a key fact's text, one per match: read with
 * the pattern without its anchors first (a key after other text in the same literal or line), then
 * as written. Empty when neither form finds the group: a text found only by the loose form of a
 * secret key, or a deployment line's key cut at a space before the pattern's end (`…@host/ && …`).
 */
export function groupValues(pattern: string, text: string, group: number): string[] {
  for (const source of [unanchoredKeySource(pattern), pattern]) {
    const out: string[] = [];
    for (const m of text.matchAll(new RegExp(source, "g"))) {
      const g = m[group];
      if (g !== undefined) out.push(g);
    }
    if (out.length > 0) return out;
  }
  return [];
}

/**
 * A group value, then each of its starts that ends before a "-": a key followed by "-" and more text
 * in the same literal (`<key>-v2`, `<key>-prod`) has a group that runs on through the dash where the
 * pattern's alphabet takes it, so the issued part is the start that has the shape (the key and its
 * suffix are read as one value only when no start has it).
 */
function shapeStarts(g: string): string[] {
  const out = [g];
  for (let i = g.indexOf("-"); i > 0; i = g.indexOf("-", i + 1)) out.push(g.slice(0, i));
  return out;
}

/**
 * Whether a key fact is a key the vendor issued (in code and in deployment files), in this order:
 * - when the knowledge base verifies the shape of the issued part (read by groupValues, anywhere in
 *   the text): "key" when a part, or its start up to a "-" (shapeStarts), has it and is not an obvious filler; otherwise, when a part is read
 *   or the text matches only the loose form of a secret key (it has no such part, so it lacks the
 *   shape too), "partial" when only the start is written (code that builds keys writes a prefix the
 *   shape cannot match), "placeholder" when the vendor accepts no other shape, and the checks below
 *   when it does (`otherShapes`: a self-hosted install's own key text), ending in "other-shape" for a
 *   value that is neither a filler nor partial; when no part can be read at all (a key cut before
 *   the pattern's end), the checks below, ending in "unverified" (neither a key nor a placeholder
 *   is proven);
 * - "placeholder" when the value is an obvious filler (isFillerKey);
 * - "partial" when what is written is only the start of the value (KeyStringFact.continues);
 * - "unverified" when the key is carried in a URL's user info and the knowledge base verifies no
 *   such shape (a placeholder cannot be told from a key);
 * - otherwise "key" (the key's own pattern is its shape), except with `verifiedShapeOnly` (SH-003,
 *   decision U-F-SKLF: a value is a secret key at "code" only with the key's full verified shape;
 *   a match on its prefix alone is at most "unresolved"), which gives "unverified".
 * A placeholder gives no finding; "partial", "other-shape" and "unverified" give one at "unresolved" (lowering never
 * hides a value that may be a key).
 */
export function issuedPartState(input: Pick<RuleInput, "facts" | "kb">, k: KeyStringFact, verifiedShapeOnly = false): IssuedPartState {
  const row = keyRow(input, k);
  const text = keyText(input, k)?.trim() ?? null;
  const part = row?.issuedPart;
  let otherShape = false;
  let unread = false;
  if (row !== null && row.pattern !== null && text !== null && part !== undefined && (part.status === "verified-code" || part.status === "verified-doc")) {
    try {
      const shape = new RegExp(part.pattern);
      const got = groupValues(row.pattern, text, part.group);
      if (got.some((g) => shapeStarts(g).some((c) => shape.test(c) && !hasFillerPart(c)))) return "key";
      // No part at all, but the loose form of a secret key matches: the text lacks the shape too.
      const loose = looseSecretKeySource(row);
      if (got.length > 0 || (loose !== null && new RegExp(loose.source).test(text))) {
        if (k.continues !== true && part.otherShapes !== true) return "placeholder";
        otherShape = true;
      } else unread = true;
    } catch {
      // A pattern that does not compile decides nothing (the schema check reports it).
    }
  }
  if (text !== null && isFillerKey(input, k, text)) return "placeholder";
  // A value found by where it is assigned has no pattern to match: its own text is read for a filler.
  if (k.assignedTo !== undefined && text !== null && hasFillerPart(text)) return "placeholder";
  if (k.continues === true) return "partial";
  if (otherShape) return "other-shape";
  if (unread) return "unverified";
  if (text !== null && URL_WITH_USER_INFO.test(text)) return "unverified";
  return verifiedShapeOnly ? "unverified" : "key";
}

export type IssuedPartState = "key" | "placeholder" | "unverified" | "partial" | "other-shape";

/** The inference a key whose issued part is not verified carries (issuedPartState "unverified"). */
export const UNVERIFIED_ISSUED_PART = "The knowledge base does not verify the shape of the key part the vendor issues, so a placeholder cannot be told from a key";

/** The inference a key whose part lacks the issued shape carries where the vendor also accepts keys of its own text (issuedPartState "other-shape"). */
export const OTHER_SHAPE_KEY = "The value does not have the shape the vendor issues keys in, but a self-hosted install also accepts a key text of its own choosing, so a placeholder cannot be told from a key";

/** The inference a key of which only the start is written carries (issuedPartState "partial"). */
export const PARTIAL_KEY = "Only the start of the value is written here: what follows it (a template expression, an operand added with +, or a variable) is computed when the code runs, so the text is not a whole key";

/** The inference that lowers a key fact to "unresolved", or null for "key" (and "placeholder", which gives nothing). */
export function issuedPartInference(state: IssuedPartState): string | null {
  return state === "unverified" ? UNVERIFIED_ISSUED_PART : state === "partial" ? PARTIAL_KEY : state === "other-shape" ? OTHER_SHAPE_KEY : null;
}

/** Where a key found by its assignment is written (KeyStringFact.assignedTo), for a finding's facts; null for a key found by its form. */
export function assignedWhere(k: KeyStringFact): string | null {
  const a = k.assignedTo;
  if (a === undefined) return null;
  if (a.kind === "env") return `the environment variable ${a.name}, which the ${k.vendor} SDK reads the ${k.keyName} from`;
  return a.path.length === 0 ? `the key argument of a ${k.vendor} init, which carries the ${k.keyName}` : `the ${a.path.join(".")} option of a ${k.vendor} init, which carries the ${k.keyName}`;
}

/** The literal node at a location in the file's parsed blocks, with its ancestors, or null. */
export function literalNode(input: Pick<RuleInput, "facts">, l: SourceLocation, identifier = false): { node: BabelNode; ancestors: BabelNode[] } | null {
  const file = input.facts.find((f) => f.file === l.file);
  for (const { ast } of file?.asts ?? []) {
    let found: { node: BabelNode; ancestors: BabelNode[] } | null = null;
    walk(ast as unknown as BabelNode, (node, ancestors) => {
      if (found !== null) return false;
      const loc = node.loc;
      if (loc != null && (loc.end.line < l.startLine || loc.start.line > l.startLine)) return false;
      if ((node.type === "StringLiteral" || node.type === "TemplateElement" || (identifier && node.type === "Identifier")) && sameStart(locOf(l.file, node), l)) {
        found = { node, ancestors: [...ancestors] };
        return false;
      }
      return undefined;
    });
    if (found !== null) return found;
  }
  return null;
}

/** The text of a key fact (a deployment file's matched text, a string literal, a template part, or a markup attribute value), or null. */
export function keyText(input: Pick<RuleInput, "facts">, k: KeyStringFact): string | null {
  if (k.text !== undefined) return k.text;
  const hit = literalNode(input, k.location);
  if (hit !== null) {
    const n = hit.node;
    if (n.type === "StringLiteral") return n.value;
    if (n.type === "TemplateElement") return n.value.cooked ?? n.value.raw;
  }
  const file = input.facts.find((f) => f.file === k.location.file);
  for (const el of file?.elements ?? []) for (const a of el.attributes) if (a.value !== null && sameStart(a.location, k.location)) return a.value;
  return null;
}

/** A URL whose user info carries a password part (`scheme://public:secret@host/...`). */
export const URL_WITH_PASSWORD = /^[a-z][a-z0-9+.-]*:\/\/[^\s:@/]+:[^\s@/]+@/i;

/**
 * Why a key fact is a secret, or null: the knowledge base marks the key as not public by design, or
 * the literal is a URL-shaped key whose user info carries a password part (the public key is meant
 * for clients; the password is not). Where the knowledge base verifies the shape of that password
 * (issuedPart.secretPart), a password that is read and lacks the shape, or is an obvious filler, is
 * no secret: the key is then read as the public key it holds (SH-001, SH-002), so a real public key
 * with a filler password is never a secret key at "code". A password that cannot be read stays a
 * secret part (nothing is hidden for it).
 */
export function secretReason(input: Pick<RuleInput, "facts" | "kb">, k: KeyStringFact): string | null {
  const row = keyRow(input, k);
  if (row?.publicByDesign === false) return `the knowledge base records the ${k.keyName} as not public by design`;
  const text = keyText(input, k)?.trim() ?? null;
  if (text === null || !URL_WITH_PASSWORD.test(text)) return null;
  const ip = row?.issuedPart;
  const sp = ip?.secretPart;
  if (row !== null && row.pattern !== null && sp !== undefined && ip !== undefined && (ip.status === "verified-code" || ip.status === "verified-doc")) {
    try {
      const shape = new RegExp(sp.pattern);
      const got = groupValues(row.pattern, text, sp.group);
      if (got.length > 0 && !got.some((g) => shape.test(g) && !hasFillerPart(g))) return null;
    } catch {
      // A pattern that does not compile decides nothing (the schema check reports it).
    }
  }
  return `the ${k.keyName} carries a secret part (a password in its user info)`;
}

/** The one init whose key or config holds the literal at `l`, or null (none, or more than one). */
export function initOfLiteral(input: Pick<RuleInput, "inits">, l: SourceLocation): ResolvedInit | null {
  const found = input.inits.filter((i) => !i.site.inString && [...literalLeaves(i.site.key), ...literalLeaves(i.site.config)].some((x) => sameStart(x, l)));
  return found.length === 1 ? (found[0] as ResolvedInit) : null;
}

/** Whether the configuration declares that other parties run this code (a self-hosted distribution). */
export function selfHosted(input: Pick<RuleInput, "config">): { value: string; line: number } | null {
  const d = input.config.declared.distribution;
  return d !== null && (d.value === "self-hosted" || d.value === "both") ? d : null;
}

/** SH-001, SH-002: a warning with a declared self-hosted distribution, a note otherwise. */
export function selfHostedSeverity(input: Pick<RuleInput, "config">): Severity {
  return selfHosted(input) === null ? "note" : "warning";
}

/** The declared distribution as a code fact, or null. */
export function distributionFact(input: Pick<RuleInput, "config">): string | null {
  const d = input.config.declared.distribution;
  return d === null ? null : `distribution is declared as ${JSON.stringify(d.value)} at ${input.config.file ?? "the configuration"}:${d.line}`;
}

/** A key hit (key.embedded): tied to the one init that uses the literal, else to none (the file's fact). */
export function keyHit(rule: Pick<Rule, "id" | "concern">, input: RuleInput, k: KeyStringFact, severity: Severity, message: Finding["message"]): RuleHit {
  const init = initOfLiteral(input, k.location);
  return {
    ruleId: rule.id,
    initId: init?.site.id ?? null,
    vendor: k.vendor,
    concern: rule.concern,
    severity,
    certainty: "code",
    location: k.location,
    effective: init?.effective.find((s) => s.concern === rule.concern) ?? null,
    message,
  };
}

/** A knowledge-base marker that opens up a concern, found on an element (markerElementHits). */
export interface MarkerOnElement {
  el: ElementFact;
  row: KbMarker;
  name: string;
  /** The attribute that carries it (a class token's class attribute for a class marker). */
  attribute: ElementAttribute;
  exposes: KbExposes;
}

function markerAttribute(el: ElementFact, kind: string, name: string): ElementAttribute | null {
  if (kind.includes("attribute")) {
    const a = el.attributes.find((x) => x.name === name);
    if (a !== undefined) return a;
  }
  if (kind.includes("class")) {
    for (const a of el.attributes) if ((a.name === "class" || a.name === "className") && (a.value ?? "").split(/\s+/).includes(name)) return a;
  }
  return null;
}

/**
 * Elements carrying a knowledge-base marker that opens up the rule's concern (`exposes`, with the SDK
 * versions where it acts), one hit each, at the marker. Shared by AC-002, SR-004 and SR-033 (one
 * implementation): tied to an init the way a call site is (RuleInput.initFor: the vendor's only init
 * in the same file, else its only init whose file one entry loads together with the element's file;
 * else to none, so at most "unresolved"); a marker whose versions the init's version does not satisfy
 * is not reported, one whose version cannot be read is "unresolved", and an unverified marker never
 * decides. Markers are looked for only when the project has an init of that vendor. `accept` keeps or
 * drops each marker found and gives its facts, and may lower its certainty.
 */
export function markerElementHits(
  rule: Pick<Rule, "id" | "concern" | "severity" | "alsoConcerns">,
  input: RuleInput,
  accept: (m: MarkerOnElement) => { facts: string[]; inferences: { text: string; certainty: Certainty }[]; certainty?: Certainty } | null,
): RuleHit[] {
  const out: RuleHit[] = [];
  for (const v of input.kb.vendors) {
    const concerns = ruleConcerns(rule);
    const rows = v.markers.filter((m) => (m.exposes ?? []).some((e) => concerns.includes(e.concern)));
    if (rows.length === 0) continue;
    const inits = input.inits.filter((i) => i.site.vendor === v.vendor && !i.site.inString && i.site.untiedCall !== true);
    if (inits.length === 0) continue;
    for (const f of input.facts) {
      // The tie is looked up only for a file with a marker on an element: tying walks the file's
      // importers, and most files read in full carry no marker.
      let tiedKnown = false;
      let tiedInit: ResolvedInit | null = null;
      const tiedFor = (): ResolvedInit | null => {
        if (!tiedKnown) {
          const id = input.initFor(v.vendor, f.file);
          tiedInit = id === null ? null : (inits.find((i) => i.site.id === id) ?? null);
          tiedKnown = true;
        }
        return tiedInit;
      };
      for (const el of f.elements) {
        for (const row of rows) {
          // One hit per marker: the first of the rule's concerns it opens up.
          const exposes = concerns.map((c) => (row.exposes ?? []).find((e) => e.concern === c)).find((e) => e !== undefined);
          for (const name of markerNames(row.name)) {
            const attribute = markerAttribute(el, row.kind, name);
            if (attribute === null || exposes === undefined) continue;
            // The SDK reads the marker only on some elements (KbMarker.onElements: the clicked element's
            // closest button or link), and only with a value it can use: another HTML element, or a value
            // written empty, sends nothing.
            const onOther = row.onElements !== undefined && !isComponentTag(el.tag) && !row.onElements.includes(el.tag.toLowerCase());
            if (onOther || (row.onElements !== undefined && attribute.value === "")) continue;
            const kept = accept({ el, row, name, attribute, exposes });
            if (kept === null) continue;
            const at = attribute.location;
            const tied = tiedFor();
            // A marker that acts only while activating options hold at its init (KbMarker.activatedBy).
            const activation = markerActivation(input, v.vendor, row.activatedBy ?? [], tied, inits, `${name} sends the element's data`);
            if (activation === "off") continue;
            // The version the marker is read against: the tied init's, else every init of the vendor's.
            const versions = (tied === null ? inits : [tied]).map(initVersion);
            const fits = exposes.versions === undefined ? versions.map(() => true) : versions.map((x) => (x === null ? null : satisfies(x, exposes.versions as string)));
            if (fits.every((x) => x === false)) continue;
            let certainty: Certainty = fits.every((x) => x === true) ? "code" : "unresolved";
            const inferences: { text: string; certainty: Certainty }[] = [];
            if (certainty === "unresolved") inferences.push({ text: `${name} acts only with versions ${exposes.versions}; the version in use could not be told`, certainty: "unresolved" });
            if (row.status === "unverified") {
              certainty = weakest(certainty, "unresolved");
              inferences.push({ text: `The knowledge base has not verified what ${name} does`, certainty: "unresolved" });
            }
            if (activation !== null) {
              certainty = weakest(certainty, activation.certainty);
              for (const r of activation.reasons) inferences.push({ text: r, certainty: activation.certainty });
            }
            if (row.onElements !== undefined && isComponentTag(el.tag)) {
              certainty = weakest(certainty, "unresolved");
              inferences.push({ text: `${name} acts only on ${row.onElements.map((t) => `<${t}>`).join(" or ")}; which element <${el.tag}> renders is not read`, certainty: "unresolved" });
            }
            if (kept.certainty !== undefined) certainty = weakest(certainty, kept.certainty);
            inferences.push(...kept.inferences);
            out.push({
              ruleId: rule.id,
              initId: tied?.site.id ?? null,
              vendor: v.vendor,
              concern: exposes.concern,
              severity: rule.severity,
              certainty,
              location: at,
              effective: tied === null ? null : settingOf(tied, exposes.concern),
              message: { facts: kept.facts, inferences },
            });
          }
        }
      }
    }
  }
  return out;
}
