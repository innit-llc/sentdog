// Stage 11: the effective configuration per init site.
//
// Contract:
// - computeEnablement decides first whether the SDK appears to run at all and whether recording
//   appears to happen. Every off switch and every "recording cannot happen" has three
//   answers, and "unknown" never collapses to either side. An "off" is never proven (a start or
//   opt-in call can come from code the scan cannot tie): it never makes a concern protected and
//   never removes a finding; it caps the concerns it bears on at "unresolved" and adds its evidence.
// - computeEffective gives every concern except own.payload a state (exposed / protected /
//   dashboard-dependent / unknown) by combining code values (InitSite.config, integrations, later
//   calls), knowledge-base defaults (kb/lookup.ts) and the project's values, declared
//   (ToolConfig.declared.dashboard, counted as strong as code) or fetched (ToolConfig.remote, read
//   exactly as a declared value, labelled "remote": projectValue) under the option's
//   DecidedByRule (the eight kinds). Every state carries its provenance.
// - "unverified" knowledge-base values never decide: defaults come only through
//   lookupDefault, and a gate whose status is unverified or missing is not applied.
// - computeDestination: vendor cloud and region from regions[].hostPattern, "other-host" for any
//   other resolved host, "unknown" otherwise; an unverified region is "unknown".
//
// A local machine form the contract in types.ts does not name: the key-argument locator
// ({ in: "init-key" }); no knowledge-base row uses it yet.

import { conditionWording, startConditions } from "../facts/conditions.ts";
import { mayHaveKey } from "../facts/init.ts";
import { exportPathMatch, lookupDefault, optionsForConcern, rowOfPackage, shapeHasConcern, vendorOf } from "../kb/lookup.ts";
import { compareVersions, parseVersion, satisfies } from "../version/semver.ts";
import { CERTAINTY_ORDER, CONCERNS } from "../types.ts";
import type {
  ActivatorState,
  Certainty,
  Concern,
  DecidedByKind,
  KbCombine,
  KbGateLift,
  KbSdkGate,
  Destination,
  EffectiveSetting,
  Enablement,
  InitRuntime,
  InitSite,
  KbLookupKey,
  KbListedItem,
  KbOption,
  KbStatus,
  LaterCall,
  KbRegion,
  KbVendor,
  KnowledgeBase,
  OptionLocator,
  ProvenanceEntry,
  ResolvedValue,
  RiskyPredicate,
  SettingState,
  SourceLocation,
  ToolConfig,
} from "../types.ts";
import { asStrongAsCode, weakest } from "./certainty.ts";
import {
  globToRegExp,
  hostMatches,
  hostOf,
  calleeMatchesShape,
  integrationCalls,
  laterArgCalls,
  isRisky,
  literalString,
  mergeReads,
  parseDeclared,
  readPath,
  readStatus,
  shapeConfigIndex,
  syntheticValue,
  valueText,
  type PathRead,
} from "./value.ts";

// ---------------------------------------------------------------------------------------------
// Local machine forms (contract changes requested)

/** The key argument of an init shape (posthog.init(token, ...), a provider's apiKey prop). */
export interface KeyLocator {
  in: "init-key";
  /** Only for this init shape; any shape when absent. */
  shapeId?: string;
}

type AnyLocator = OptionLocator | KeyLocator;

type Winner = EffectiveSetting["decidedBy"]["winner"];

interface Part {
  state: SettingState;
  certainty: Certainty;
  winner: Winner;
  provenance: ProvenanceEntry[];
  /** Set by defaultPart when no verified default applies to this version (the option is not written). */
  missing?: true;
  /**
   * Set by codePart when the value written in code could not be settled (an unresolvable spread, an
   * expression that may hold anything, unset included): the code part then never decides alone, and
   * a risky default stays visible (U2-UNKNOWNVALUE). `written`: the values written in code that
   * could not be compared (where the finding then sits), none when nothing is written there.
   * `onPath`: nothing is written at the option itself, but the whole value written at a key of its
   * path is one the scan could not read (`telemetry: build(p)`); a spread inside the object written
   * there (`rrwebConfig: { ...shared }`), a root spread or an unreadable whole config alone does not
   * set it (they stay "could not tell", listed as such in every output). `inKey`: nothing is written at
   * the option, and every part the scan could not read is an entry of the object written at a key of its
   * path (`telemetry: { ...x }`): the object is written, so its unread entries take their defaults
   * unless that code sets them (OptionEval.unreadOnly; IN6's (a)). A root spread or a whole config read
   * at run time is not that: whether the object exists at all is unread.
   */
  unsettled?: { written: readonly ResolvedValue[]; onPath?: true; inKey?: true };
  /**
   * The part is exposed only by what holds when a value the scan could not read leaves the option
   * unset (U2-UNKNOWNVALUE). It is a finding's reason, never a switch's: a switch, an activation or
   * a condition read through it stays "could not tell".
   */
  seenThrough?: true;
  /**
   * The part is exposed by a risky default (the option's own, or one it activates) that code the
   * scan could not read may change: a spread, a config held in a call, a whole value written at a key
   * of the path. The finding stays, at most "unresolved", and the setting is also named under "could
   * not tell" (EffectiveSetting.throughUnread; IN6's (a)). Never set for a value written in code,
   * except where what it exposes takes effect only through an activating option that is on by such a
   * default (underActivation: HyperDX `advancedNetworkCapture: true` with `instrumentations: { ...x }`).
   */
  unreadDefault?: true;
}

/**
 * The one test for "a value written for the option that the scan cannot settle" (U3's activation and
 * a risky-on switch alike): a value written at the option itself, or the whole value written at a key
 * of its path (Part.unsettled.onPath). A spread inside the object written at such a key, a root spread
 * or a whole config read at run time does not pass it (the setting stays "could not tell").
 */
function writtenUnsettled(u: Part["unsettled"]): boolean {
  return u !== undefined && (u.written.length > 0 || u.onPath === true);
}

interface OptionEval extends Part {
  rule: DecidedByKind;
  /**
   * The option is not written in code and has no verified default for this version. It does not
   * decide a concern that another option of it decides (it is named in the provenance only): an
   * unknown nobody wrote never turns a decided concern into "could not tell".
   */
  weak?: true;
  /**
   * The option whose value makes this one inert and the concern exposed (KbOption.inertWhen): the
   * concern is exposed by that option, so the finding sits where it is written (SR-030 at the
   * written Sentry `maskAllText: false`).
   */
  exposedVia?: string;
  /**
   * "Could not tell" because a value written for this option could not be settled (writtenUnsettled):
   * written at the option itself (an expression, a call) or as the whole value at a key of its path
   * (`telemetry: build(p)`), never a spread inside the object written there; not
   * because a call may be untied or the dashboard decides, and not only because a spread at the root
   * of the config, or a whole config the scan could not read, may set it (that stays "could not
   * tell" either way: nothing written for the option). An activation that waits on such a value
   * never hides what it activates (U2-UNKNOWNVALUE; a switch written as an expression is never off).
   */
  unsettledValue?: true;
  /**
   * "Could not tell" only because a spread inside the object written at a key of its path may set the
   * option (`telemetry: { ...x }`: Part.unsettled.inKey), nothing being written for it. Read as unset,
   * the option takes its default (evalOption's `unreadAsUnset`): what the defaults do decides whether a
   * default it activates is reported (underActivation). A root spread or a whole config read at run
   * time is not this: it leaves a default it activates "could not tell" (Q-U3ROOT).
   */
  unreadOnly?: true;
  /**
   * With unsettledValue: where the values written for the option that could not be settled are (the
   * value written at the option, or the key of its path a whole value is written under). An
   * activating option written so is named beside what it activates (combinedSetting), and a
   * related-only one is that finding's related location (KbOption.relatedOnly; CK9b's record item).
   */
  unsettledAt?: readonly SourceLocation[];
}

/**
 * A code part that is "could not tell" only through entries the scan could not read of the object
 * written at a key of the option's path, nothing being written for the option (Part.unsettled.inKey;
 * OptionEval.unreadOnly).
 */
function unreadOnly(code: Part | null): boolean {
  return code !== null && code.state === "unknown" && code.unsettled !== undefined && !writtenUnsettled(code.unsettled) && code.unsettled.inKey === true;
}

interface Ctx {
  site: InitSite;
  key: KbLookupKey;
  kb: KnowledgeBase;
  config: ToolConfig;
  vendor: KbVendor | null;
  /** Method names called somewhere in the files read, whether or not tied to an init (see computeEnablement). */
  calledMethods: ReadonlySet<string>;
  /** Later calls of this init's vendor that were not tied to this init (see UntiedEvidence). */
  untied: UntiedEvidence | null;
  /**
   * The per-file reading: what a later call of the option's method (tied, untied or only mentioned)
   * cannot be read to set never turns a value written in the file, or a default, into "unknown"
   * there; only the cross-file reading lowers certainty with it.
   */
  floor: boolean;
  /** Where the init runs, as the scan can place it (KbOption.onlyInBrowser); null when it cannot. */
  runsIn: InitRuntime | null;
}

/** How computeEnablement and computeEffective read a site: the cross-file reading (default) or the per-file reading. */
export interface ReadingMode {
  floor?: boolean;
  /** Where the init runs (pipeline: TieSides.runsIn and the delivery); absent or null when the scan cannot place it. */
  runsIn?: InitRuntime | null;
}

/**
 * The later calls the scan recognised as this vendor's but did not tie to this init (they count for
 * no init, or not for this one), read precisely: such a call keeps "not set" from being concluded
 * only for the options it may set, never for the others. `optionNames` are the names an option's own
 * "a call not tied to this init" check reads (the unrecognised mentions only); the names of the
 * untied calls still keep gates and absences open through calledMethods.
 */
export interface UntiedEvidence {
  calls: readonly LaterCall[];
  optionNames: ReadonlySet<string>;
}

const NO_METHODS: ReadonlySet<string> = new Set();

// ---------------------------------------------------------------------------------------------
// Reading an option's code value

function locatorsOf(option: KbOption): AnyLocator[] {
  return (option.locate ?? []) as AnyLocator[];
}

function shapeById(ctx: Ctx, id: string) {
  return ctx.vendor?.initShapes.find((s) => s.id === id) ?? null;
}

function presence(at: SourceLocation): ResolvedValue {
  return { kind: "literal", value: true, origin: { at, via: [] } };
}

/**
 * Wording only: whether the knowledge base documents an integration shape for this init's version,
 * so a reader is not pointed at a class of another major version (`new Replay(...)` on 11.x). True
 * when the version is not known, or when the shape has no option of its own, or when one of the
 * options that live only in that shape has a verified default row for this version. The blocker
 * itself stays either way: an unverified "removed in 8.0.0" never decides anything.
 */
function shapeDocumentedHere(ctx: Ctx, shape: KbVendor["initShapes"][number]): boolean {
  if ((ctx.key.version?.version ?? null) === null || ctx.key.ownLine === true) return true;
  const own = (ctx.vendor?.options ?? []).filter((o) => {
    const locs = locatorsOf(o);
    return locs.length > 0 && locs.every((l) => l.in === "init-config" && l.shapeId === shape.id);
  });
  return own.length === 0 || own.some((o) => {
    const key = optionKey(ctx, o);
    return key !== null && lookupDefault(ctx.kb, key, o.id).found !== "none";
  });
}

/**
 * One locator's reading of an option for a site. The one implementation of reading an option's
 * values written in code: the effective stage (readOption, which adds what the closed world needs)
 * and the rules (core.ts locatorReads, readCode) read through it.
 */
export interface LocatorRead {
  /** The site's own config or the config of an integration it takes; its key; an integration call's argument; a later call tied to it. */
  place: "config" | "key" | "integration" | "later-call";
  read: PathRead;
  /** The value is a call's presence (an integration taken, a later call made): `true` at the call. */
  presence?: true;
}

/**
 * What one locator of an option reads for a site, or null when it does not apply there: a config
 * locator of another init shape whose integration the site does not visibly take, a key locator of
 * another shape, a later call or an integration not made, a marker (the rules read markers from
 * element facts). Several calls at one locator are read together.
 */
export function readLocator(site: InitSite, vendor: KbVendor | null, loc: AnyLocator, version: string | null = null): LocatorRead | null {
  if (loc.in === "init-config") {
    if (loc.shapeId === site.shapeId) return { place: "config", read: readConfigAt(site.config, loc, version) };
    const shape = vendor?.initShapes.find((s) => s.id === loc.shapeId) ?? null;
    if (shape === null) return null;
    const index = shapeConfigIndex(shape);
    const calls = integrationCalls(site, shape);
    if (calls.length === 0) return null;
    return { place: "config", read: mergeReads(calls.map((call) => readConfigAt(index === null ? null : (call.args[index] ?? null), loc, version))) };
  }
  if (loc.in === "init-key") {
    if (loc.shapeId !== undefined && loc.shapeId !== site.shapeId) return null;
    return { place: "key", read: readPath(site.key, []) };
  }
  if (loc.in === "later-call") {
    const own = site.laterCalls.filter((c) => c.method === loc.method && onInstanceOf(vendor, c, loc.onShapes));
    // A call that names the instance it acts on (`forKey`) is this init's only when it names this init's key.
    const named = own.map((c) => ({ c, names: loc.forKey === undefined ? true : namesSiteKey(c.args[loc.forKey.argIndex] ?? null, site.key) })).filter((x) => x.names !== false);
    const calls = named.map((x) => x.c);
    if (calls.length === 0) return null;
    const argIndex = loc.argIndex;
    // The call itself (its presence), unless `value` asks for the argument itself (`twq('set', name, 'false', id)`).
    if (loc.property.length === 0 && loc.value !== true || argIndex === null) return { place: "later-call", read: { leaves: calls.map((c) => presence(c.location)), blockers: [], partlyUnset: false }, presence: true };
    return {
      place: "later-call",
      read: mergeReads(
        named.map(({ c, names }) =>
          names === true
            ? readPath(c.args[argIndex] ?? null, loc.property)
            : unsettledForKey(c, readPath(c.args[argIndex] ?? null, loc.property)),
        ),
      ),
    };
  }
  if (loc.in === "integration") {
    const calls = integrationCallsByExport(site, loc.exportName);
    if (calls.length === 0) return null;
    if (loc.property.length === 0) return { place: "integration", read: { leaves: calls.map((c) => presence(c.origin.at)), blockers: [], partlyUnset: false }, presence: true };
    return { place: "integration", read: mergeReads(calls.map((c) => readPath(c.args[0] ?? null, loc.property))) };
  }
  return null;
}

/**
 * A later call that names an instance the scan cannot compare with this init's key (OptionLocator
 * forKey) may set the option or leave it unset: each value it writes is a value written unsettled,
 * where it is written (as one the scan cannot read there), never an element tied to nothing.
 */
function unsettledForKey(call: LaterCall, read: PathRead): PathRead {
  const text = `${call.method}: names an instance the scan cannot compare with this init's key`;
  return { ...read, leaves: read.leaves.map((l) => ({ kind: "unknown", reason: "expression", text, origin: l.origin }) as ResolvedValue) };
}

/**
 * Whether a later call's argument that names the instance it acts on (OptionLocator forKey) names the
 * init's key: false when both are written strings that never meet, true when both are the one same
 * string, null when either cannot be read (or may be several strings). An absent argument names no
 * instance and is true here: the option's own reading of that argument says what an absent one does.
 */
function namesSiteKey(arg: ResolvedValue | null, key: ResolvedValue | null): boolean | null {
  if (arg === null || arg.kind === "undefined") return true;
  const strings = (v: ResolvedValue | null): string[] | null => {
    const r = readPath(v, []);
    if (r.blockers.length > 0 || r.leaves.length === 0) return null;
    const out = r.leaves.map(literalString);
    return out.some((x) => x === null) ? null : [...new Set(out as string[])];
  };
  const named = strings(arg);
  const own = strings(key);
  if (named === null || own === null) return null;
  if (!named.some((n) => own.includes(n))) return false;
  return named.length === 1 && own.length === 1 ? true : null;
}

/**
 * The version a locator's `firstOf` keys are read at (OptionLocator init-config): the defaults
 * package's version, null when it is not known or the delivery has none (a snippet, a CDN's latest).
 */
export function locatorVersion(key: KbLookupKey): string | null {
  // A package on its own version line: a locator's versioned keys are written in the vendor's other numbers.
  if (key.ownLine === true) return null;
  const unversioned = key.delivery === "snippet" || key.delivery === "cdn-latest" || key.delivery === "loader-script" || key.version?.source.kind === "latest";
  return unversioned ? null : (key.version?.version ?? null);
}

function definite(v: ResolvedValue): boolean {
  return v.kind === "object" || v.kind === "array" || v.kind === "function" || v.kind === "regex" || v.kind === "template" || (v.kind === "literal" && v.value !== null);
}

/**
 * An init-config locator's reading of one config. With `firstOf`, the SDK takes the first of the keys
 * (then `property`'s own first key) that is written and reads the rest of the path inside it. A key
 * whose version is not known to read it, or that may be unset or null, is only a possible reading:
 * it is kept beside the keys after it, so the merged read holds every value the SDK may take.
 */
function readConfigAt(config: ResolvedValue | null, loc: Extract<OptionLocator, { in: "init-config" }>, version: string | null): PathRead {
  let read = readFirstOf(config, loc, version);
  // orElse: the paths the SDK reads when what is read before them is unset or null (`a ?? b.c`), each
  // only in the versions that read it.
  for (const alt of loc.orElse ?? []) {
    if (writtenForCertain(read)) break;
    const reads = alt.since === undefined ? true : version === null || parseVersion(version) === null ? null : compareVersions(version, alt.since) >= 0;
    if (reads === false) continue;
    const next = readPath(config, alt.path);
    if (readStatus(next) === "unset") continue;
    // A value read first that the scan cannot read (an expression, a spread that may set it) may be
    // set: the path's values are then reached only when it is not, so each may be replaced by it.
    const first = [...read.blockers, ...read.leaves.filter((l) => !definite(l) && !(l.kind === "literal" && l.value === null))];
    const after = first.length === 0 ? next : shadowedBy(next, first);
    if (reads !== true) {
      // A version that may not read the path keeps the reading without it (the default may hold).
      read = mergeReads([read, after, { leaves: [], blockers: [], partlyUnset: true }]);
    } else read = readStatus(read) === "unset" ? after : { ...mergeReads([read, after]), partlyUnset: after.partlyUnset };
  }
  return read;
}

/** Every value the read may hold is written, and none is null or undefined (a blocker may be either). */
function writtenForCertain(read: PathRead): boolean {
  return read.leaves.length > 0 && !read.partlyUnset && read.blockers.length === 0 && read.leaves.every(definite);
}

/** The read's values, each of which `by` may replace (PathRead.shadowed). */
function shadowedBy(read: PathRead, by: readonly ResolvedValue[]): PathRead {
  const shadowed = new Map<ResolvedValue, readonly ResolvedValue[]>(read.shadowed ?? []);
  for (const leaf of read.leaves) shadowed.set(leaf, [...(shadowed.get(leaf) ?? []), ...by]);
  return { ...read, shadowed };
}

/** `firstOf` (see readConfigAt): the first written of the keys, then `property`'s own first key. */
function readFirstOf(config: ResolvedValue | null, loc: Extract<OptionLocator, { in: "init-config" }>, version: string | null): PathRead {
  const alts = loc.firstOf ?? [];
  const [own, ...rest] = loc.property;
  if (alts.length === 0 || own === undefined) return readPath(config, loc.property);
  const possible: PathRead[] = [];
  for (const alt of alts) {
    const reads = alt.since === undefined ? true : version === null || parseVersion(version) === null ? null : compareVersions(version, alt.since) >= 0;
    if (reads === false) continue;
    const root = readPath(config, [alt.key]);
    if (readStatus(root) === "unset") continue;
    const at = readPath(config, [alt.key, ...rest]);
    // Written for certain: every value it may hold is there and neither null nor undefined (a value the
    // scan cannot read, an environment variable or a call's result may be either).
    const written = reads === true && !root.partlyUnset && root.blockers.length === 0 && root.leaves.every(definite);
    if (written) return mergeReads([...possible, at]);
    possible.push(at);
  }
  return mergeReads([...possible, readPath(config, loc.property)]);
}

/**
 * The version an unversioned delivery's defaults are read at (a snippet, a CDN "latest": the latest
 * version the knowledge base checked, lookupDefault), so that an `orElse` path is read in the same
 * version as the default it stands before. Null when the delivery is versioned or no row was checked.
 */
function unversionedDefaultsAt(ctx: Ctx, key: KbLookupKey, option: KbOption): string | null {
  return /\(latest checked (\d+\.\d+\.\d+)\)$/.exec(lookupDefault(ctx.kb, key, option.id).matched ?? "")?.[1] ?? null;
}

/** The option's value in code: from the init's config, its integrations, its key and its later calls. */
function readOption(ctx: Ctx, option: KbOption): PathRead {
  const primary: PathRead[] = [];
  const secondary: PathRead[] = [];
  const key = optionKey(ctx, option) ?? ctx.key;
  for (const loc of locatorsOf(option)) {
    const r = readLocator(ctx.site, ctx.vendor, loc, locatorVersion(key) ?? (loc.in === "init-config" && loc.orElse !== undefined ? unversionedDefaultsAt(ctx, key, option) : null));
    if (r !== null) {
      // A later call whose value the SDK reads at each send (`wholeRun`) holds for the whole run,
      // as a value written in the config does: a tied call runs whenever the init runs, after it
      // (Reading.counts); a call under its own condition is untied and read below as one.
      // A call that holds only when it runs before the init (`before`) is tied only then, and
      // its value holds from the start: read as primary too.
      if (r.place === "later-call" && loc.in === "later-call" && (loc.wholeRun !== undefined || loc.before !== undefined)) primary.push(r.read);
      else if (r.place === "later-call") secondary.push(ctx.floor && r.presence !== true ? { leaves: r.read.leaves, blockers: [], partlyUnset: r.read.partlyUnset, ...(r.read.shadowed !== undefined ? { shadowed: r.read.shadowed } : {}) } : r.read);
      else primary.push(r.read);
      continue;
    }
    if (loc.in !== "init-config" || loc.shapeId === ctx.site.shapeId) continue;
    // Closed world: an integration this init does not visibly take may still be built where its
    // config cannot be read (a wrapper, another file): "not set" is then not known.
    const shape = shapeById(ctx, loc.shapeId);
    const m = shape?.match;
    if (shape !== null && m !== undefined && (m.kind === "call" || m.kind === "new") && m.role === "integration" && !integrationAbsent(ctx, [shape.id])) {
      const text = shapeDocumentedHere(ctx, shape)
        ? `${shapeName(shape)}: may be built where its config cannot be read`
        : "another integration that sets it may be built where its config cannot be read";
      secondary.push({ leaves: [], blockers: [{ kind: "unknown", reason: "untied", text, origin: { at: ctx.site.location, via: [] } }], partlyUnset: true });
    }
  }
  // Closed world: a call of the option's later method that the scan saw but could not tie to this
  // init (`usePostHog().set_config(...)`) may set it too: "not set" is then not known.
  // The per-file reading never lets them turn a written value or a default into "unknown" (NEW-P).
  const optionNames = ctx.floor ? NO_METHODS : (ctx.untied?.optionNames ?? ctx.calledMethods);
  const untied = locatorsOf(option).some((l) => l.in === "later-call") ? absenceWatchNames(option, ctx.vendor).filter((n) => optionNames.has(n)) : [];
  // A recognised call of the option's later method not tied to this init: it may set the option
  // only where its argument may hold the option's path (or for a presence-only call). A call that
  // runs only under a condition or when a function runs is named with it.
  for (const loc of locatorsOf(option)) {
    if (loc.in !== "later-call" || ctx.floor) continue;
    for (const call of ctx.untied?.calls ?? []) {
      if (call.method !== loc.method || !onInstanceOf(ctx.vendor, call, loc.onShapes)) continue;
      // A call that names another instance than this init's key never sets it (`forKey`).
      if (loc.forKey !== undefined && namesSiteKey(call.args[loc.forKey.argIndex] ?? null, ctx.site.key) === false) continue;
      const may = (loc.property.length === 0 && loc.value !== true) || loc.argIndex === null || readStatus(readPath(call.args[loc.argIndex] ?? null, loc.property)) !== "unset";
      if (!may) continue;
      const first = call.conditions[0];
      if (first !== undefined) {
        const text = `${call.method} runs ${conditionWording(first)}`;
        secondary.push({ leaves: [], blockers: [{ kind: "unknown", reason: "conditional", text, origin: { at: call.location, via: [] } }], partlyUnset: true });
      } else if (!untied.includes(call.method)) untied.push(call.method);
    }
  }
  if (untied.length > 0) {
    const text = `${untied.join(", ")}: a call not tied to this init`;
    secondary.push({ leaves: [], blockers: [{ kind: "unknown", reason: "untied", text, origin: { at: ctx.site.location, via: [] } }], partlyUnset: true });
  }
  const merged = mergeReads([...primary, ...secondary]);
  return withFallThrough(ctx, option, { ...merged, partlyUnset: primary.length === 0 ? true : mergeReads(primary).partlyUnset });
}

/**
 * A value written in code that the SDK of a code-wins-per-field row takes `?? the project's`: null,
 * undefined, and where the row has `valid`, a value the SDK discards (not a number in the range once
 * text is read with parseFloat, as posthog-js `_validateSampleRate` reads a sample rate).
 */
function fallsThrough(v: ResolvedValue, combine: KbCombine): boolean {
  if (v.kind === "undefined" || (v.kind === "literal" && v.value === null)) return true;
  if (combine.valid === undefined || v.kind !== "literal") return false;
  const n = typeof v.value === "number" ? v.value : Number.parseFloat(String(v.value));
  return !(Number.isFinite(n) && n >= combine.valid[0] && n <= combine.valid[1]);
}

/**
 * A code-wins-per-field row (KbCombine), from the version that combines it this way: a written value
 * that falls through (fallsThrough) is read as unset, so the project's value (declared or fetched) or
 * the SDK default decides, as where nothing is written. Where the version is known to be older than the
 * row's `since`, the SDK reads the code's value alone: read as written.
 */
function withFallThrough(ctx: Ctx, option: KbOption, read: PathRead): PathRead {
  const combine = option.dashboard.combine;
  if (combine?.kind !== "code-wins-per-field" || knownOlderThan(ctx, combine.since)) return read;
  const kept = read.leaves.filter((l) => !fallsThrough(l, combine));
  // A written undefined is never a leaf (readPath): it is named here only for a row whose SDK passes a
  // written key on as written (passThrough), where it is not the same as leaving the option out.
  const undef = combine.passThrough === undefined ? [] : (read.writtenUndefined ?? []);
  if (kept.length === read.leaves.length && undef.length === 0) return read;
  return { ...read, leaves: kept, partlyUnset: true, fellThrough: [...read.leaves.filter((l) => fallsThrough(l, combine)), ...undef] };
}

function samePath(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

/**
 * A later call made on the instance one of `shapeIds` returns (`replay.flush()` on a replay
 * integration), not on the namespace (`Sentry.flush()`, which sends queued events). Any call when
 * the locator names no shape.
 */
function onInstanceOf(vendor: KbVendor | null, call: LaterCall, shapeIds: readonly string[] | undefined): boolean {
  if (shapeIds === undefined) return true;
  const root = call.callee.path.slice(0, call.callee.path.length - call.method.split(".").length);
  return shapeIds.some((id) => {
    const m = vendor?.initShapes.find((s) => s.id === id)?.match;
    if (m === undefined || (m.kind !== "call" && m.kind !== "new")) return false;
    return call.callee.module === null ? m.globalPaths.some((p) => samePath(p, root)) : exportPathMatch(m.exportPaths, root) !== null;
  });
}

/** Integration calls of the init (its config and later addIntegration-style calls) by export name. */
function integrationCallsByExport(site: InitSite, exportName: string): Extract<ResolvedValue, { kind: "call" }>[] {
  const calls: Extract<ResolvedValue, { kind: "call" }>[] = [...site.integrations];
  for (const later of site.laterCalls) calls.push(...laterArgCalls(later.args));
  return calls.filter((c) => c.callee.path[c.callee.path.length - 1] === exportName);
}

function codeProvenance(optionId: string, values: readonly ResolvedValue[]): ProvenanceEntry[] {
  return values.map((v) => ({ kind: "code", optionId, location: v.origin.at, via: v.origin.via }));
}

/**
 * The reason of an `untied` element says what it is; any other value takes `reason`. A value in
 * `holding` is written under a key of `optionId`'s path, at the location it maps to (ProvenanceEntry
 * unresolved `holds`).
 */
function unresolvedProvenance(values: readonly ResolvedValue[], reason: string, holding: ReadonlyMap<ResolvedValue, SourceLocation> = new Map(), optionId = ""): ProvenanceEntry[] {
  return values.map((v) => ({
    kind: "unresolved",
    location: v.origin.at,
    text: valueText(v).slice(0, 120),
    reason:
      v.kind === "unknown" && v.reason === "untied"
        ? UNTIED_REASON
        : v.kind === "unknown" && v.reason === "conditional"
          ? CONDITIONAL_REASON
          : v.kind === "unknown" && v.reason === "no-init"
            ? NO_INIT_VALUE_REASON
            : reason,
    ...(holding.has(v) ? { holds: { optionId, location: holding.get(v) as SourceLocation } } : {}),
  }));
}

const UNTIED_REASON = "code the scan could not tie to this init may set it";
const LATER_SPREAD_REASON = "a later spread may change it";
const READ_FIRST_REASON = "the SDK reads it first: where it is set, this value is not read";

/**
 * The reason a code part gives for code the scan could not read where an option is read (a spread,
 * an expression, a whole config held in a call): what report/untold.ts lists under "could not tell".
 */
export const UNREAD_REASON = "expression could not be resolved";
const CONDITIONAL_REASON = "a call that does not run on load unconditionally never raises certainty: it is reported where it is written";
/** A call tied to no init (its own site): the reader's reason, in plain words. */
const NO_INIT = "not tied to an init found in this project";
const NO_INIT_VALUE_REASON = `${NO_INIT}: that init's config decides it`;

/** How a shape is written, for people: its last export or global name (`replayIntegration`, `Replay`), else its id. */
function shapeName(shape: { id: string; match?: KbVendor["initShapes"][number]["match"] }): string {
  const m = shape.match;
  if (m !== undefined && (m.kind === "call" || m.kind === "new")) {
    const p = m.exportPaths[0] ?? m.globalPaths[0];
    const last = p?.[p.length - 1];
    if (last !== undefined) return m.kind === "new" ? `new ${last}(...)` : `${last}(...)`;
  }
  if (m !== undefined && m.kind === "jsx" && m.exportNames[0] !== undefined) return `<${m.exportNames[0]}>`;
  return "an integration";
}

// ---------------------------------------------------------------------------------------------
// Parts: code, default, dashboard

/** An unknown that is a value written in code, not an element the scan could not tie or recognise. */
function writtenExpression(v: ResolvedValue): boolean {
  return !(v.kind === "unknown" && (v.reason === "untied" || v.reason === "conditional" || v.reason === "no-init"));
}

/**
 * A written value whose run-time value the scan cannot see (an unresolved expression, a call, an
 * environment read): it may hold anything, the option left unset included. A literal, an object or
 * a list that a predicate cannot compare is a value written as it is, not one of these.
 */
function mayHoldAnything(v: ResolvedValue): boolean {
  return (v.kind === "unknown" && writtenExpression(v)) || v.kind === "call" || v.kind === "env";
}

/**
 * Whether the option is the value of a knowledge-base switch that stops the SDK or recording
 * (`sdkGates[].target.option`) for this kind of init.
 */
function isSwitchOption(ctx: Ctx, option: KbOption): boolean {
  return (ctx.vendor?.sdkGates ?? []).some((g) => "option" in g.target && g.target.option === option.id && g.target.shapeIds.includes(ctx.site.shapeId));
}

/**
 * `expressionIsCondition`: for a switch that stops the SDK or recording,
 * a value written as an expression is a run-time condition, not an unknown: the concern reads it as
 * the alternative where the switch does not stop anything (the gate itself shows the condition, as
 * for an expression `enabled`). Elements the scan could not tie or recognise stay unknown.
 */
function codePart(option: KbOption, read: PathRead, expressionIsCondition = false): Part | null {
  const status = readStatus(read);
  if (status === "unset") return null;
  if (status === "unknown") {
    // Nothing written where the option is read, and code the scan could not read (an unresolvable
    // spread, a config held in an expression) may or may not set it.
    const unsettledBlockers = read.blockers.some(writtenExpression);
    // One written under a key of the option's path (`telemetry: build(p)`) holds the option: a
    // finding that rests on what it may leave unset sits there (ruleLocation), as at a written value.
    const written = (read.keyed ?? []).filter((k) => writtenExpression(k.value));
    const keyed = new Map(written.map((k) => [k.value, k.keyAt] as const));
    // Every unread part is an entry of the object written at a key of the path (`telemetry: { ...x }`):
    // the object is written, only some of its entries are not read (Part.unsettled.inKey).
    const inKey = written.length > 0 && !written.some((k) => k.whole) && read.blockers.filter(writtenExpression).every((b) => keyed.has(b));
    return {
      state: "unknown",
      certainty: "unresolved",
      winner: "none",
      provenance: unresolvedProvenance(read.blockers, UNREAD_REASON, keyed, option.id),
      ...(unsettledBlockers ? { unsettled: { written: [], ...(written.some((k) => k.whole) ? { onPath: true as const } : {}), ...(inKey ? { inKey: true as const } : {}) } } : {}),
    };
  }
  const preds = option.risky;
  if (preds === undefined || preds.length === 0) {
    return { state: "unknown", certainty: "unresolved", winner: "none", provenance: codeProvenance(option.id, read.leaves) };
  }
  const results = read.leaves.map((l) => {
    const r = isRisky(preds, l);
    return r === null && expressionIsCondition && writtenExpression(l) ? true : r;
  });
  if (results.some((r) => r === true)) {
    // A risky value written before an unknown spread of its object: the spread may replace it,
    // so it is reported where it is written, at most "unresolved", naming the spread.
    const risky = read.leaves.filter((_, i) => results[i] === true);
    if (risky.every((l) => read.shadowed?.has(l) === true)) {
      const by = [...new Set(risky.flatMap((l) => read.shadowed?.get(l) ?? []))];
      const spreads = by.filter((b) => read.entries?.has(b) === true);
      const first = by.filter((b) => read.entries?.has(b) !== true);
      return { state: "exposed", certainty: "unresolved", winner: "code", provenance: [...codeProvenance(option.id, read.leaves), ...unresolvedProvenance(spreads, LATER_SPREAD_REASON), ...unresolvedProvenance(first, READ_FIRST_REASON)] };
    }
    return { state: "exposed", certainty: "code", winner: "code", provenance: codeProvenance(option.id, read.leaves) };
  }
  const open = read.leaves.filter((_, i) => results[i] === null);
  if (open.length > 0 || read.blockers.length > 0) {
    return {
      state: "unknown",
      certainty: "unresolved",
      winner: "none",
      provenance: [...unresolvedProvenance(open, "value could not be compared"), ...unresolvedProvenance(read.blockers, UNREAD_REASON)],
      // A written value a later spread or change may replace is replaced by another written value,
      // never left unset: only a value that may hold anything lets the default through.
      ...(open.some(mayHoldAnything) ? { unsettled: { written: read.leaves } } : {}),
    };
  }
  return { state: "protected", certainty: "code", winner: "code", provenance: codeProvenance(option.id, read.leaves) };
}

/**
 * The key an option's default is looked up by: the key of the integration whose config is the only
 * place this site can set it (KbLookupKey.integrations: a plugin whose defaults are in its own
 * package's numbers), else the site's.
 */
function optionKey(ctx: Ctx, option: KbOption): KbLookupKey | null {
  if (untakenIntegrationPackage(ctx, option) !== null) return null;
  const own = ctx.key.integrations;
  if (own === undefined) return ctx.key;
  const applicable = locatorsOf(option).filter((l) => readLocator(ctx.site, ctx.vendor, l) !== null);
  if (applicable.length === 0) return ctx.key;
  const keys = applicable.map((l) => (l.in === "init-config" && l.shapeId !== ctx.site.shapeId ? own[l.shapeId] : undefined));
  const first = keys[0];
  if (first === undefined || !keys.every((k) => k !== undefined && k.defaultsPackage === first.defaultsPackage && k.version?.version === first.version?.version)) return ctx.key;
  return first;
}

/**
 * The integration package an option lives in when this init cannot give its default (null: it can):
 * every locator of the option is the config of another shape, none of them is taken by this init,
 * and the integration among them comes only from a package of its own (KbPackage role
 * "integration", e.g. a replay plugin), whose defaults the knowledge base writes in that package's
 * version numbers. The init's key reads another package's numbers (or none), so no default of it
 * applies here: an analytics init with no replay plugin records nothing the plugin's defaults
 * describe (a replay attribute default on an init without the plugin).
 */
function untakenIntegrationPackage(ctx: Ctx, option: KbOption): string | null {
  const locs = locatorsOf(option);
  if (locs.length === 0 || ctx.vendor === null) return null;
  let pkg: string | null = null;
  for (const loc of locs) {
    if (loc.in !== "init-config" || loc.shapeId === ctx.site.shapeId) return null;
    if (readLocator(ctx.site, ctx.vendor, loc) !== null) return null;
    const shape = shapeById(ctx, loc.shapeId);
    const m = shape?.match;
    if (shape === null || m === undefined || (m.kind !== "call" && m.kind !== "new") || m.role !== "integration") continue;
    const npm = shape.importFrom.filter((f) => !f.startsWith("window."));
    const own = npm.filter((f) => ctx.vendor?.packages.some((p) => p.name === f && p.role === "integration") === true);
    if (npm.length === 0 || own.length !== npm.length) return null;
    pkg = own[0] as string;
  }
  return pkg;
}

function defaultPart(ctx: Ctx, option: KbOption): Part {
  const key = optionKey(ctx, option);
  if (key === null) {
    const pkg = untakenIntegrationPackage(ctx, option) ?? "";
    return {
      state: "unknown",
      certainty: "unresolved",
      winner: "none",
      provenance: [{ kind: "unresolved", location: ctx.site.location, text: option.id, reason: `its default belongs to ${pkg}, which this init does not visibly take` }],
      missing: true,
    };
  }
  const lookup = lookupDefault(ctx.kb, key, option.id);
  if (lookup.found === "none" || lookup.status === null || lookup.status === "unverified") {
    return {
      state: "unknown",
      certainty: "unresolved",
      winner: "none",
      provenance: [{ kind: "unresolved", location: ctx.site.location, text: option.id, reason: "no verified default for this version" }],
      missing: true,
    };
  }
  const provenance: ProvenanceEntry[] = [
    { kind: "kb-default", vendor: ctx.site.vendor, optionId: option.id, matched: lookup.matched ?? "", status: lookup.status, checked: lookup.checked, value: lookup.value },
  ];
  const kbDefault = option.defaults.find((d) => d.versions === lookup.matched);
  if (kbDefault?.appliesTo?.kind === "delivered-script") {
    provenance.push({ kind: "delivered-script", vendor: ctx.site.vendor, optionId: option.id, checked: kbDefault.appliesTo.checked });
  }
  // A default never counts as "code"; the cap from lookupDefault is the strongest it can be.
  const certainty: Certainty = lookup.certaintyCap === "code" ? "sdk-default" : lookup.certaintyCap;
  const winner: Winner = certainty === "sdk-default" ? "sdk-default" : "vendor-default";
  const preds = option.risky ?? [];
  const r = preds.length === 0 ? null : preds.some((p) => p.op === "unset") ? true : isRisky(preds, syntheticValue(lookup.value, ctx.site.location));
  if (r === null) return { state: "unknown", certainty: "unresolved", winner, provenance };
  return { state: r ? "exposed" : "protected", certainty, winner, provenance };
}

// ---------------------------------------------------------------------------------------------
// The project's values: declared in the configuration (ToolConfig.declared.dashboard) or fetched with
// --resolve-remote (ToolConfig.remote; absent when the feature is off).
//
// One path: a fetched setting is translated into the value the project's dashboard holds for an
// option (fetchedValue), and from there it is read exactly as a declared value is (projectValue):
// dashboardPart, the rule of the option, the caps for code the scan cannot read, recording off. Only
// the certainty label ("remote" for "code") and the provenance (the time and the URL, key masked)
// differ, so whatever caps a declared value caps a fetched one.

/** One value the project's dashboard holds for an option, as declared or as fetched. */
interface ProjectValue {
  value: unknown;
  /** "code" for a declared value (counted as strong as code), "remote" for a fetched one. */
  certainty: "code" | "remote";
  provenance: ProvenanceEntry[];
}

/** Whether this setup's SDK version reads the project's settings as a row from `since` says. */
function readsFrom(ctx: Ctx, since: string): boolean {
  return keyReadsFrom(ctx.key, since);
}

function keyReadsFrom(key: KbLookupKey, since: string): boolean {
  // A script delivered without a version (a snippet, a CDN's latest) runs the latest SDK.
  const unversioned = key.delivery === "snippet" || key.delivery === "cdn-latest" || key.delivery === "loader-script" || key.version?.source.kind === "latest";
  if (unversioned) return true;
  const version = key.version?.version ?? null;
  return version !== null && parseVersion(version) !== null && compareVersions(version, since) >= 0;
}

/** Whether this setup's SDK version is known, and older than `since` (unknown: not known to be older). */
function knownOlderThan(ctx: Ctx, since: string): boolean {
  return keyKnownOlderThan(ctx.key, since);
}

function keyKnownOlderThan(key: KbLookupKey, since: string): boolean {
  if (keyReadsFrom(key, since)) return false;
  const version = key.version?.version ?? null;
  return version !== null && parseVersion(version) !== null;
}

/**
 * A sample rate written in code as this setup's SDK reads it, for a code-wins-per-field row the SDK
 * validates (`valid`): the number it takes (text read with parseFloat, asRate), or null where it takes
 * nothing from code (a version known older than the row's `since` reads the project's rate alone, and a
 * value outside `valid` is discarded for the project's, as null and undefined are: fallsThrough).
 * Undefined: no such row, or a value the scan cannot read (it is said as it is written).
 */
export function writtenRateAsRead(key: KbLookupKey, option: KbOption, value: ResolvedValue): number | null | undefined {
  const combine = option.dashboard.combine;
  if (combine?.kind !== "code-wins-per-field" || combine.valid === undefined) return undefined;
  if (keyKnownOlderThan(key, combine.since) || fallsThrough(value, combine)) return null;
  if (value.kind !== "literal") return undefined;
  const n = asRate(value.value);
  return typeof n === "number" ? n : undefined;
}

/** The vendor's project switch for recording (the remote-toggle row), if it has one. */
function recordingSwitch(ctx: Ctx): KbOption | undefined {
  return ctx.vendor?.options.find((o) => o.dashboard.combine?.kind === "remote-toggle");
}

/** The version from which a row's project value is read: an `off` row wherever the switch is read. */
function readSince(ctx: Ctx, combine: KbCombine): string {
  if (combine.off === undefined) return combine.since;
  return recordingSwitch(ctx)?.dashboard.combine?.since ?? combine.since;
}

function remoteField(sessionRecording: Readonly<Record<string, unknown>>, field: string): unknown {
  const path = field.split(".");
  if (path[0] !== "sessionRecording") return undefined;
  let v: unknown = sessionRecording;
  for (const k of path.slice(1)) {
    if (v === null || typeof v !== "object" || Array.isArray(v)) return undefined;
    v = (v as Record<string, unknown>)[k];
  }
  return v;
}

/**
 * A rate given as text read as the SDK reads it: posthog-js `_validateSampleRate` takes a number as it is
 * and text with parseFloat (1.457.1 session-recording.js:282; 1.357.0 :148), and before 1.357.0 reads the
 * project's rate with parseFloat (1.356.2 session-recording.js:153), so "0x1" is 0 and "0.5 of all" 0.5.
 * Text parseFloat cannot read (NaN) stays as it is; anything else as it is.
 */
function asRate(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const n = Number.parseFloat(value);
  return Number.isNaN(n) ? value : n;
}

/**
 * The values a passThrough row's code writes null or undefined (KbCombine.passThrough): read as unset
 * (withFallThrough), they leave the option to the project, and where the project has no value for it
 * either they may reach the recorder as written. Empty: none, or no such row.
 */
function passingThrough(ctx: Ctx, option: KbOption): readonly ResolvedValue[] {
  if (option.dashboard.combine?.passThrough === undefined) return [];
  return (readOption(ctx, option).fellThrough ?? []).filter((v) => v.kind === "undefined" || (v.kind === "literal" && v.value === null));
}

/**
 * Whether the SDK builds the object a passThrough row's group is read from, where the row's own field is
 * left unset by the code and absent from the project's settings (posthog-js 1.457.1
 * lazy-loaded-session-recorder.js:628-651: `_masking` is undefined unless some field's `client ?? server`
 * is other than undefined). "yes": another row under the group, read by this version, is written in code
 * on every path with a value that does not fall through, or (with the fetched `answer`) is present in the
 * project's settings; "maybe": one may be (written on some path, or code the scan cannot read); else "no".
 * A declared value says what the SDK acts on, not whether the project sends the field: not read here.
 */
function groupBuilt(ctx: Ctx, option: KbOption, group: string, answer: Readonly<Record<string, unknown>> | null): "yes" | "maybe" | "no" {
  let maybe = false;
  for (const o of ctx.vendor?.options ?? []) {
    const c = o.dashboard.combine;
    if (o.id === option.id || c?.kind !== "code-wins-per-field" || !c.field.startsWith(`${group}.`) || !readsFrom(ctx, c.since)) continue;
    if (answer !== null && remoteField(answer, c.field) !== undefined) return "yes";
    const read = readOption(ctx, o);
    if (read.leaves.length > 0 && read.blockers.length === 0 && !read.partlyUnset && read.leaves.every(definite)) return "yes";
    if (read.leaves.length > 0 || read.blockers.length > 0) maybe = true;
  }
  return maybe ? "maybe" : "no";
}

/**
 * The value the fetched settings give the project's dashboard for this option at this setup, or null:
 * not fetched, no combine row, a version that does not read the field this way, or nothing the
 * response says for it (recording off says only the switch). The switch takes the option's own value
 * that means on or off (by its risky predicates); a field absent or null takes the row's `absent`
 * value, and "sdk-default" the verified default of this version (none: nothing). A passThrough row's
 * field absent where the code writes null or undefined takes `built` where the SDK builds the group's
 * object and `acts` (the written value as the recorder takes it) where it does not (groupBuilt; "maybe":
 * nothing). Never more than a translation: what the value does is decided where declared values are
 * (dashboardPart).
 */
function fetchedValue(ctx: Ctx, option: KbOption): ProjectValue | null {
  const combine = option.dashboard.combine;
  if (combine === undefined) return null;
  const r = ctx.config.remote?.sites[ctx.site.id];
  if (r === undefined || !r.fetched || !readsFrom(ctx, readSince(ctx, combine))) return null;
  const limits = recordingLimits(ctx, r.sessionRecording);
  const base = { kind: "remote" as const, vendor: ctx.site.vendor, optionId: option.id, field: combine.field, fetchedAt: r.fetchedAt, url: r.url, ...(limits.length === 0 ? {} : { limits }) };
  const origin = { at: ctx.site.location, via: [] };
  if (combine.kind === "remote-toggle") {
    const on = r.sessionRecording !== false;
    const value = [true, false].find((v) => isRisky(option.risky ?? [], { kind: "literal", value: v, origin }) === on);
    if (value === undefined) return null;
    return { value, certainty: "remote", provenance: [{ ...base, value: on, ...(on ? {} : { recordingOff: true as const }) }] };
  }
  if (r.sessionRecording === false) return null;
  const given = remoteField(r.sessionRecording, combine.field);
  // KbCombine.passThrough: the field absent and the code's null or undefined left for the project.
  const pass = combine.passThrough;
  if (given === undefined && pass !== undefined && passingThrough(ctx, option).length > 0) {
    const built = groupBuilt(ctx, option, pass.group, r.sessionRecording);
    if (built === "maybe") return null;
    return { value: built === "yes" ? pass.built : pass.acts, certainty: "remote", provenance: [{ ...base }] };
  }
  let value: unknown = given;
  if (given === undefined || given === null) {
    if (combine.absent === "sdk-default") {
      const key = optionKey(ctx, option);
      const lookup = key === null ? null : lookupDefault(ctx.kb, key, option.id);
      // Only a default verified for this version (not one capped lower: a newer version, a delivered script).
      if (lookup === null || lookup.found === "none" || lookup.status === null || lookup.status === "unverified" || lookup.certaintyCap !== "sdk-default") return null;
      value = lookup.value;
    } else if (combine.absent === undefined) return null;
    else value = combine.absent;
  }
  // Only a rate is read with parseFloat (the rows the SDK validates as a number, or whose value turns recording off).
  if (combine.valid !== undefined || combine.off !== undefined) value = asRate(value);
  const off = combine.off !== undefined && value === combine.off ? { recordingOff: true as const } : {};
  return { value, certainty: "remote", provenance: [given === undefined ? { ...base, ...off } : { ...base, value: given, ...off }] };
}

/** The project's value of the option: declared, else fetched; null when neither says. */
function projectValue(ctx: Ctx, option: KbOption): ProjectValue | null {
  const declared = ctx.config.declared.dashboard[ctx.site.vendor]?.[option.id];
  if (declared === undefined) return fetchedValue(ctx, option);
  return {
    value: parseDeclared(declared.value),
    certainty: "code",
    provenance: [{ kind: "declared", configFile: ctx.config.file ?? "", line: declared.line, key: `declared.dashboard.${ctx.site.vendor}.${option.id}` }],
  };
}

/**
 * Every option's value the fetched settings give this setup, as they would be written in
 * `declared.dashboard` (the property test of the one path compares the two).
 */
export function fetchedDashboardValues(site: InitSite, key: KbLookupKey, kb: KnowledgeBase, config: ToolConfig): Record<string, unknown> {
  const ctx = context(site, key, kb, { ...config, declared: { ...config.declared, dashboard: {} } }, NO_METHODS, null);
  const out: Record<string, unknown> = {};
  for (const o of ctx.vendor?.options ?? []) {
    const v = fetchedValue(ctx, o);
    if (v !== null) out[o.id] = v.value;
  }
  return out;
}

/**
 * The sample rate this setup's SDK acts on, as the rows with `off` give it: the code's own value
 * where it wins (from the row's `since`, written and read), else the project's. Null: neither says;
 * "unknown": the code may hold a rate the scan cannot read.
 */
function effectiveRate(ctx: Ctx, option: KbOption, combine: KbCombine): { value: unknown; provenance: ProvenanceEntry[] } | "unknown" | null {
  if (readsFrom(ctx, combine.since)) {
    const read = readOption(ctx, option);
    const status = readStatus(read);
    if (status === "unknown") return "unknown";
    if (status !== "unset") {
      const values = read.leaves.map((l) => (l.kind === "literal" ? asRate(l.value) : undefined));
      const first = values[0];
      if (first === undefined || values.some((v) => v !== first)) return "unknown";
      return { value: first, provenance: codeProvenance(option.id, read.leaves) };
    }
  }
  const project = projectValue(ctx, option);
  return project === null ? null : { value: asRate(project.value), provenance: project.provenance };
}

/**
 * Recording off in the project, declared or fetched: the switch says off, or the sample rate the SDK
 * acts on is the row's `off` value (0). Only where the project says something about recording (a
 * value for the switch or the rate): code alone decides nothing here. "unknown": the project's rate
 * is off but the code may hold a rate the scan cannot read. Never raises: decideReplay lowers.
 */
function projectRecordingOff(ctx: Ctx): { off: boolean; provenance: ProvenanceEntry[] } | null {
  const toggle = recordingSwitch(ctx);
  const switchValue = toggle === undefined ? null : projectValue(ctx, toggle);
  if (toggle !== undefined && switchValue !== null && isRisky(toggle.risky ?? [], syntheticValue(switchValue.value, ctx.site.location)) === false) {
    return { off: true, provenance: switchValue.provenance };
  }
  for (const option of ctx.vendor?.options ?? []) {
    const combine = option.dashboard.combine;
    if (combine?.off === undefined) continue;
    const own = projectValue(ctx, option);
    if (switchValue === null && own === null) continue;
    const rate = effectiveRate(ctx, option, combine);
    if (rate === "unknown") {
      if (own !== null && asRate(own.value) === combine.off) return { off: false, provenance: [...own.provenance, { kind: "unresolved", location: ctx.site.location, text: option.id, reason: "the code may set a sample rate the scan cannot read, and it wins over the project's 0" }] };
      continue;
    }
    if (rate !== null && rate.value === combine.off) return { off: true, provenance: rate.provenance };
  }
  return null;
}

/**
 * Where the project turns recording off, the code's own evidence that it is off, or null. The SDK
 * keeps recording off when code turns it off, whatever the project says (posthog-js 1.457.1
 * `session-recording.js:151-153`: recording needs the project's switch and the code's alike; the
 * code's rate wins from 1.357.0, `:300`), so this is what the decision rests on and how it is said
 * ("appears off in code"), never "the project can turn it on with no change to the code". Used only
 * where the project's value already turns recording off: the decision is the same either way
 * (recording off, the findings capped); only its evidence differs. In order: what the scan decides
 * with no project value at all (an off switch in the init that nothing lifts, no recorder set up);
 * the switch written off on every path, in the init or a call tied to it; the code's sample rate of
 * 0 the SDK acts on. Only where nothing else in code may turn recording on again.
 */
function codeRecordingOff(ctx: Ctx): ProvenanceEntry[] | null {
  const { remote: _fetched, ...config } = ctx.config;
  const codeOnly = decideReplay({ ...ctx, config: { ...config, declared: { ...config.declared, dashboard: {} } } });
  if (codeOnly.replay === "impossible") return codeOnly.provenance;
  const toggle = recordingSwitch(ctx);
  const since = toggle?.dashboard.combine?.since;
  if (toggle !== undefined && since !== undefined && readsFrom(ctx, since) && nothingLiftsRecording(ctx, toggle)) {
    const read = readOption(ctx, toggle);
    const off = read.leaves.length > 0 && read.blockers.length === 0 && read.leaves.every((l) => l.kind === "literal" && isRisky(toggle.risky ?? [], l) === false);
    if (off && (!read.partlyUnset || laterCallWritesAll(ctx, toggle))) return codeProvenance(toggle.id, read.leaves);
  }
  for (const option of ctx.vendor?.options ?? []) {
    const combine = option.dashboard.combine;
    if (combine?.off === undefined || !readsFrom(ctx, combine.since) || !nothingLiftsRecording(ctx, option)) continue;
    const read = readOption(ctx, option);
    if (read.leaves.length === 0 || read.blockers.length > 0 || read.partlyUnset) continue;
    if (read.leaves.every((l) => l.kind === "literal" && asRate(l.value) === combine.off)) return codeProvenance(option.id, read.leaves);
  }
  return null;
}

/**
 * A call tied to the init writes the option on every path (`set_config({ disable_session_recording:
 * true })`): it runs after the init each time the init runs, so what it writes holds from then on.
 */
function laterCallWritesAll(ctx: Ctx, option: KbOption): boolean {
  return locatorsOf(option).some((loc) => {
    if (loc.in !== "later-call") return false;
    const r = readLocator(ctx.site, ctx.vendor, loc, locatorVersion(optionKey(ctx, option) ?? ctx.key));
    return r !== null && r.place === "later-call" && r.presence !== true && r.read.leaves.length > 0 && r.read.blockers.length === 0 && !r.read.partlyUnset;
  });
}

/**
 * Nothing in the code may turn recording on again: no call or option that lifts the recording
 * switch's gates is, or may be, in the code read (posthog-js `startSessionRecording`). A later call
 * that writes `option` itself is not counted: what it writes is in the option's read.
 */
function nothingLiftsRecording(ctx: Ctx, option: KbOption): boolean {
  const toggle = recordingSwitch(ctx);
  const own = new Set(locatorsOf(option).flatMap((l) => (l.in === "later-call" ? [l.method] : [])));
  for (const gate of gatesFor(ctx, "replay")) {
    if (toggle === undefined || !("option" in gate.target) || gate.target.option !== toggle.id) continue;
    for (const lift of gate.liftedBy ?? []) if (!("laterCall" in lift && own.has(lift.laterCall)) && liftState(ctx, lift) !== "no") return false;
  }
  return true;
}

/**
 * How the fetched settings limit which sessions record, named with a finding they raise, never a
 * change of its certainty (any recorded session carries what the finding says). The sample rate is
 * the one the SDK acts on (the code's where it wins); 0 is recording off, not a limit.
 */
function recordingLimits(ctx: Ctx, sr: false | Readonly<Record<string, unknown>>): string[] {
  if (sr === false) return [];
  const out: string[] = [];
  const rateOption = ctx.vendor?.options.find((o) => o.dashboard.combine?.off !== undefined);
  const combine = rateOption?.dashboard.combine;
  let rate: unknown = sr["sampleRate"];
  if (rateOption !== undefined && combine !== undefined && readsFrom(ctx, combine.since)) {
    const read = readOption(ctx, rateOption);
    if (readStatus(read) === "unknown") rate = undefined;
    else if (readStatus(read) !== "unset") rate = read.leaves.length === 1 && read.leaves[0]?.kind === "literal" ? read.leaves[0].value : undefined;
  }
  const n = asRate(rate);
  if (typeof n === "number" && Number.isFinite(n) && n > 0 && n < 1) out.push(`a sample rate of ${n}`);
  const flag = sr["linkedFlag"];
  if ((typeof flag === "string" && flag !== "") || (flag !== null && typeof flag === "object")) out.push("a linked feature flag");
  const listed = (k: string): boolean => Array.isArray(sr[k]) && (sr[k] as unknown[]).length > 0;
  if (listed("urlTriggers")) out.push("URL triggers");
  if (listed("eventTriggers")) out.push("event triggers");
  if (listed("triggerGroups")) out.push("trigger groups");
  const min = sr["minimumDurationMilliseconds"];
  if (typeof min === "number" && min > 0) out.push(`a minimum duration of ${min} ms`);
  return out;
}

function dashboardPart(ctx: Ctx, option: KbOption): Part {
  const project = projectValue(ctx, option);
  if (project === null) {
    const provenance: ProvenanceEntry[] = [{ kind: "dashboard", vendor: ctx.site.vendor, optionId: option.id }];
    // KbCombine.passThrough: the code's null or undefined reaches the recorder as written unless the
    // project's settings carry a value of the group (or code the scan reads builds it): what it does
    // (`acts`) stays in effect until the project changes it, at "dashboard" (it never fails CI).
    const pass = option.dashboard.combine?.passThrough;
    if (pass !== undefined && passingThrough(ctx, option).length > 0 && groupBuilt(ctx, option, pass.group, null) !== "yes" && isRisky(option.risky ?? [], syntheticValue(pass.acts, ctx.site.location)) === true) {
      return { state: "exposed", certainty: "dashboard", winner: "dashboard", provenance };
    }
    return { state: "dashboard-dependent", certainty: "dashboard", winner: "dashboard", provenance };
  }
  const preds = option.risky ?? [];
  const r = preds.length === 0 ? null : isRisky(preds, syntheticValue(project.value, ctx.site.location));
  if (r === null) return { state: "unknown", certainty: "unresolved", winner: "declared", provenance: project.provenance };
  // A project value, declared or fetched, counts as strong as code.
  return { state: r ? "exposed" : "protected", certainty: project.certainty, winner: "declared", provenance: project.provenance };
}

/** Alternatives: exposed if any is (by its strongest evidence), else unknown, else dashboard-dependent, else protected. */
function combine<T extends Part>(parts: readonly T[]): { part: Part; decider: T } {
  const rank = (c: Certainty): number => CERTAINTY_ORDER.indexOf(c);
  const provenance = parts.flatMap((p) => p.provenance);
  const pick = (state: SettingState, strongest: boolean): T | undefined => {
    const ofState = parts.filter((p) => p.state === state);
    return [...ofState].sort((a, b) => (strongest ? rank(a.certainty) - rank(b.certainty) : rank(b.certainty) - rank(a.certainty)))[0];
  };
  const decider = pick("exposed", true) ?? pick("unknown", true) ?? pick("dashboard-dependent", true) ?? pick("protected", false);
  if (decider === undefined) throw new Error("combine needs at least one part");
  return { part: { state: decider.state, certainty: decider.certainty, winner: decider.winner, provenance }, decider };
}

function withProvenance(part: Part, extra: readonly ProvenanceEntry[]): Part {
  return { ...part, provenance: [...part.provenance, ...extra] };
}

/** The option's rule; an option the dashboard can set but whose rule is not recorded is treated as dashboard-wins. */
function ruleOf(option: KbOption): DecidedByKind | null {
  if (option.dashboard.rule !== undefined) return option.dashboard.rule.kind;
  return option.dashboard.canSet ? null : "code-only";
}

/**
 * dashboard-wins-if on a condition the dashboard holds (the named option is itself dashboard-only:
 * Statsig's privacy settings, which replace the rrweb masking options unless at their default). Code
 * cannot show it, so undeclared it may hold ("set": the dashboard may carry the field); a declared
 * value decides it by the condition's own risky predicates (risky: it holds; not risky: code decides).
 */
function dashboardCondition(ctx: Ctx, ifOption: KbOption): "set" | "unset" | "unknown" {
  const d = dashboardPart(ctx, ifOption);
  if (d.state === "exposed" || d.state === "dashboard-dependent") return "set";
  return d.state === "protected" ? "unset" : "unknown";
}

/** An option that is only the presence of a later call (e.g. a call that starts recording). */
function presenceOnly(option: KbOption): boolean {
  const locs = locatorsOf(option);
  return locs.length > 0 && locs.every((l) => l.in === "later-call" && ((l.property.length === 0 && l.value !== true) || l.argIndex === null));
}

/**
 * Accessors that return an integration instance from a client (`getClient()?.getIntegrationByName(
 * "Replay")?.start()`). Watched by name only to keep an absence open; a name never decides anything.
 */
export const INTEGRATION_ACCESSORS: readonly string[] = ["getIntegration", "getIntegrationById", "getIntegrationByName"];

/**
 * The names through which a call of a presence-only option can be made without being tied to the
 * init: the method itself, the accessor a dotted method starts with (`getReplay`), or, for a method
 * on an integration instance, the accessors that hand out such an instance. A method that is a
 * command of the vendor's global function (KbVendor.commands: `twq('set', 'autoAdvancedMatching',
 * ...)` read as `set.autoAdvancedMatching`) is watched as a call of that global with the command's
 * first argument (commandWatchName), never as the bare word: `set` is any code's word
 * (`new Map().set(...)`), and the command is written as a string, never as a name.
 */
export function absenceWatchNames(option: KbOption, vendor: KbVendor | null = null): string[] {
  const out = new Set<string>();
  for (const l of locatorsOf(option)) {
    if (l.in !== "later-call") continue;
    if (l.onShapes !== undefined) {
      for (const n of INTEGRATION_ACCESSORS) out.add(n);
      continue;
    }
    const words = l.method.split(".");
    const commands = (vendor?.commands ?? []).filter((c) => c.global?.length === 1 && (c.at ?? 0) === 0 && c.args.length > 0 && c.args.every((w, i) => words[i] === w));
    // A queued command is watched as a push of its first word on the queue's path; a command that is
    // the vendor's method (asMethod) is also called as that method, so its bare name is watched too.
    for (const c of commands) out.add(commandWatchName(c.queue === undefined ? (c.global?.[0] as string) : `${c.queue.path.join(".")}.push`, c.args[0] as string));
    if (commands.length === 0 || commands.some((c) => c.asMethod === true)) out.add(words[0] ?? l.method);
  }
  return [...out].sort();
}

/**
 * The watched name of a command call: the global function called with the command's first argument
 * as a string (`twq('set')`). The pipeline's mention reader matches it as such a call (any later
 * arguments), never as a word.
 */
export function commandWatchName(global: string, first: string): string {
  return `${global}('${first}')`;
}

/**
 * No such call is tied to the init. Reached only when the read is closed: a watched name mentioned
 * in the files read and not tied to a recognised call makes the read "unknown" first (readOption),
 * so the absence is never concluded then. The absent call is read as an absent value
 * (`undefined`), never as a stand-in literal. An absence is never proven (a call can come from code
 * the scan cannot tie), so it is at most "unresolved", and its provenance says it is an absence.
 */
function absentCall(ctx: Ctx, option: KbOption): Part | null {
  const preds = option.risky ?? [];
  if (preds.length === 0) return null;
  const r = isRisky(preds, { kind: "undefined", origin: { at: ctx.site.location, via: [] } });
  if (r === null) return null;
  return { state: r ? "exposed" : "protected", certainty: "unresolved", winner: "code", provenance: [{ kind: "code", optionId: option.id, location: ctx.site.location, via: [], absent: true }] };
}

/**
 * The version-range class (refined 2026-11-26): an option written in code has its effect only where
 * the knowledge base verified the option. A written value keeps its certainty on a version newer
 * than the last checked one within a checked major (semver: removing an option is a breaking
 * change); it is at most "unresolved" on a version older than the option's first verified version
 * (the option may not exist there) and on a major none of its checked versions has. Rows not keyed
 * by a package version and an unknown version never cap. An unversioned delivery never caps either:
 * the vendor serves its latest script, read as the latest checked version (a checked major), so a
 * written value keeps its certainty there and only its defaults are at most "vendor-default" (the
 * knowledge-base lookup). A component that loads the vendor's versionless script (InitSite.loadsScript)
 * is such a delivery, as a snippet is (parent's correction of its R3 ruling, part 2, 2026-12-01).
 */
function outsideVerifiedRange(ctx: Ctx, option: KbOption): string | null {
  const key = optionKey(ctx, option);
  const pkg = key?.defaultsPackage ?? null;
  const ownLine = key?.ownLine === true;
  const rows = option.defaults.filter((r) => r.appliesTo?.kind === "semver" && rowOfPackage(r, pkg, ownLine));
  if (rows.length === 0) return null;
  const version = classVersion(ctx, option);
  const parsed = version === null ? null : parseVersion(version);
  if (version === null || parsed === null) return null;
  const absent = absentRowReason(option, version, pkg, ownLine);
  if (absent !== null) return absent;
  // A row that says the option does not exist there is no evidence of where it acts.
  const verified = rows.filter((r) => r.status !== "unverified" && r.absent !== true);
  if (verified.length === 0) return `the knowledge base has not verified ${option.id} on any version`;
  // The first verified version: the lowest lower bound of the verified ranges (none when one is open below).
  let first: string | null = null;
  let openBelow = false;
  for (const r of verified) {
    const range = r.appliesTo?.kind === "semver" ? r.appliesTo.range : "";
    for (const alt of range.split("||")) {
      const lows = alt
        .trim()
        .split(/\s+/)
        .filter((c) => c !== "" && !c.startsWith("<"))
        .map((c) => c.replace(/^(?:>=|>|=)/, ""))
        .filter((v) => parseVersion(v) !== null);
      if (lows.length === 0) {
        openBelow = true;
        continue;
      }
      const low = lows.sort(compareVersions)[lows.length - 1] as string;
      if (first === null || compareVersions(low, first) < 0) first = low;
    }
  }
  if (!openBelow && first !== null && compareVersions(version, first) < 0) {
    return `${option.id} was first verified on ${first}; this init uses ${version}`;
  }
  const majors = new Set(verified.flatMap((r) => r.checkedVersions.map((v) => parseVersion(v)?.major).filter((m): m is number => m !== undefined)));
  if (majors.size > 0 && !majors.has(parsed.major)) {
    return `${option.id} was checked on major ${[...majors].sort((a, b) => a - b).join(", ")} only; this init uses ${version}`;
  }
  return null;
}

/** The init's package version as the version-range class reads it (null: unknown or unversioned delivery). */
function classVersion(ctx: Ctx, option: KbOption): string | null {
  const key = optionKey(ctx, option);
  if (key === null) return null;
  // On its own version line the version is read only against the rows that name the package
  // (rowOfPackage); locatorVersion keeps it from every other row.
  return key.ownLine === true ? (key.version?.version ?? null) : locatorVersion(key);
}

/** Why the option has no effect at this version: a verified row marks it absent or ignored there (KbDefault.absent). */
function absentRowReason(option: KbOption, version: string, pkg: string | null, ownLine = false): string | null {
  const row = option.defaults.find((r) => r.absent === true && r.status !== "unverified" && r.appliesTo?.kind === "semver" && rowOfPackage(r, pkg, ownLine) && satisfies(version, r.appliesTo.range) === true);
  return row === undefined ? null : `the knowledge base records that ${option.id} does not exist or is ignored in ${row.versions}; this init uses ${version}`;
}

/** A written value outside the option's verified versions: kept as written, at most "unresolved". */
function capOutsideRange(ctx: Ctx, option: KbOption, part: Part | null, read: PathRead): Part | null {
  if (part === null || read.leaves.length === 0) return part;
  // A call whose presence is the option (a start call) is no written value: only a row that says
  // the call does nothing in this version caps it (the class itself reads values).
  const version = presenceOnly(option) ? classVersion(ctx, option) : null;
  const why = presenceOnly(option) ? (version === null ? null : absentRowReason(option, version, optionKey(ctx, option)?.defaultsPackage ?? null, optionKey(ctx, option)?.ownLine === true)) : outsideVerifiedRange(ctx, option);
  if (why === null) return part;
  const at = read.leaves[0]?.origin.at ?? ctx.site.location;
  return {
    ...part,
    certainty: weakest(part.certainty, "unresolved"),
    provenance: [...part.provenance, { kind: "unresolved", location: at, text: option.id, reason: `the value is written for a version the knowledge base did not verify: ${why}` }],
  };
}

/**
 * An option that is a switch whose "on" is risky (its risky predicates hold for true and not for
 * false), and not one that only activates others, stops the SDK (a gate reads it) or is a call.
 */
/**
 * A switch exactly one of whose two values is risky: on (`sendDefaultPii`) or off (a masking switch,
 * `maskAllText`). Not an option that only activates others, a call whose presence is the value, or a
 * switch that stops the SDK or recording (the gates read it).
 */
function riskyOneWay(ctx: Ctx, option: KbOption): boolean {
  const preds = option.risky;
  if (preds === undefined || preds.length === 0 || option.activatesOnly === true || presenceOnly(option) || isSwitchOption(ctx, option)) return false;
  const origin = { at: ctx.site.location, via: [] };
  const on = isRisky(preds, { kind: "literal", value: true, origin });
  const off = isRisky(preds, { kind: "literal", value: false, origin });
  return (on === true && off === false) || (on === false && off === true);
}

/**
 * One option under its decided-by rule. `unreadAsUnset`: code the scan could not read, with nothing
 * written for the option (unreadOnly), is taken as leaving it unset, so the option is what its default
 * (or the dashboard) makes it: what the defaults do (underActivation, IN6's (a)).
 */
function evalOption(ctx: Ctx, option: KbOption, unreadAsUnset = false): OptionEval {
  const rule = ruleOf(option);
  const read = readOption(ctx, option);
  const own = capOutsideRange(ctx, option, codePart(option, read, isSwitchOption(ctx, option)), read);
  const direct = unreadAsUnset && unreadOnly(own) ? null : own;
  const code = direct ?? (presenceOnly(option) ? absentCall(ctx, option) : null);
  // A call that is absent is not an alternative that leaves the option unset.
  const partlyUnset = direct !== null && read.partlyUnset;
  // U2-UNKNOWNVALUE: a value written in code that could not be settled never protects and never
  // hides what holds when it leaves the option unset: where that alternative exposes, the setting is
  // exposed at most "unresolved", naming what could not be settled (as a written value before an
  // unknown spread already is). Otherwise the code part stands as it was.
  const unsettled = (unset: Part): Part | null => {
    // The per-file reading cannot see other files, so what it cannot read there is no evidence: the
    // cross-file reading reports it (it may add findings, never remove one).
    if (ctx.floor || code === null || code.unsettled === undefined) return null;
    const written = codeProvenance(option.id, code.unsettled.written);
    if (unset.state !== "exposed") {
      // A switch one of whose values is risky (on for `sendDefaultPii`, off for a masking switch),
      // written as a value the scan cannot settle (writtenUnsettled), may hold the risky value when the
      // code runs: exposed at most "unresolved", at the written value or the key it is written under,
      // whatever the option left unset would do (CK9b's record item, ruled). Read through, it stays
      // "could not tell" (seenThrough).
      if (!writtenUnsettled(code.unsettled) || !riskyOneWay(ctx, option)) return null;
      return { state: "exposed", certainty: "unresolved", winner: "code", provenance: [...written, ...code.provenance], seenThrough: true };
    }
    // Nothing written at the option: the risky default stands unless the code the scan could not read
    // changes it, so the setting is also named under "could not tell" (unreadDefault).
    const unread = code.unsettled.written.length === 0 ? { unreadDefault: true as const } : {};
    return { state: "exposed", certainty: weakest(unset.certainty, "unresolved"), winner: unset.winner, provenance: [...written, ...code.provenance, ...unset.provenance], seenThrough: true, ...unread };
  };
  // Code, else the SDK default (an alternative that leaves the option unset also takes the default).
  const base = (): Part => {
    if (code === null) return defaultPart(ctx, option);
    if (code.state === "protected" && partlyUnset) return combine([code, defaultPart(ctx, option)]).part;
    if (code.unsettled !== undefined) return unsettled(defaultPart(ctx, option)) ?? code;
    return code;
  };
  // Nothing written, nothing declared: a verified default that is risky stays in effect until someone
  // changes it in the dashboard, so the state is "exposed" at "dashboard" (it never fails CI). Only
  // when no verified default says risky does the option stay "dashboard-dependent". Null: no such default.
  const riskyDefaultUnderDashboard = (dash: Part): Part | null => {
    if (dash.state !== "dashboard-dependent") return null;
    const def = defaultPart(ctx, option);
    if (def.state !== "exposed") return null;
    return { state: "exposed", certainty: weakest(def.certainty, "dashboard"), winner: "dashboard", provenance: [...def.provenance, ...dash.provenance] };
  };
  // Code, else the dashboard. A project value (declared or fetched) holds only where the code leaves the
  // option unset: where code the scan cannot read may set it (an unread spread, a later call with an
  // unread argument, one in a callback), what the project value gives is at most "unresolved".
  const codeOrDashboard = (): Part => {
    const dash = dashboardPart(ctx, option);
    const given = riskyDefaultUnderDashboard(dash) ?? dash;
    const unset = code !== null && code.state === "unknown" && given.winner === "declared" ? { ...given, certainty: weakest(given.certainty, "unresolved") } : given;
    if (code === null) return unset;
    if (code.state !== "exposed" && partlyUnset) return combine([code, unset]).part;
    if (code.unsettled !== undefined) return unsettled(unset) ?? code;
    return code;
  };
  // The dashboard, which may override whatever code says.
  const dashboardWins = (): Part => {
    const dash = dashboardPart(ctx, option);
    if (code === null) return riskyDefaultUnderDashboard(dash) ?? withProvenance(dash, defaultPart(ctx, option).provenance);
    return withProvenance(dash, code.provenance);
  };
  // A risky value written in code while a dashboard setting may override it (dashboard-wins-if with
  // its option set, nothing declared): the written value is what runs unless the dashboard carries
  // this field, so it stays exposed on its own line at no more than "dashboard" (a gate lowers
  // certainty, it never hides). Null: nothing risky is written, or the dashboard value is declared.
  const writtenRiskyUnderDashboard = (): Part | null => {
    if (code === null || code.state !== "exposed") return null;
    const dash = dashboardPart(ctx, option);
    if (dash.state !== "dashboard-dependent") return null;
    return { state: "exposed", certainty: weakest(code.certainty, "dashboard"), winner: code.winner, provenance: [...code.provenance, ...dash.provenance] };
  };
  let part: Part;
  switch (rule) {
    case "code-only":
      part = base();
      break;
    case "code-wins":
    case "either-enables":
      part = codeOrDashboard();
      break;
    case "dashboard-wins":
    case null:
      part = dashboardWins();
      break;
    case "dashboard-wins-if": {
      const ifId = option.dashboard.rule?.ifOption;
      const ifOption = ifId === undefined ? undefined : ctx.vendor?.options.find((o) => o.id === ifId);
      // A condition the dashboard holds (the named option is dashboard-only) is the dashboard's; otherwise
      // ifExposed: the switch's own reading (written value, else its default) decides, not its presence.
      const ifEval = ifOption === undefined || option.dashboard.rule?.ifExposed !== true ? null : evalOption(ctx, ifOption);
      const ifState = ifEval === null ? null : ifEval.seenThrough === true ? "unknown" : ifEval.state;
      const ifStatus =
        ifOption === undefined
          ? "unknown"
          : ruleOf(ifOption) === "dashboard-only"
            ? dashboardCondition(ctx, ifOption)
            : ifState === null
              ? readStatus(readOption(ctx, ifOption))
              : ifState === "exposed"
                ? "set"
                : ifState === "protected"
                  ? "unset"
                  : "unknown";
      if (ifStatus === "set") part = writtenRiskyUnderDashboard() ?? dashboardWins();
      else if (ifStatus === "unset") part = base();
      else {
        const b = base();
        part = b.state === "exposed" ? { ...b, certainty: weakest(b.certainty, "unresolved") } : { ...b, state: "unknown", certainty: "unresolved" };
      }
      break;
    }
    case "both-must-allow": {
      const b = base();
      if (b.state !== "exposed") {
        part = b;
        break;
      }
      const dash = dashboardPart(ctx, option);
      part = withProvenance(dash.state === "exposed" ? { ...dash, certainty: weakest(dash.certainty, b.certainty) } : dash, b.provenance);
      break;
    }
    case "most-restrictive": {
      const b = base();
      if (b.state !== "exposed") {
        part = b;
        break;
      }
      const dash = dashboardPart(ctx, option);
      part = withProvenance(dash.state === "exposed" ? { ...dash, certainty: weakest(dash.certainty, b.certainty) } : dash, b.provenance);
      break;
    }
    case "dashboard-only":
      part = dashboardPart(ctx, option);
      break;
  }
  // A value written that the SDK takes `?? the project's` (withFallThrough) decides nothing, and is
  // named where it is written: a finding on the option sits there.
  if (read.fellThrough !== undefined) part = withProvenance(part, codeProvenance(option.id, read.fellThrough));
  const { missing, unsettled: _unsettled, ...held } = part;
  const rest = underEnvironment(ctx, option, code, held);
  // KbOption.exposesOnly: a value that is not risky leaves the concern undecided; it never protects it.
  if (option.exposesOnly === true && rest.state === "protected") return { ...rest, state: "unknown", certainty: "unresolved", winner: "none", rule: rule ?? "dashboard-wins", weak: true };
  return {
    ...rest,
    rule: rule ?? "dashboard-wins",
    ...(missing === true && code === null && rest.state === "unknown" ? { weak: true as const } : {}),
    ...(writtenUnsettled(code?.unsettled) && rest.state === "unknown" ? { unsettledValue: true as const, unsettledAt: unsettledLocations(option, code) } : {}),
    ...(unreadOnly(code) && rest.state === "unknown" ? { unreadOnly: true as const } : {}),
  };
}

/** Where the values written for an option that could not be settled are (OptionEval.unsettledAt). */
function unsettledLocations(option: KbOption, code: Part | null): SourceLocation[] {
  const at = (code?.unsettled?.written ?? []).map((v) => v.origin.at);
  for (const p of code?.provenance ?? []) if (p.kind === "unresolved" && p.holds !== undefined && p.holds.optionId === option.id) at.push(p.holds.location);
  const seen = new Set<string>();
  return at.filter((l) => {
    const k = `${l.file}:${l.startLine}:${l.startColumn}`;
    return seen.has(k) ? false : (seen.add(k), true);
  });
}

/**
 * KbOption.envOverride: an environment variable the code cannot see may change the
 * option's value. A value written in code decides at its own certainty only in a direction the
 * variable cannot override; a default the variable can change is at most "unresolved". Only
 * certainty changes, never the state, so a value written in the default's direction (or a default
 * that records nothing) stays what it is and is no finding.
 */
function underEnvironment<T extends Part>(ctx: Ctx, option: KbOption, code: Part | null, part: T): T {
  const env = option.envOverride;
  if (env === undefined || part.state === "unknown") return part;
  const written = code !== null && code.provenance.some((p) => p.kind === "code" && p.absent !== true);
  const open = written ? env.overridesWritten === "any" || (env.overridesWritten === "risky" && part.state === "exposed") : env.overridesDefault;
  if (!open || part.certainty === "unresolved") return part;
  const note: ProvenanceEntry = { kind: "unresolved", location: ctx.site.location, text: env.names.join(", "), reason: `${env.text}, and the environment is not visible from code` };
  return { ...part, certainty: weakest(part.certainty, "unresolved"), provenance: [...part.provenance, note] };
}

// ---------------------------------------------------------------------------------------------
// Settings per concern

const PROVENANCE_ORDER: Record<ProvenanceEntry["kind"], number> = {
  code: 0,
  declared: 1,
  remote: 2,
  "kb-default": 3,
  "delivered-script": 4,
  dashboard: 5,
  unresolved: 6,
};

function pad(n: number): string {
  return String(n).padStart(9, "0");
}

function provenanceKey(p: ProvenanceEntry): string {
  const loc = p.kind === "code" || p.kind === "unresolved" ? p.location : null;
  const pos = loc === null ? "" : `${loc.file}\0${pad(loc.startLine)}\0${pad(loc.startColumn)}`;
  const id = "optionId" in p ? p.optionId : p.kind === "declared" ? `${p.key}\0${pad(p.line)}` : p.text;
  return `${PROVENANCE_ORDER[p.kind]}\0${pos}\0${id}`;
}

/** Sorted by kind, then location, then option id; exact duplicates removed. */
export function sortProvenance(list: readonly ProvenanceEntry[]): ProvenanceEntry[] {
  const keyed = list.map((p) => ({ p, k: provenanceKey(p), s: JSON.stringify(p) }));
  keyed.sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : a.s < b.s ? -1 : a.s > b.s ? 1 : 0));
  const out: ProvenanceEntry[] = [];
  let last = "";
  for (const { p, s } of keyed) {
    if (s === last) continue;
    last = s;
    out.push(p);
  }
  return out;
}

/**
 * An option that lives only in the config of integrations (role "integration") that this init
 * provably does not take (integrationAbsent): it is not in play here (the v7 Replay class's rates
 * on an init that uses the v8 integration).
 */
function notInPlay(ctx: Ctx, option: KbOption): boolean {
  const locs = locatorsOf(option);
  if (locs.length === 0) return false;
  const shapeIds = new Set<string>();
  for (const l of locs) {
    if (l.in !== "init-config" || l.shapeId === ctx.site.shapeId) return false;
    const m = shapeById(ctx, l.shapeId)?.match;
    if (m === undefined || (m.kind !== "call" && m.kind !== "new") || m.role !== "integration") return false;
    shapeIds.add(l.shapeId);
  }
  return integrationAbsent(ctx, [...shapeIds]);
}

function isGateTarget(ctx: Ctx, option: KbOption): boolean {
  return (ctx.vendor?.sdkGates ?? []).some((g) => "option" in g.target && g.target.option === option.id);
}

/** An option whose `risky` is written and empty: no value of it is risky (a mask list, a deny list, a tunnel). */
function neverRisky(option: KbOption): boolean {
  return option.risky !== undefined && option.risky.length === 0;
}

/** The export names when every locator of the option is an integration's (`httpClientIntegration`, `requestDataIntegration({ include })`). */
function integrationExports(option: KbOption): string[] | null {
  const locs = locatorsOf(option);
  if (locs.length === 0 || !locs.every((l) => l.in === "integration")) return null;
  return [...new Set(locs.map((l) => (l as Extract<OptionLocator, { in: "integration" }>).exportName))].sort();
}

type Presence = { state: "present" } | { state: "absent" } | { state: "maybe"; why: string };

/**
 * Whether the init takes one of these integrations. What an integration does when added is the
 * knowledge base's default; whether it is added is code. Closed world as for the recorder
 * (integrationAbsent): absent only when the literal list is recognised element by element and
 * nothing in the files read can add or build one untied to this init.
 */
function integrationPresence(ctx: Ctx, exportNames: readonly string[]): Presence {
  if (exportNames.some((n) => integrationCallsByExport(ctx.site, n).length > 0)) return { state: "present" };
  if (ctx.site.untiedCall === true || isIntegrationSite(ctx)) return { state: "maybe", why: "the init this site belongs to decides which integrations it takes" };
  if (ctx.site.delivery === "loader-script") return { state: "maybe", why: "the Loader Script's settings decide which integrations it adds" };
  if (!literalListRecognised(ctx)) return { state: "maybe", why: integrationListOpen(ctx) };
  // A lazy load names the integration it loads: one that names another integration says nothing here.
  const lazy = ctx.site.laterCalls.filter((c) => /^lazyLoadIntegration$/i.test(c.method)).filter((c) => {
    const name = c.args[0] === undefined ? null : literalString(c.args[0]);
    return name === null || exportNames.includes(name);
  });
  if (lazy.length > 0) return { state: "maybe", why: "an integration is loaded lazily where its config cannot be read" };
  const openers = [...integrationAdders(ctx, ["later"]), ...exportNames].filter((n) => ctx.calledMethods.has(n));
  if (openers.length > 0) return { state: "maybe", why: `${[...new Set(openers)].sort().join(", ")}: mentioned in the files read and not tied to this init` };
  return { state: "absent" };
}

/**
 * `unsettled`: the activation is "maybe" only because an activating option's own written value (or
 * the code it is read through) could not be settled (OptionEval.unsettledValue): never because a call
 * may be untied, the dashboard decides, or the knowledge base lacks the option. Null otherwise.
 * `unread`: the activating options that are "could not tell" only through a spread inside the object
 * written at a key of their path, nothing written for them (OptionEval.unreadOnly).
 */
type Activation = {
  state: "holds" | "not" | "maybe";
  certainty: Certainty;
  provenance: ProvenanceEntry[];
  names: string[];
  unsettled: string[] | null;
  unread: string[];
  /** The activating options exposed only by a risky default that code the scan could not read may change (Part.unreadDefault). */
  throughUnread: string[];
  /** Where each activating option whose written value could not be settled is written (OptionEval.unsettledAt). */
  unsettledAt: { id: string; at: readonly SourceLocation[] }[];
};

/**
 * Whether every option an option is activated by is exposed (KbOption.activatedBy). `unreadAsUnset`:
 * as the defaults have it, code the scan could not read taken as setting nothing (evalOption).
 */
function activationOf(ctx: Ctx, ids: readonly string[], unreadAsUnset = false): Activation {
  let state: Activation["state"] = "holds";
  let certainty: Certainty = "code";
  const provenance: ProvenanceEntry[] = [];
  const unsettled: string[] = [];
  const unread: string[] = [];
  const throughUnread: string[] = [];
  const unsettledAt: Activation["unsettledAt"] = [];
  let other = false;
  for (const id of ids) {
    const o = ctx.vendor?.options.find((x) => x.id === id);
    if (o === undefined) {
      if (state === "holds") state = "maybe";
      certainty = weakest(certainty, "unresolved");
      other = true;
      continue;
    }
    const e = evalOption(ctx, o, unreadAsUnset);
    provenance.push(...e.provenance);
    if (e.unsettledAt !== undefined) unsettledAt.push({ id, at: e.unsettledAt });
    if (e.state === "exposed") {
      certainty = weakest(certainty, e.certainty);
      if (e.unreadDefault === true) throughUnread.push(id);
    } else if (e.state === "protected") state = "not";
    else {
      if (state === "holds") state = "maybe";
      certainty = weakest(certainty, e.state === "dashboard-dependent" ? "dashboard" : "unresolved");
      if (e.state === "unknown" && e.unreadOnly === true) unread.push(id);
      if (e.state === "unknown" && e.unsettledValue === true) unsettled.push(id);
      else other = true;
    }
  }
  return { state, certainty, provenance, names: [...ids], unsettled: state === "maybe" && !other && unsettled.length > 0 ? unsettled : null, unread, throughUnread, unsettledAt };
}

/**
 * One option as it bears on its concern, or null when it is not in play here: an integration the
 * init provably does not take, or an option whose activating option provably does not hold and that
 * code does not set to a risky value. A risky value written in code is never dropped: while its
 * activation does not hold it is reported at most "unresolved", with what it waits for.
 */
function optionInConcern(ctx: Ctx, option: KbOption): OptionEval | null {
  const exportsOf = integrationExports(option);
  if (exportsOf !== null) {
    const presence = integrationPresence(ctx, exportsOf);
    if (presence.state === "absent") return null;
    if (presence.state === "maybe") {
      const note: ProvenanceEntry = { kind: "unresolved", location: ctx.site.location, text: `${exportsOf.join(", ")} (${option.id})`, reason: `may be added where the scan cannot see: ${presence.why}` };
      return { state: "unknown", certainty: "unresolved", winner: "none", provenance: [note], rule: ruleOf(option) ?? "dashboard-wins" };
    }
  }
  return underActivation(ctx, option, evalOption(ctx, option));
}

/**
 * An option's evaluation under the options it is activated by (KbOption.activatedBy), or null when
 * its activation provably does not hold and code does not set it to a risky value. Applied whether
 * or not another option of the concern is in play: a default that acts only through an activating
 * option (body capture on allow-listed URLs, with an empty default list) exposes nothing by itself,
 * also on an init that takes none of the concern's integrations.
 */
function underActivation(ctx: Ctx, option: KbOption, e: OptionEval): OptionEval | null {
  const ids = option.activatedBy ?? [];
  if (ids.length === 0) return e;
  const act = activationOf(ctx, ids);
  if (act.state === "holds") {
    // An option that only activates (KbOption.activatesOnly), written in code, is what puts the
    // activated option into effect.
    const written = asStrongAsCode(act.certainty) && ids.some((id) => ctx.vendor?.options.find((o) => o.id === id)?.activatesOnly === true);
    // Its value is reported where it is written: while the activated option cannot be told, the
    // concern may be exposed through it, at most "unresolved" (a written allow list with body capture
    // read from an expression).
    if (written && (e.state === "unknown" || e.seenThrough === true)) {
      const note: ProvenanceEntry = { kind: "unresolved", location: ctx.site.location, text: option.id, reason: `could not be told, and it decides whether ${act.names.join(" and ")}, written in code, exposes anything` };
      return { ...e, state: "exposed", certainty: "unresolved", provenance: [...e.provenance, ...act.provenance, note] };
    }
    if (e.state !== "exposed") return e;
    // "sdk-default" means nothing is written: a verified code default the written activator puts into
    // effect counts as code here (a written allow list, body capture on by default).
    const own = written && e.certainty === "sdk-default" ? "code" : e.certainty;
    // An activating option on only by a risky default that code the scan could not read may change
    // (HyperDX `instrumentations: { ...base }`): the finding rests on that default, so the setting is
    // also named under "could not tell" as reported (Part.unreadDefault; CK9b's record item, ruled).
    const unread = act.throughUnread.length > 0 ? { unreadDefault: true as const } : {};
    return { ...e, certainty: weakest(own, act.certainty), provenance: [...e.provenance, ...act.provenance], ...unread };
  }
  if (e.state !== "exposed") {
    // Neither side can be told (an untied call may set the option, the activating option depends on
    // the dashboard): the option may still act, so it stays undecided, never dropped.
    if (act.state === "maybe" && (e.state === "unknown" || e.state === "dashboard-dependent")) return { ...e, provenance: [...e.provenance, ...act.provenance] };
    return null;
  }
  // A default seen only through code the scan could not read, waiting for an activation that cannot
  // be told either. When the activation waits only on an activating option whose own written value
  // could not be settled (an expression, a call, code the scan could not read), that value may turn
  // it on, so the default may act: exposed at most "unresolved", naming it (U2-UNKNOWNVALUE: an
  // unsettled value never protects; a switch written as an expression is never off). When it waits on
  // an activating option that only a spread inside the object written at a key of its path may set
  // (`telemetry: { ...x }`: Activation.unread), the defaults decide (IN6's (a)): where they put the
  // activation into effect or leave it open (no verified default, the dashboard), the risky default
  // stands, exposed at most "unresolved" and also named under "could not tell"; where they keep it off
  // (a switch off by default), nothing shows the default acts. Otherwise (a root spread or a whole
  // config the scan could not read, a call that may be untied, the dashboard) it stays undecided.
  if (act.state === "maybe" && e.seenThrough === true) {
    if (act.unsettled === null) {
      const byDefault = act.unread.length > 0 ? activationOf(ctx, ids, true) : null;
      if (byDefault !== null && byDefault.state !== "not") {
        const note: ProvenanceEntry = { kind: "unresolved", location: ctx.site.location, text: option.id, reason: `takes effect by default unless code the scan could not read sets ${act.unread.join(" and ")}` };
        return { ...e, certainty: "unresolved", unreadDefault: true, provenance: [...e.provenance, ...act.provenance, note] };
      }
      const { unreadDefault: _unread, ...rest } = e;
      return { ...rest, state: "unknown", certainty: "unresolved", provenance: [...e.provenance, ...act.provenance] };
    }
    const note: ProvenanceEntry = { kind: "unresolved", location: ctx.site.location, text: option.id, reason: `takes effect through ${act.unsettled.join(" and ")}, whose written value could not be told` };
    return { ...e, certainty: "unresolved", provenance: [...e.provenance, ...act.provenance, ...unsettledRelated(ctx, act), note] };
  }
  if (act.state === "maybe") return { ...e, certainty: weakest(e.certainty, act.certainty), provenance: [...e.provenance, ...act.provenance, ...unsettledRelated(ctx, act)] };
  // Not activated: only a value written in code stays, and it is not proven to act.
  if (e.winner !== "code" && e.winner !== "declared") return null;
  const note: ProvenanceEntry = { kind: "unresolved", location: ctx.site.location, text: option.id, reason: `takes effect only when ${act.names.join(" and ")} is set, which it is not here` };
  return { ...e, certainty: weakest(e.certainty, "unresolved"), provenance: [...e.provenance, ...act.provenance, note] };
}

/**
 * Where the related-only activating options whose written values could not be settled are written (an
 * unsettled `isEnabled`), as values in code: the finding's related locations (relatedValues), named
 * beside what they activate (combinedSetting).
 */
function unsettledRelated(ctx: Ctx, act: Activation): ProvenanceEntry[] {
  return act.unsettledAt
    .filter((u) => ctx.vendor?.options.find((o) => o.id === u.id)?.relatedOnly === true)
    .flatMap((u) => u.at.map((location) => ({ kind: "code" as const, optionId: u.id, location, via: [] })));
}

/**
 * An option the SDK does not apply while another option is exposed (KbOption.inertWhen, verified rows
 * only): in those versions the concern is exposed as certainly as that option is (Sentry
 * `maskAttributes` while `maskAllText` is false, 7.73.0-10.50.0). An unknown version never applies a row.
 */
function inertUnder(ctx: Ctx, option: KbOption, e: OptionEval | null): OptionEval | null {
  // inertWhen rows name no package: a package on its own version line is not read against them.
  const version = optionKey(ctx, option)?.ownLine === true ? null : classVersion(ctx, option);
  if (version === null) return e;
  for (const w of option.inertWhen ?? []) {
    if (w.status === "unverified" || satisfies(version, w.versions) !== true) continue;
    const other = ctx.vendor?.options.find((x) => x.id === w.option);
    if (other === undefined) continue;
    const x = evalOption(ctx, other);
    const note: ProvenanceEntry = { kind: "unresolved", location: ctx.site.location, text: option.id, reason: `not applied while ${other.id} is ${JSON.stringify(w.value)} in ${w.versions}` };
    if (x.state === "exposed") return { state: "exposed", certainty: x.certainty, winner: x.winner, provenance: [...x.provenance], rule: x.rule, exposedVia: other.id };
    if ((x.state === "unknown" || x.state === "dashboard-dependent") && (e === null || e.state === "protected")) {
      return { state: "unknown", certainty: "unresolved", winner: "none", provenance: [...(e?.provenance ?? []), ...x.provenance, note], rule: e?.rule ?? x.rule };
    }
  }
  return e;
}

/**
 * An option that acts only in the browser (KbOption.onlyInBrowser, ER-006) on an init the
 * scan places on the server: not in play, except a risky value written in code, which stays at most
 * "unresolved" (written values are never dropped). On an init the scan cannot place: what it exposes is
 * at most "unresolved", with the reason.
 */
function inBrowserOnly(ctx: Ctx, option: KbOption, e: OptionEval | null): OptionEval | null {
  if (option.onlyInBrowser !== true || e === null || ctx.runsIn === "browser" || e.state !== "exposed") return e;
  if (ctx.runsIn === "server") {
    if (e.winner !== "code" && e.winner !== "declared") return null;
    const note: ProvenanceEntry = { kind: "unresolved", location: ctx.site.location, text: option.id, reason: "takes effect only when the init runs in the browser, and this one runs on the server" };
    return { ...e, certainty: weakest(e.certainty, "unresolved"), provenance: [...e.provenance, note] };
  }
  const note: ProvenanceEntry = { kind: "unresolved", location: ctx.site.location, text: option.id, reason: "takes effect only when the init runs in the browser, which the scan cannot tell for this one" };
  return { ...e, certainty: weakest(e.certainty, "unresolved"), provenance: [...e.provenance, note] };
}

function settingFor(ctx: Ctx, concern: Concern): EffectiveSetting {
  const opts = ctx.vendor === null || !siteHasConcern(ctx, concern) ? [] : optionsForConcern(ctx.kb, ctx.site.vendor, concern, ctx.site.shapeId);
  // A listed default (KbOption.listed) takes no part in the concern; the header lists it.
  const combined = combinedSetting(ctx, concern, opts.filter((o) => o.listed === undefined));
  // A header item of its own (listed `{ item }`): its value written in code, else its default, while risky.
  const items = opts
    .filter((o) => typeof o.listed === "object")
    .map((o) => ({ o, e: evalOption(ctx, o) }))
    .filter((x) => x.e.state === "exposed" || x.e.state === "dashboard-dependent")
    .sort((a, b) => (a.o.id < b.o.id ? -1 : a.o.id > b.o.id ? 1 : 0))
    .map((x) => ({ option: x.o.id, text: (x.o.listed as KbListedItem).item, state: x.e.state, certainty: x.e.certainty, provenance: sortProvenance(x.e.provenance) }));
  const setting = items.length === 0 ? combined : { ...combined, listedItems: items };
  // A value written for a listed option that may leave it unset (`flag ? undefined : list`) never makes
  // its line say the default holds as certainly as when nothing is written: at most "unresolved"
  // (CK9b's record item, ruled: the vendor line never says "SDK default" for a written value).
  const shown = opts
    .filter((o) => o.listed === true)
    .map((o) => {
      const e = evalOption(ctx, o);
      return { id: o.id, e: readOption(ctx, o).leaves.length > 0 ? { ...e, certainty: weakest(e.certainty, "unresolved") } : e };
    })
    .filter((x) => x.e.winner !== "code" && x.e.winner !== "declared" && (x.e.state === "exposed" || x.e.state === "dashboard-dependent"))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const first = shown[0];
  if (first === undefined) return setting;
  const state: SettingState = shown.some((x) => x.e.state === "exposed") ? "exposed" : "dashboard-dependent";
  const certainty = shown.reduce<Certainty>((c, x) => weakest(c, x.e.certainty), first.e.certainty);
  return { ...setting, listed: { options: shown.map((x) => x.id), state, certainty, provenance: sortProvenance(shown.flatMap((x) => x.e.provenance)) } };
}

function combinedSetting(ctx: Ctx, concern: Concern, listed: readonly KbOption[]): EffectiveSetting {
  // An option that only activates a vendor's data calls (KbDataCall.activatedBy), and no option of the
  // concern, is no part of the setting: the data call's site reads it (computeActivators).
  const all = listed.filter((o) => o.activatesOnly !== true || listed.some((x) => (x.activatedBy ?? []).includes(o.id)));
  if (all.length === 0) {
    return { concern, state: "unknown", decidedBy: { rule: "code-only", winner: "none" }, certainty: "unresolved", provenance: [], options: [] };
  }
  // An option that only activates others (KbOption.activatesOnly: a URL allow list, automatic
  // capture for its text options) is no alternative: it acts through the options it activates.
  const alternativesOf = all.filter((o) => o.activatesOnly !== true);
  // Options not in play are left out of the combination while another option of the concern is; so
  // is an off switch with no risky values of its own (init.enabled): the gates read it; and so is an
  // option no value of which is risky (a mask or deny list): it never exposes.
  const inPlay = alternativesOf.filter((o) => !notInPlay(ctx, o) && !neverRisky(o));
  const options = inPlay.length > 0 ? inPlay : alternativesOf;
  const evals: OptionEval[] = [];
  const evaluated: string[] = [];
  for (const o of options) {
    const e = inBrowserOnly(ctx, o, inertUnder(ctx, o, inPlay.length > 0 ? optionInConcern(ctx, o) : underActivation(ctx, o, evalOption(ctx, o))));
    if (e === null) continue;
    evals.push(e);
    evaluated.push(o.id);
  }
  const activators = all.filter((o) => o.activatesOnly === true);
  const ids = [...options, ...activators].map((o) => o.id).sort();
  if (evals.length === 0) {
    // Every option waits for an activating-only option that is off here (an allow list left at its
    // empty default, automatic capture written off): the concern is as certainly protected as that value.
    const off = activators.map((a) => ({ a, e: evalOption(ctx, a) })).filter((x) => x.e.state === "protected" && options.some((o) => (o.activatedBy ?? []).includes(x.a.id)));
    if (off.length > 0 && options.every((o) => (o.activatedBy ?? []).some((id) => off.some((x) => x.a.id === id)))) {
      const first = off[0] as { e: OptionEval };
      const certainty = off.reduce<Certainty>((c, x) => weakest(c, x.e.certainty), "code");
      return { concern, state: "protected", decidedBy: { rule: first.e.rule, winner: first.e.winner }, certainty, provenance: sortProvenance(off.flatMap((x) => x.e.provenance)), options: ids };
    }
    // Every option waits for an integration or a setting this init provably does not have. Not
    // proven (code the scan cannot tie may add it), so as certain as an absent call.
    const provenance: ProvenanceEntry[] = [{ kind: "code", optionId: ids.join(", "), location: ctx.site.location, via: [], absent: true }];
    return { concern, state: "protected", decidedBy: { rule: "code-only", winner: "code" }, certainty: "unresolved", provenance, options: ids };
  }
  // An unknown nobody wrote (no verified default for this version) does not decide a concern another
  // option decides; it stays in the provenance.
  const strong = evals.filter((e) => e.weak !== true);
  const used = strong.length > 0 ? strong : evals;
  const { part, decider } = combine(used);
  const extra = strong.length > 0 ? evals.filter((e) => e.weak === true).flatMap((e) => e.provenance) : [];
  const exposing = part.state === "exposed" ? evaluated.filter((_, i) => evals[i]?.state === "exposed" && used.includes(evals[i] as OptionEval)) : [];
  // An option that exposes the concern by making another inert is named too, so the finding sits at
  // its written value.
  const via = part.state === "exposed" ? evals.flatMap((e) => (e.state === "exposed" && used.includes(e) && e.exposedVia !== undefined ? [e.exposedVia] : [])) : [];
  // An activating-only option is named beside an option it activates that exposes the concern; so is a
  // related-only one whose written value could not be settled (the exposure takes effect through it).
  const activating = activators
    .filter((a) => {
      if (!exposing.some((id) => (all.find((o) => o.id === id)?.activatedBy ?? []).includes(a.id))) return false;
      const x = evalOption(ctx, a);
      return x.state === "exposed" || (a.relatedOnly === true && x.unsettledValue === true);
    })
    .map((a) => a.id);
  const exposedBy = [...new Set([...exposing, ...activating, ...via])].sort();
  // Exposed only by risky defaults that code the scan could not read may change (Part.unreadDefault).
  const throughUnread = part.state === "exposed" && used.filter((e) => e.state === "exposed").every((e) => e.unreadDefault === true);
  return {
    concern,
    state: part.state,
    decidedBy: { rule: decider.rule, winner: part.winner },
    certainty: part.certainty,
    provenance: sortProvenance([...part.provenance, ...extra]),
    options: ids,
    ...(exposedBy.length > 0 ? { exposedBy } : {}),
    ...(throughUnread ? { throughUnread: true as const } : {}),
  };
}

/**
 * One option a data call waits for (KbDataCall.activatedBy) at this init. An option that lives in an
 * integration is read as the integrations of a concern are (integrationPresence): absent only when
 * nothing in the files read can add it; taken, its own value or default decides.
 */
function activatorState(ctx: Ctx, option: KbOption): ActivatorState {
  const exportsOf = integrationExports(option);
  if (exportsOf !== null) {
    const presence = integrationPresence(ctx, exportsOf);
    if (presence.state === "absent") return { state: "protected", certainty: "unresolved", reason: `${exportsOf.join(", ")} is not taken by this init (${option.id})` };
    if (presence.state === "maybe") return { state: "unknown", certainty: "unresolved", reason: `${exportsOf.join(", ")} (${option.id}) may be added where the scan cannot see: ${presence.why}` };
  }
  const evaluated = evalOption(ctx, option);
  // An integration written in code puts its verified default into effect: that counts as code (as a
  // written activating option does in underActivation).
  const e = exportsOf !== null && evaluated.state === "exposed" && evaluated.certainty === "sdk-default" ? { ...evaluated, certainty: "code" as Certainty, winner: "code" as const } : evaluated;
  const where = e.provenance.find((p): p is Extract<ProvenanceEntry, { kind: "code" }> => p.kind === "code" && p.absent !== true);
  const at = where === undefined ? "" : ` at ${where.location.file}:${where.location.startLine}`;
  if (e.state === "dashboard-dependent") return { state: e.state, certainty: "dashboard", reason: `${option.id} is decided in the vendor's dashboard` };
  if (e.state === "unknown") {
    const open = e.provenance.find((p) => p.kind === "unresolved");
    return { state: e.state, certainty: "unresolved", reason: `${option.id} could not be told${open !== undefined && open.kind === "unresolved" ? ` (${open.reason})` : ""}` };
  }
  const by = e.winner === "code" || e.winner === "declared" ? `as written${at}` : e.winner === "dashboard" ? "by the vendor's dashboard" : "by the SDK default";
  return { state: e.state, certainty: e.certainty, reason: `${option.id} is ${e.state === "exposed" ? "on" : "off"} ${by}` };
}

/**
 * The options the vendor's data calls and markers wait for (KbDataCall.activatedBy,
 * KbMarker.activatedBy), as they stand at this init (ResolvedInit.activators); undefined when they
 * wait for none.
 */
export function computeActivators(
  site: InitSite,
  key: KbLookupKey,
  kb: KnowledgeBase,
  config: ToolConfig,
  calledMethods: ReadonlySet<string> = NO_METHODS,
  untied: UntiedEvidence | null = null,
  mode: ReadingMode = {},
): Record<string, ActivatorState> | undefined {
  const vendor = vendorOf(kb, site.vendor);
  // The options its data calls and its markers wait for (KbDataCall.activatedBy, KbMarker.activatedBy).
  const ids = [...new Set([...(vendor?.dataCalls ?? []).flatMap((c) => c.activatedBy ?? []), ...(vendor?.markers ?? []).flatMap((m) => m.activatedBy ?? [])])].sort();
  if (ids.length === 0 || vendor === null) return undefined;
  const ctx = context(site, key, kb, config, calledMethods, untied, mode);
  const out: Record<string, ActivatorState> = {};
  for (const id of ids) {
    const option = vendor.options.find((o) => o.id === id);
    out[id] = option === undefined ? { state: "unknown", certainty: "unresolved", reason: `${id} is not in the knowledge base` } : site.inString ? { state: "unknown", certainty: "unresolved", reason: "a snippet inside a string literal is listed, not analysed" } : activatorState(ctx, option);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Enablement

/**
 * The vendor's off switches of a scope (kb sdkGates). Every switch is evaluated: one written on a
 * kind of init it was not checked for is "unknown", not skipped (evalGate).
 */
function gatesFor(ctx: Ctx, scope: KbSdkGate["scope"]): KbSdkGate[] {
  return (ctx.vendor?.sdkGates ?? []).filter((g) => g.scope === scope);
}

/** A path matches a framework row when some trailing part of it matches one of the row's globs. */
export function fileMatchesRow(file: string, files: readonly string[]): boolean {
  const parts = file.split("/");
  const globs = files.map(globToRegExp);
  for (let i = 0; i < parts.length; i += 1) {
    const suffix = parts.slice(i).join("/");
    if (globs.some((g) => g.test(suffix))) return true;
  }
  return false;
}

/**
 * The init file is a client init file: a frameworkInitFiles row marked side "client" names it.
 * Entry rows are not used: a file named like an entry may be reached from
 * the server too, and a gate that holds by mistake hides everything.
 */
export function isClientInitFile(vendor: KbVendor | null, file: string): boolean {
  if (vendor === null) return false;
  return (vendor.frameworkInitFiles ?? []).some((r) => r.side === "client" && r.status !== "unverified" && fileMatchesRow(file, r.files));
}

/**
 * The outcome of one off switch. Every switch has three answers and "unknown" never collapses to
 * either side:
 * - holds: the switch is written in code and the knowledge base verified it for this kind of init,
 *   package, file and version;
 * - not-holds: the switch is not written, or something in code lifts it, or a sibling switch for
 *   the same value covers this version;
 * - condition: a value known only at run time decides (an expression; a restriction of the switch, such as a
 *   framework or server package that reads its key from the environment);
 * - unknown: the switch is written but nothing verified says what it does here (a version outside
 *   every verified range, an unknown version or package, a kind of init the switch was not checked
 *   for, an unverified switch). The init's findings are then "could not resolve", never "code".
 */
export type GateOutcome =
  | { kind: "holds"; provenance: ProvenanceEntry[] }
  | { kind: "not-holds" }
  | { kind: "condition"; provenance: ProvenanceEntry[] }
  | { kind: "unknown"; provenance: ProvenanceEntry[] };

type LiftState = "yes" | "no" | "maybe";

/** Whether something in code lifts the gate; "maybe" (a condition) whenever it cannot be ruled out. */
function liftState(ctx: Ctx, lift: KbGateLift): LiftState {
  if ("laterCall" in lift) {
    if (ctx.site.laterCalls.some((c) => c.method === lift.laterCall)) return "yes";
    // A call not tied to this init (another instance, or one reached through an accessor the
    // knowledge base does not name yet) may still be this instance's: never let the gate hold then.
    const last = lift.laterCall.split(".").pop() ?? lift.laterCall;
    return ctx.calledMethods.has(last) ? "maybe" : "no";
  }
  if ("integrationPrefix" in lift) {
    const prefix = lift.integrationPrefix.toLowerCase();
    const calls = [...ctx.site.integrations];
    for (const later of ctx.site.laterCalls) for (const a of later.args) if (a.kind === "call") calls.push(a);
    if (calls.some((c) => (c.callee.path[c.callee.path.length - 1] ?? "").toLowerCase().startsWith(prefix))) return "yes";
    // Closed world: "no such integration" only when every element of the list is one the
    // knowledge base names; an integration added outside the init may be one too.
    if (integrationAdders(ctx, ["later"]).some((n) => ctx.calledMethods.has(n))) return "maybe";
    return literalListRecognised(ctx) ? "no" : "maybe";
  }
  const opt = ctx.vendor?.options.find((o) => o.id === lift.option);
  if (opt === undefined) return "maybe";
  // Any value set lifts it (the predicates name values that do; reading "set" as lifting never hides).
  // Closed world: a value that cannot be read (an unknown spread) may or may not lift it.
  const status = readStatus(readOption(ctx, opt));
  return status === "unset" ? "no" : status === "unknown" ? "maybe" : "yes";
}

const VERIFIED = (s: KbStatus) => s === "verified-code" || s === "verified-doc";

function liftText(lift: KbGateLift): string {
  if ("laterCall" in lift) return `a call of ${lift.laterCall}`;
  if ("integrationPrefix" in lift) return `an integration named ${lift.integrationPrefix}...`;
  return `the option ${lift.option}`;
}

/** Same switch (scope, target, predicate, restrictions): its rows split one switch over version ranges. */
function sameSwitch(a: KbSdkGate, b: KbSdkGate): boolean {
  const k = (g: KbSdkGate) => JSON.stringify([g.scope, g.target, g.when, g.onlyPackages ?? null, g.onlyClientInitFiles ?? false]);
  return k(a) === k(b);
}

/** True when the gate's target can be read on this site's kind of init (a key, or a config property of this shape). */
function targetReadable(ctx: Ctx, gate: KbSdkGate): boolean {
  if ("argument" in gate.target) return ctx.site.key !== null;
  const targetId = gate.target.option;
  const option = ctx.vendor?.options.find((o) => o.id === targetId);
  return option !== undefined && locatorsOf(option).some((l) => l.in === "init-config" && l.shapeId === ctx.site.shapeId);
}

function gateNote(ctx: Ctx, gate: KbSdkGate, reason: string): ProvenanceEntry {
  const what = "argument" in gate.target ? "the key" : gate.target.option;
  return { kind: "unresolved", location: ctx.site.location, text: `off switch ${what}`, reason };
}

/**
 * Whether an off switch's row covers `version` (null: the version or the range cannot be read): inside
 * its range, or newer than the highest version the range includes within that version's major (the
 * version-range class's same-major rule, given to off switches too: a literal switch keeps its effect
 * on a newer release of a checked major, since removing it would be a breaking change). An older version, another major and a pre-release stay outside. Safe
 * because a gate only ever lowers certainty.
 */
function gateCovers(version: string, range: string): boolean | null {
  const inRange = satisfies(version, range);
  if (inRange !== false) return inRange;
  const v = parseVersion(version);
  if (v === null || v.prerelease.length > 0) return false;
  let top: string | null = null;
  for (const alt of range.split("||")) {
    for (const c of alt.trim().split(/\s+/)) {
      // An inclusive upper bound or an exact version; an exclusive bound ("<8.0.0") names no included version.
      const m = /^(?:<=|=)?v?(\d+\.\d+\.\d+)$/.exec(c);
      if (m === null) continue;
      const bound = m[1] as string;
      if (satisfies(bound, range) !== true) continue;
      if (top === null || compareVersions(bound, top) > 0) top = bound;
    }
  }
  if (top === null) return false;
  return compareVersions(version, top) > 0 && parseVersion(top)?.major === v.major;
}

/** The lowest version a range names (`>=x`, `^x`, `~x`, an exact version), or null. */
function rangeFloor(range: string): string | null {
  let low: string | null = null;
  for (const m of range.matchAll(/(?:^|[\s|])(?:>=|\^|~|=)?v?(\d+\.\d+\.\d+)(?=$|[\s|])/g)) {
    const v = m[1] as string;
    if (low === null || compareVersions(v, low) < 0) low = v;
  }
  return low;
}

/** Of the verified rows of `gate`'s switch, the one nearest to `version`: the newest that starts at or below it, else the oldest. */
function nearestRow(ctx: Ctx, gate: KbSdkGate, version: string): KbSdkGate {
  const rows = (ctx.vendor?.sdkGates ?? []).filter((g) => g === gate || (VERIFIED(g.status) && sameSwitch(g, gate)));
  const withFloor = rows.map((g) => ({ g, floor: rangeFloor(g.versions) })).filter((x): x is { g: KbSdkGate; floor: string } => x.floor !== null);
  if (withFloor.length < rows.length) return gate;
  const below = withFloor.filter((x) => compareVersions(x.floor, version) <= 0).sort((a, b) => compareVersions(b.floor, a.floor));
  const pick = below[0] ?? [...withFloor].sort((a, b) => compareVersions(a.floor, b.floor))[0];
  return pick?.g ?? gate;
}

/** The version the gate's range is written in: the init package's own for package-restricted gates. */
function gateVersion(ctx: Ctx, gate: KbSdkGate): string | null {
  if (ctx.key.ownLine === true) return null;
  if (gate.onlyPackages !== undefined && ctx.key.initVersion !== undefined) return ctx.key.initVersion?.version ?? null;
  return ctx.key.version?.version ?? null;
}

function evalGate(ctx: Ctx, gate: KbSdkGate): GateOutcome {
  const no: GateOutcome = { kind: "not-holds" };
  const covered = gate.target.shapeIds.includes(ctx.site.shapeId);
  // A switch the site's kind of init cannot carry says nothing about it.
  if (!covered && !targetReadable(ctx, gate)) return no;
  let read: PathRead;
  let optionId: string;
  if ("argument" in gate.target) {
    read = readPath(ctx.site.key, []);
    optionId = "key";
  } else {
    const targetId = gate.target.option;
    const option = ctx.vendor?.options.find((o) => o.id === targetId);
    if (option === undefined) return no;
    read = readOption(ctx, option);
    optionId = option.id;
  }

  // 1. Is the switch written? yes / maybe (an expression, alternatives that differ) / no.
  const status = readStatus(read);
  const unsetOff = gate.when.some((p) => p.op === "unset");
  let written: "yes" | "maybe";
  let candidate: ProvenanceEntry[];
  if (status === "unset") {
    // An absent value is a switch only where the gate was checked: another kind of init may carry
    // the value elsewhere (the Loader Script's key is in its URL).
    if (!unsetOff || !covered) return no;
    written = "yes";
    candidate = [{ kind: "code", optionId, location: ctx.site.location, via: [] }];
  } else if (status === "unknown") {
    written = "maybe";
    candidate = unresolvedProvenance(read.blockers, "the value that can switch the SDK off is an expression");
  } else {
    // Only a literal is a switch; an expression, or a value that differs between alternatives, is a condition.
    const results = read.leaves.map((l) => (l.kind === "literal" || l.kind === "template" ? isRisky(gate.when, l) : null));
    candidate = codeProvenance(optionId, read.leaves);
    if (results.every((r) => r === true) && (!read.partlyUnset || unsetOff) && read.blockers.length === 0) written = "yes";
    else if (results.some((r) => r !== false) || (read.partlyUnset && unsetOff) || read.blockers.length > 0) written = "maybe";
    else return no;
  }

  // A condition, never a switch (KbSdkGate.condition): shown with the scope's findings whenever it
  // is written, as a condition only; it never holds and never makes the scope unknown.
  if (gate.condition !== undefined) return { kind: "condition", provenance: conditionOnlyNote(ctx, gate, candidate) };

  // 2. Does something in code lift it?
  let maybeLifted = false;
  const liftNote: ProvenanceEntry[] = [];
  for (const lift of gate.liftedBy ?? []) {
    const state = liftState(ctx, lift);
    if (state === "yes") return no;
    if (state === "maybe") {
      maybeLifted = true;
      liftNote.push(gateNote(ctx, gate, `something the scan cannot recognise may lift this off switch (${liftText(lift)})`));
      if ("integrationPrefix" in lift) liftNote.push(...unrecognisedElements(ctx, `an integration the knowledge base does not name: it may be ${liftText(lift)}`));
    }
  }

  // 3. Did the knowledge base verify the switch here (gateCovers: its range, or a newer release of
  // its major)? What it cannot say is "unknown" for a switch written as a literal (an unknown SDK
  // state caps every finding tied to the init); a switch written as an expression is a condition
  // whatever the version or kind of init (shown with the condition). An element the scan could not
  // recognise (an untied call that may set the switch) is no run-time condition: closed world,
  // unknown.
  const untied = read.blockers.some((b) => b.kind === "unknown" && (b.reason === "untied" || b.reason === "conditional"));
  const open = (reason: string): GateOutcome =>
    written === "yes" || untied
      ? { kind: "unknown", provenance: [...candidate, ...liftNote, gateNote(ctx, gate, reason)] }
      : { kind: "condition", provenance: [...candidate, gateNote(ctx, gate, reason)] };
  if (!VERIFIED(gate.status)) return open("this off switch is not verified");
  if (!covered) return open("this off switch was not checked for this kind of init");
  let restricted = false;
  if (gate.onlyPackages !== undefined) {
    const pkg = ctx.site.package;
    if (pkg === null) return open("the package of this init is not known");
    // Outside the packages (or the client init files) it was checked for, the value is read at run
    // time (a framework or server package reads its key from the environment).
    if (!gate.onlyPackages.includes(pkg)) restricted = true;
    else if (gate.onlyClientInitFiles === true && !isClientInitFile(ctx.vendor, ctx.site.location.file)) restricted = true;
  }
  if (!restricted) {
    const version = gateVersion(ctx, gate);
    const inRange = version === null ? null : gateCovers(version, gate.versions);
    if (inRange === null) return open("the version of this init is not known");
    if (inRange === false) {
      // A switch the SDK removed after its versions (an older major's behaviour) is absent on a
      // newer version; below its versions it stays open as any switch.
      const floor = gate.removedAfter === true ? rangeFloor(gate.versions) : null;
      if (floor !== null && compareVersions(version as string, floor) > 0) return no;
      // Another row of the same switch covers this version: that row decides.
      const sibling = (ctx.vendor?.sdkGates ?? []).some((g) => g !== gate && VERIFIED(g.status) && sameSwitch(g, gate) && gateCovers(version as string, g.versions) === true);
      if (sibling) return no;
      // Several rows of the switch leave this version out: only the nearest one says so (the newest
      // row at or below the version, else the oldest), not the first row listed.
      const nearest = nearestRow(ctx, gate, version as string);
      if (nearest !== gate) return no;
      return open(`this off switch was checked only for versions ${gate.versions}; this init has ${version}`);
    }
  }
  if (untied) return { kind: "unknown", provenance: [...candidate, ...liftNote] };
  if (restricted || written === "maybe") return { kind: "condition", provenance: candidate };
  // Closed world: a literal switch whose lift cannot be ruled out (an integration or a call the
  // scan cannot recognise) neither holds nor is a run-time condition: unknown.
  if (maybeLifted) return { kind: "unknown", provenance: [...candidate, ...liftNote] };
  return { kind: "holds", provenance: candidate };
}

/**
 * The shown condition of a condition-only gate: the written value's places, with what it changes. The
 * text claims the effect only where the knowledge base verified it for this init's version.
 */
function conditionOnlyNote(ctx: Ctx, gate: KbSdkGate, candidate: readonly ProvenanceEntry[]): ProvenanceEntry[] {
  const version = gateVersion(ctx, gate);
  const verified = VERIFIED(gate.status) && version !== null && satisfies(version, gate.versions) === true;
  const what = verified ? (gate.condition as string) : `${gate.condition as string} (not verified for this init's version)`;
  return candidate.map((p) => (p.kind === "code" ? { ...p, optionId: `${p.optionId} is written: a condition, not an off switch; ${what}` } : p));
}

/** The gate outcomes of one scope, folded: holds > unknown > condition > not-holds. */
function foldGates(ctx: Ctx, scope: KbSdkGate["scope"]): { kind: GateOutcome["kind"]; provenance: ProvenanceEntry[] } {
  const by: Record<GateOutcome["kind"], ProvenanceEntry[]> = { holds: [], unknown: [], condition: [], "not-holds": [] };
  const seen = new Set<GateOutcome["kind"]>();
  for (const gate of gatesFor(ctx, scope)) {
    const out = evalGate(ctx, gate);
    seen.add(out.kind);
    if (out.kind !== "not-holds") by[out.kind].push(...out.provenance);
  }
  for (const kind of ["holds", "unknown", "condition"] as const) if (seen.has(kind)) return { kind, provenance: by[kind] };
  return { kind: "not-holds", provenance: [] };
}

/** A site of an integration that an init takes (role "integration"), not an init itself. */
function isIntegrationSite(ctx: Ctx): boolean {
  const m = shapeById(ctx, ctx.site.shapeId)?.match;
  return m !== undefined && (m.kind === "call" || m.kind === "new") && m.role === "integration";
}

/** Names of calls that can add (role "later") or build (role "integration") an integration. */
function integrationAdders(ctx: Ctx, roles: readonly ("later" | "integration")[] = ["later", "integration"]): string[] {
  const out = new Set<string>();
  for (const shape of ctx.vendor?.initShapes ?? []) {
    const m = shape.match;
    if (m === undefined || (m.kind !== "call" && m.kind !== "new") || m.role === undefined || m.role === "init" || !roles.includes(m.role)) continue;
    for (const path of [...m.exportPaths, ...m.globalPaths]) {
      const last = path[path.length - 1];
      if (last !== undefined) out.add(last);
    }
  }
  return [...out].sort();
}

/**
 * Every name the pipeline should report in calledMethods for this knowledge base: gate lifts,
 * integration adders and builders, and the names a presence-only call can be made through.
 */
export function watchedCallNames(kb: KnowledgeBase): Set<string> {
  const out = new Set<string>();
  for (const v of kb.vendors) {
    for (const g of v.sdkGates ?? []) for (const l of g.liftedBy ?? []) if ("laterCall" in l) out.add(l.laterCall.split(".").pop() ?? l.laterCall);
    const ctx = { vendor: v } as Ctx;
    for (const n of integrationAdders(ctx)) out.add(n);
    for (const o of v.options) for (const n of absenceWatchNames(o, v)) out.add(n);
    // An integration an option lives in: a mention the init linking did not tie keeps "this init
    // does not take it" open (integrationPresence).
    for (const o of v.options) for (const n of integrationExports(o) ?? []) out.add(n);
    // A config key a recorder loads with (recorderOnlyWithConfigKeys): a mention outside the init's
    // config (a later write, an Object.assign) keeps "no recorder loaded" from being drawn.
    for (const shape of v.initShapes) {
      const m = shape.match;
      if (m !== undefined && m !== null && (m.kind === "call" || m.kind === "new" || m.kind === "assign")) for (const k of m.recorderOnlyWithConfigKeys ?? []) out.add(k);
    }
  }
  return out;
}

interface ReplayDecision {
  replay: Enablement["replay"];
  /** How certain "recording can happen" is, for the replay concerns. */
  certainty: Certainty;
  provenance: ProvenanceEntry[];
  setting: EffectiveSetting;
}

const REPLAY_PREFIX = "replay.";

function vendorHasReplay(ctx: Ctx): boolean {
  return (ctx.vendor?.options ?? []).some((o) => o.concern.startsWith(REPLAY_PREFIX) && siteHasConcern(ctx, o.concern));
}

/** The config keys without which the site's shape loads no recorder (InitShapeMatch.recorderOnlyWithConfigKeys), or null. */
function recorderKeysOf(ctx: Ctx): readonly string[] | null {
  const m = shapeById(ctx, ctx.site.shapeId)?.match;
  if (m === undefined || (m.kind !== "call" && m.kind !== "new" && m.kind !== "assign")) return null;
  return m.recorderOnlyWithConfigKeys ?? null;
}

/**
 * Closed world: the site's shape loads its recorder only with a config key, its config provably has
 * none of them (no spread or unknown part may hold one), and no file that may run with the init names
 * one (a later `config.replay = ...`, an Object.assign). Then no recorder is loaded: recording is
 * impossible and the replay concerns have no option for the site, as for an init that takes no
 * replay integration.
 */
function recorderNotLoaded(ctx: Ctx): boolean {
  const keys = recorderKeysOf(ctx);
  if (keys === null || ctx.site.untiedCall === true || ctx.site.config === null) return false;
  return !keys.some((k) => mayHaveKey(ctx.site.config, k) || ctx.calledMethods.has(k));
}

/** Whether the site has the concern: its shape's (shapeHasConcern), less the replay concerns when no recorder is loaded. */
function siteHasConcern(ctx: Ctx, concern: Concern): boolean {
  if (!shapeHasConcern(ctx.kb, ctx.site.vendor, ctx.site.shapeId, concern)) return false;
  return !(concern.startsWith(REPLAY_PREFIX) && recorderNotLoaded(ctx));
}

/**
 * Integration shapes (role "integration", or a shape with no machine match, which may be one) the
 * replay options live in, e.g. a replay integration's config. Other shapes named by replay locators
 * are the same init written another way (a provider, the CDN bundle's or the Loader Script's init,
 * the HTML snippet) and are no integration.
 */
function replayIntegrationShapes(ctx: Ctx): string[] {
  const ids = new Set<string>();
  for (const o of ctx.vendor?.options ?? []) {
    if (!o.concern.startsWith(REPLAY_PREFIX)) continue;
    for (const loc of locatorsOf(o)) {
      if (loc.in !== "init-config" || loc.shapeId === ctx.site.shapeId) continue;
      const m = shapeById(ctx, loc.shapeId)?.match;
      // An integration the init adds by itself is never proven absent by the list: the init's options decide.
      if (m !== undefined && m !== null && (m.kind === "call" || m.kind === "new") && m.addedByInit === true) continue;
      // A shape with no machine match cannot be told apart, so it may be an integration.
      if (shapeById(ctx, loc.shapeId) !== null && (m === undefined || ((m.kind === "call" || m.kind === "new") && m.role === "integration"))) ids.add(loc.shapeId);
    }
  }
  return [...ids].sort();
}

/** True when every integration of the init is visible (a literal array of calls, no lazy loading). */
function integrationListKnown(ctx: Ctx, shapeIds: readonly string[]): boolean {
  // A shape without a machine match can never be recognised, so its absence proves nothing.
  if (shapeIds.some((id) => {
    const m = shapeById(ctx, id)?.match;
    return m === undefined || (m.kind !== "call" && m.kind !== "new");
  })) return false;
  if (ctx.site.laterCalls.some((c) => /^lazyLoadIntegration$/i.test(c.method))) return false;
  return literalListRecognised(ctx);
}

/**
 * A call the knowledge base names for this vendor: a call or constructor of one of its shapes, or an
 * integration export named by an `integration` locator, imported from one of the vendor's packages
 * or read from its global namespace. Anything else (a wrapper, a package outside the vendor's, a
 * call the resolver could not follow) is not recognised.
 */
function kbNamedCall(ctx: Ctx, value: ResolvedValue): boolean {
  if (value.kind !== "call" || ctx.vendor === null) return false;
  const shapes = ctx.vendor.initShapes;
  if (shapes.some((s) => calleeMatchesShape(value.callee, value.isNew, s))) return true;
  const last = value.callee.path[value.callee.path.length - 1];
  if (last === undefined || value.isNew) return false;
  const named = ctx.vendor.options.some((o) => locatorsOf(o).some((l) => l.in === "integration" && l.exportName === last));
  if (!named) return false;
  if (value.callee.module === null) {
    const globals = new Set(shapes.flatMap((s) => (s.match?.kind === "call" || s.match?.kind === "new" ? s.match.globalPaths.map((p) => p[0]) : [])));
    return value.callee.path.length === 2 && globals.has(value.callee.path[0]);
  }
  const module = value.callee.module;
  return value.callee.path.length === 1 && shapes.some((s) => s.importFrom.some((m) => module === m || module.startsWith(`${m}/`)));
}

/** Where this init lists its integrations: its shape's `integrationsAt` (Faro's `instrumentations`), else Sentry's `integrations`. */
function integrationListPath(ctx: Ctx): readonly string[] {
  const m = shapeById(ctx, ctx.site.shapeId)?.match;
  return m !== undefined && (m.kind === "call" || m.kind === "new") && m.integrationsAt !== undefined ? m.integrationsAt : ["integrations"];
}

/**
 * Closed world over the literal integration list (integrationListPath): every alternative is absent or a literal
 * array, and every element is a call the knowledge base names (kbNamedCall). One element that is
 * not (a spread, a variable the resolver could not follow, a wrapper, an aliased bind) and the list
 * proves nothing by what it lacks.
 */
function literalListRecognised(ctx: Ctx): boolean {
  const read = readPath(ctx.site.config, integrationListPath(ctx));
  if (read.blockers.length > 0) return false;
  return read.leaves.every((l) => l.kind === "undefined" || (l.kind === "array" && l.elements.every((e) => kbNamedCall(ctx, e))));
}

/**
 * Why literalListRecognised does not hold, in words: the list could not be read, is not a literal
 * list, or holds elements the knowledge base does not name (named, with where they are written).
 */
function integrationListOpen(ctx: Ctx): string {
  const read = readPath(ctx.site.config, ["integrations"]);
  if (read.blockers.length > 0) return "the integration list could not be read";
  const leaves = read.leaves.filter((l) => l.kind !== "undefined");
  if (leaves.some((l) => l.kind !== "array")) return "the integration list is not a literal list";
  const unnamed = leaves.flatMap((l) => (l.kind === "array" ? l.elements.filter((e) => !kbNamedCall(ctx, e)) : []));
  const shown = unnamed.slice(0, 3).map((e) => `${valueText(e).slice(0, 60)} from ${e.origin.at.file}:${e.origin.at.startLine}`);
  const more = unnamed.length > 3 ? ` and ${unnamed.length - 3} more` : "";
  return `the integration list holds ${unnamed.length === 1 ? "an element" : `${unnamed.length} elements`} the knowledge base does not name (${shown.join(", ")}${more})`;
}

/** The parts of the literal `integrations` list that literalListRecognised does not recognise, named for people. */
function unrecognisedElements(ctx: Ctx, reason: string): ProvenanceEntry[] {
  const read = readPath(ctx.site.config, integrationListPath(ctx));
  const out = unresolvedProvenance(read.blockers, "the integration list could not be read");
  for (const l of read.leaves) {
    if (l.kind === "undefined") continue;
    if (l.kind !== "array") out.push(...unresolvedProvenance([l], "the integration list is not a literal list"));
    else out.push(...unresolvedProvenance(l.elements.filter((e) => !kbNamedCall(ctx, e)), reason));
  }
  return out;
}

/** Names that, mentioned anywhere, keep "this init takes none of `shapeIds`" open: adders and the shapes' builders. */
function absenceOpeners(ctx: Ctx, shapeIds: readonly string[]): string[] {
  const out = new Set(integrationAdders(ctx, ["later"]));
  for (const id of shapeIds) {
    const m = shapeById(ctx, id)?.match;
    if (m === undefined || (m.kind !== "call" && m.kind !== "new")) continue;
    for (const p of [...m.exportPaths, ...m.globalPaths]) if (p.length > 0) out.add(p[p.length - 1] as string);
  }
  return [...out].sort();
}

/**
 * Closed world: the init provably takes none of these integrations. No call of them is tied to it,
 * its literal list is recognised element by element, and nothing in the files read can add or build
 * one untied to it.
 */
function integrationAbsent(ctx: Ctx, shapeIds: readonly string[]): boolean {
  if (ctx.site.delivery === "loader-script") return false;
  const present = shapeIds.some((id) => {
    const shape = shapeById(ctx, id);
    return shape !== null && integrationCalls(ctx.site, shape).length > 0;
  });
  if (present || !integrationListKnown(ctx, shapeIds)) return false;
  return !absenceOpeners(ctx, shapeIds).some((n) => ctx.calledMethods.has(n));
}

function unknownReplay(setting: EffectiveSetting, provenance: ProvenanceEntry[]): ReplayDecision {
  return { replay: "unknown", certainty: "unresolved", provenance, setting };
}

/**
 * A gate that makes the SDK or recording appear off: the concern keeps the state its own values
 * give (an exposed value stays exposed; it is never made protected), its certainty is capped at
 * "unresolved", and the gate's evidence joins its provenance. A wrong "off" lowers certainty; it
 * never hides.
 */
export function capByGate(setting: EffectiveSetting, evidence: readonly ProvenanceEntry[]): EffectiveSetting {
  const certainty = setting.state === "protected" ? setting.certainty : weakest(setting.certainty, "unresolved");
  return { ...setting, certainty, provenance: sortProvenance([...setting.provenance, ...evidence]) };
}

const RECORDER_NOT_NAMED = "an integration the knowledge base does not name: it may record";

function decideReplay(ctx: Ctx): ReplayDecision {
  const setting = settingFor(ctx, "replay.enabled");
  if (!vendorHasReplay(ctx)) {
    // No recorder loaded for want of its config key: the init's own location is the evidence ("no recorder set up in code").
    const keys = recorderNotLoaded(ctx) ? recorderKeysOf(ctx) ?? [] : [];
    const provenance: ProvenanceEntry[] = keys.length === 0 ? [] : [{ kind: "code", optionId: keys.join(", "), location: ctx.site.location, via: [], absent: true }];
    return { replay: "impossible", certainty: "code", provenance, setting };
  }
  // A call tied to no init: whether recording happens is that init's to decide.
  if (ctx.site.untiedCall === true) return unknownReplay(setting, [untiedCallNote(ctx, "whether recording happens")]);
  // An integration not tied to an init: the rates and switches that decide recording are in that init.
  if (isIntegrationSite(ctx)) {
    return unknownReplay(setting, [{ kind: "unresolved", location: ctx.site.location, text: siteShapeName(ctx), reason: "an integration not tied to an init in the scanned code: that init decides whether recording happens" }]);
  }
  // Recording off in the project, declared or fetched (the switch off, or a sample rate of 0 the SDK
  // acts on): the dashboard can turn it on with no change to the code, so the findings are lowered,
  // never hidden (capped at "unresolved", the project's value in their provenance). A rate of 0 the
  // code may override where the scan cannot read leaves recording "could not tell". Where the code
  // turns recording off as well, the decision rests on the code's evidence (codeRecordingOff).
  const off = projectRecordingOff(ctx);
  if (off !== null && off.off) {
    const provenance = codeRecordingOff(ctx) ?? off.provenance;
    return { replay: "impossible", certainty: "unresolved", provenance, setting: capByGate(setting, provenance) };
  }
  if (off !== null) return unknownReplay(setting, sortProvenance([...off.provenance, ...setting.provenance]));
  const gates = foldGates(ctx, "replay");
  // Recording appears off: never proven, so the concerns are capped, never made protected.
  if (gates.kind === "holds") return { replay: "impossible", certainty: "unresolved", provenance: gates.provenance, setting: capByGate(setting, gates.provenance) };
  if (gates.kind === "unknown") return unknownReplay(setting, sortProvenance([...gates.provenance, ...setting.provenance]));
  const gateConditions = gates.kind === "condition" ? gates.provenance : [];
  const shapes = replayIntegrationShapes(ctx);
  if (shapes.length > 0 && ctx.site.delivery !== "loader-script") {
    const present = shapes.some((id) => {
      const shape = shapeById(ctx, id);
      return shape !== null && integrationCalls(ctx.site, shape).length > 0;
    });
    if (!present && integrationListKnown(ctx, shapes)) {
      // The literal list proves the recorder absent only when nothing in the files read can add or
      // build one untied to this init (an accessor such as getClient()?.addIntegration(...)).
      const elsewhere = absenceOpeners(ctx, shapes).filter((n) => ctx.calledMethods.has(n));
      if (elsewhere.length > 0) {
        return unknownReplay(setting, sortProvenance([
          ...setting.provenance,
          { kind: "unresolved", location: ctx.site.location, text: elsewhere.join(", "), reason: "an integration may be added outside this init: a call that adds or builds one is in the files read" },
        ]));
      }
      const provenance: ProvenanceEntry[] = [{ kind: "code", optionId: "integrations", location: ctx.site.location, via: [] }];
      return { replay: "impossible", certainty: "unresolved", provenance, setting: capByGate(setting, provenance) };
    }
    if (!present) {
      // Closed world: name what was not recognised, so the reader knows what the answer rests on.
      const named = unrecognisedElements(ctx, RECORDER_NOT_NAMED);
      const provenance = sortProvenance([...setting.provenance, ...named]);
      if (setting.state === "protected") return { replay: "impossible", certainty: "unresolved", provenance, setting: capByGate(setting, named) };
      return { replay: "unknown", certainty: "unresolved", provenance, setting };
    }
  }
  const provenance = sortProvenance([...gateConditions, ...setting.provenance]);
  switch (setting.state) {
    case "exposed":
      if (setting.certainty === "dashboard") return { replay: "dashboard-dependent", certainty: "dashboard", provenance, setting };
      if (setting.certainty === "unresolved" || setting.certainty === "heuristic") return { replay: "unknown", certainty: "unresolved", provenance, setting };
      return { replay: "possible", certainty: setting.certainty, provenance, setting };
    case "protected":
      // The rates and calls say no recording: the state stays theirs, the concerns are capped.
      return { replay: "impossible", certainty: "unresolved", provenance, setting };
    case "dashboard-dependent":
      return { replay: "dashboard-dependent", certainty: "dashboard", provenance, setting };
    case "unknown":
      return { replay: "unknown", certainty: "unresolved", provenance, setting };
  }
}

/** Why everything a call tied to no init supplies is at most "unresolved". */
function untiedCallNote(ctx: Ctx, what: string): ProvenanceEntry {
  const method = ctx.site.laterCalls[0]?.method ?? "a later call";
  return { kind: "unresolved", location: ctx.site.location, text: method, reason: `${NO_INIT}: that init decides ${what}` };
}

function siteShapeName(ctx: Ctx): string {
  const shape = shapeById(ctx, ctx.site.shapeId);
  return shape === null ? "an integration" : shapeName(shape);
}

function context(site: InitSite, key: KbLookupKey, kb: KnowledgeBase, config: ToolConfig, calledMethods: ReadonlySet<string>, untied: UntiedEvidence | null, mode: ReadingMode = {}): Ctx {
  return { site, key, kb, config, vendor: vendorOf(kb, site.vendor), calledMethods, untied, floor: mode.floor === true, runsIn: mode.runsIn ?? null };
}

/** The evidence of an init condition fixed to skip the init (A2): the test's line, then each constant's. */
function neverRuns(site: InitSite): ProvenanceEntry[] {
  const out: ProvenanceEntry[] = [];
  for (const c of site.conditions) {
    if (c.never === undefined) continue;
    out.push({ kind: "code", optionId: `the condition is fixed in code: ${c.text}`, location: c.location, via: [] });
    for (const w of c.never) out.push({ kind: "code", optionId: w.name, location: w.location, via: [] });
  }
  return out;
}

/** The SDK-wide answer and its provenance: holds > unknown > condition > not-holds. */
function decideSdk(ctx: Ctx): { sdk: Enablement["sdk"]; provenance: ProvenanceEntry[] } {
  if (ctx.site.untiedCall === true) return { sdk: "unknown", provenance: [untiedCallNote(ctx, "whether the SDK runs")] };
  // A condition the code fixes so that the init never runs: the same evidence as a literal off switch,
  // so the same gate (findings kept, capped; key.embedded and SH-003 not lowered).
  const never = neverRuns(ctx.site);
  if (never.length > 0) return { sdk: "disabled", provenance: never };
  const gates = foldGates(ctx, "sdk");
  if (gates.kind === "holds") return { sdk: "disabled", provenance: gates.provenance };
  if (isIntegrationSite(ctx)) {
    return { sdk: "unknown", provenance: [...gates.provenance, { kind: "unresolved", location: ctx.site.location, text: siteShapeName(ctx), reason: "an integration not tied to an init in the scanned code: that init decides whether the SDK runs" }] };
  }
  if (gates.kind === "unknown") return { sdk: "unknown", provenance: gates.provenance };
  if (gates.kind === "condition") return { sdk: "conditional", provenance: gates.provenance };
  return { sdk: "enabled", provenance: [] };
}

/**
 * `calledMethods`: the watched names (`watchedCallNames(kb)`) mentioned anywhere in the files read,
 * called or not (a call, a member read such as `.bind`, an import), plus the export names of the
 * integration-role sites the pipeline found. Closed world: a lifting call, an adder or builder of
 * integrations, or a start call that is not tied to the init keeps an absence-based conclusion
 * ("the switch holds", "recording impossible", "no start call") from being drawn.
 */
export function computeEnablement(
  site: InitSite,
  key: KbLookupKey,
  kb: KnowledgeBase,
  config: ToolConfig,
  calledMethods: ReadonlySet<string> = NO_METHODS,
  untied: UntiedEvidence | null = null,
  mode: ReadingMode = {},
): Enablement {
  if (site.inString) return { sdk: "conditional", replay: "unknown", startsAtLoad: null, provenance: [] };
  const ctx = context(site, key, kb, config, calledMethods, untied, mode);
  const sdk = decideSdk(ctx);
  // The SDK appears off: recording too. Whether it starts at load is not known (an "off" is never proven).
  if (sdk.sdk === "disabled") return { sdk: "disabled", replay: "impossible", startsAtLoad: null, provenance: sortProvenance(sdk.provenance) };
  const replay = decideReplay(ctx);
  // Recording that could happen is not "possible" while the SDK itself may be off.
  const replayState = sdk.sdk === "unknown" && replay.replay === "possible" ? "unknown" : replay.replay;
  return {
    sdk: sdk.sdk,
    replay: replayState,
    startsAtLoad: startConditions(site).length > 0 || sdk.sdk === "unknown" ? null : true,
    provenance: sortProvenance([...sdk.provenance, ...replay.provenance]),
  };
}

/** At most "unresolved" for a state that is not "protected" (an SDK that may be off sends nothing). */
function capUnresolved(setting: EffectiveSetting, extra: readonly ProvenanceEntry[]): EffectiveSetting {
  if (setting.state === "protected") return setting;
  return { ...setting, certainty: weakest(setting.certainty, "unresolved"), provenance: sortProvenance([...setting.provenance, ...extra]) };
}

/**
 * Every concern but own.payload, as its own values give it. A gate that makes the SDK or recording
 * appear off changes only the certainty (capped at "unresolved") and the provenance (the gate's
 * evidence) of the concerns it bears on, never their state (capByGate); key.embedded is never
 * capped (a key in the source matters whether or not the SDK runs, SH-003).
 */
export function computeEffective(
  site: InitSite,
  key: KbLookupKey,
  kb: KnowledgeBase,
  config: ToolConfig,
  enablement: Enablement,
  calledMethods: ReadonlySet<string> = NO_METHODS,
  untied: UntiedEvidence | null = null,
  mode: ReadingMode = {},
): EffectiveSetting[] {
  const concerns = CONCERNS.filter((c) => c !== "own.payload");
  if (site.inString) {
    const note: ProvenanceEntry = { kind: "unresolved", location: site.location, text: "snippet inside a string", reason: "a snippet inside a string literal is listed, not analysed" };
    return concerns.map((concern) => ({ concern, state: "unknown", decidedBy: { rule: "code-only", winner: "none" }, certainty: "unresolved", provenance: [note], options: [] }));
  }
  const ctx = context(site, key, kb, config, calledMethods, untied, mode);
  const replay = decideReplay(ctx);
  const sdkOff = enablement.sdk === "disabled" ? enablement.provenance : null;
  const sdkUnknown = enablement.sdk === "unknown" ? enablement.provenance.filter((p) => p.kind === "unresolved") : null;
  return concerns.map((concern): EffectiveSetting => {
    const out = settingWithReplay(ctx, concern, replay);
    if (concern === "key.embedded") return out;
    if (sdkOff !== null) return capByGate(out, sdkOff);
    return sdkUnknown !== null ? capUnresolved(out, sdkUnknown) : out;
  });
}

function settingWithReplay(ctx: Ctx, concern: Concern, replay: ReplayDecision): EffectiveSetting {
  if (concern === "replay.enabled") {
    // Recording that the replay decision leaves open is never shown more certain than that decision.
    return replay.replay === "unknown" && replay.setting.state !== "protected" ? capUnresolved(replay.setting, replay.provenance) : replay.setting;
  }
  const setting = settingFor(ctx, concern);
  if (concern.startsWith(REPLAY_PREFIX) && setting.options.length > 0) {
    // Recording appears not to happen: the concern keeps its own state, capped.
    if (replay.replay === "impossible") return capByGate(setting, replay.provenance);
    // Recording left open (an off switch with an untied lift, an element the knowledge base does not
    // name): a concern that depends on the dashboard is no more certain than that decision either,
    // so never more certain than under a recording switch that holds. An exposed one is capped just
    // below; an unknown one is already "unresolved".
    if (replay.replay === "unknown" && setting.state === "dashboard-dependent") return capUnresolved(setting, replay.provenance);
    // Exposed only if recording happens: as certain as the weaker of the two.
    if (setting.state === "exposed") {
      return { ...setting, certainty: weakest(setting.certainty, replay.certainty), provenance: sortProvenance([...setting.provenance, ...replay.provenance]) };
    }
  }
  return setting;
}

// ---------------------------------------------------------------------------------------------
// Destination

type HostRead = { kind: "host"; host: string } | { kind: "site"; region: KbRegion } | { kind: "relative" } | { kind: "unknown" };

/** The region row a site value selects, written exactly as the row lists it (KbRegion.siteValues). */
function siteRegion(vendor: KbVendor | null, value: string): KbRegion | null {
  return (vendor?.regions ?? []).find((r) => r.siteValues?.includes(value) === true) ?? null;
}

/** The vendor's cloud in the region a site value selects; the intake host when the row names exactly one. */
function siteDestination(region: KbRegion): Destination {
  const hosts = region.hosts ?? [];
  return { kind: "vendor-cloud", region: region.status === "unverified" ? "unknown" : region.region, host: hosts.length === 1 ? (hosts[0] as string) : null };
}

function hostReads(read: PathRead, vendor: KbVendor | null = null): HostRead[] {
  const out: HostRead[] = [];
  for (const leaf of read.leaves) {
    const s = literalString(leaf);
    const site = s === null ? null : siteRegion(vendor, s);
    const host = s === null ? null : hostOf(s);
    if (site !== null) out.push({ kind: "site", region: site });
    else if (host !== null) out.push({ kind: "host", host });
    else if (s !== null && (s.startsWith("/") || s.startsWith("."))) out.push({ kind: "relative" });
    else out.push({ kind: "unknown" });
  }
  if (read.blockers.length > 0) out.push({ kind: "unknown" });
  return out;
}

const UNKNOWN_DESTINATION: Destination = { kind: "unknown", region: "unknown", host: null };

function regionFor(vendor: KbVendor | null, host: string): Destination {
  for (const region of vendor?.regions ?? []) {
    if (region.hostPattern.split("|").some((p) => hostMatches(p, host))) {
      return { kind: "vendor-cloud", region: region.status === "unverified" ? "unknown" : region.region, host };
    }
  }
  return { kind: "other-host", region: "unknown", host };
}

/**
 * The one destination the readable values agree on; "conditional" when another value the scan cannot
 * read may be used instead (`process.env.HOST || "<literal>"`, contract change c7): the region is then
 * not a fact. Values that disagree, or none readable, give "unknown".
 */
function destinationOf(vendor: KbVendor | null, reads: readonly HostRead[]): Destination | null {
  if (reads.length === 0) return null;
  const results = reads.flatMap((r): Destination[] => {
    if (r.kind === "host") return [regionFor(vendor, r.host)];
    if (r.kind === "site") return [siteDestination(r.region)];
    if (r.kind === "relative") return [{ kind: "other-host", region: "unknown", host: null }];
    return [];
  });
  const distinct = new Set(results.map((d) => `${d.kind}\0${d.region}\0${d.host ?? ""}`));
  if (distinct.size !== 1) return UNKNOWN_DESTINATION;
  const d = results[0] as Destination;
  return results.length === reads.length ? d : { ...d, conditional: true };
}

const EMPTY_CONFIG: ToolConfig = {
  file: null,
  include: [],
  exclude: [],
  declared: { distribution: null, consentRequired: null, requireRegion: null, sensitivePaths: null, dashboard: {} },
  rules: {},
  experimental: false,
};

/**
 * Where the init sends data: a proxy option wins over a region option, which wins over a URL-shaped
 * key (a DSN). With no value in code, the region option's verified default is used when `key` is given.
 * Only the host is kept, never a path, a query or user info.
 */
export function computeDestination(site: InitSite, kb: KnowledgeBase, key?: KbLookupKey): Destination {
  if (site.inString) return UNKNOWN_DESTINATION;
  const vendor = vendorOf(kb, site.vendor);
  if (vendor === null) return UNKNOWN_DESTINATION;
  const lookupKey: KbLookupKey = key ?? { vendor: site.vendor, defaultsPackage: site.package, version: null, delivery: site.delivery, defaultsDate: null };
  const ctx: Ctx = { site, key: lookupKey, kb, config: EMPTY_CONFIG, vendor, calledMethods: NO_METHODS, untied: null, floor: false, runsIn: null };
  for (const concern of ["transport.proxy", "transport.region"] as const) {
    for (const option of optionsForConcern(kb, site.vendor, concern, site.shapeId)) {
      const d = destinationOf(vendor, hostReads(readOption(ctx, option), vendor));
      if (d !== null) return d;
    }
  }
  for (const option of optionsForConcern(kb, site.vendor, "key.embedded", site.shapeId)) {
    const read = readOption(ctx, option);
    const urlLike = read.leaves.filter((l) => (literalString(l) ?? "").includes("://"));
    if (urlLike.length > 0) {
      // A key that can also take another value (an environment variable, an expression) makes the
      // literal's region conditional, never a fact (contract change c7).
      const other: HostRead[] = read.blockers.length > 0 || read.leaves.length > urlLike.length ? [{ kind: "unknown" }] : [];
      const d = destinationOf(vendor, [...hostReads({ leaves: urlLike, blockers: [], partlyUnset: false }), ...other]);
      if (d !== null) return d;
    }
    if (read.blockers.length > 0 || read.leaves.some((l) => literalString(l) === null)) return UNKNOWN_DESTINATION;
  }
  if (key !== undefined) {
    for (const option of optionsForConcern(kb, site.vendor, "transport.region", site.shapeId)) {
      const lookup = lookupDefault(kb, key, option.id);
      if (lookup.found === "none" || lookup.status === null || lookup.status === "unverified") continue;
      const site = typeof lookup.value === "string" ? siteRegion(vendor, lookup.value) : null;
      if (site !== null) return siteDestination(site);
      const host = typeof lookup.value === "string" ? hostOf(lookup.value) : null;
      if (host !== null) return regionFor(vendor, host);
    }
  }
  return UNKNOWN_DESTINATION;
}
