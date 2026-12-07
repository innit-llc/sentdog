// Reading resolved values for the effective configuration.
//
// Everything here is pure: it walks ResolvedValue trees produced by the resolver and evaluates the
// knowledge base's small vocabulary of risky values (RiskyPredicate). Nothing reads the target.

import type { CalleeRef, InitShapeMatch, InitSite, KbInitShape, ResolvedValue, RiskyPredicate, SourceLocation } from "../types.ts";
import { exportPathMatch } from "../kb/lookup.ts";
import { spreadAlternatives } from "../resolve/resolve.ts";

/** What a property path gives in a resolved value. */
export interface PathRead {
  /** Values found at the path; one-of alternatives are expanded. */
  leaves: ResolvedValue[];
  /** Values that stopped the walk before the path ended (env, unknown, calls, opaque spreads). */
  blockers: ResolvedValue[];
  /** True when at least one alternative does not set the path at all. */
  partlyUnset: boolean;
  /**
   * The blockers met under a key the path names (`telemetry: build(p)`, or a spread inside the object
   * written there), not at the root of the read (`...cfg` beside the path's first key), each with
   * where that key is written (the innermost such key): where the option would be written. `whole`:
   * the blocker is the whole value written at that key (`telemetry: build(p)`), not an unknown entry
   * of the object written there (`rrwebConfig: { ...shared }`). Absent when none.
   */
  keyed?: readonly { value: ResolvedValue; keyAt: SourceLocation; whole: boolean }[];
  /**
   * The blockers that are unknown entries of an object the path walks through (a spread, a computed
   * key), not a whole value the walk could not enter. Absent when none.
   */
  entries?: ReadonlySet<ResolvedValue>;
  /**
   * Leaves written before an unknown entry of their object (`{ maskAllText: false, ...opts }`): the
   * entries that may replace each (the mirror of a key written after a spread). Absent when none.
   */
  shadowed?: ReadonlyMap<ResolvedValue, readonly ResolvedValue[]>;
  /**
   * Values written at the path that the SDK takes `?? the project's` (null, undefined, a rate it
   * discards): not among the leaves, so the option reads as unset there; kept to say where they are
   * written. Absent when none.
   */
  fellThrough?: readonly ResolvedValue[];
  /**
   * Values written `undefined` (or `void 0`) at the path: read as unset (not leaves), as an option left
   * out is; kept for a row whose SDK passes a written key on as written (KbCombine.passThrough), where
   * the two differ. Absent when none.
   */
  writtenUndefined?: readonly ResolvedValue[];
}

const EMPTY_READ: PathRead = { leaves: [], blockers: [], partlyUnset: true };

export function mergeReads(reads: readonly PathRead[]): PathRead {
  if (reads.length === 0) return EMPTY_READ;
  const shadowed = new Map<ResolvedValue, readonly ResolvedValue[]>();
  for (const r of reads) for (const [leaf, by] of r.shadowed ?? []) shadowed.set(leaf, by);
  const keyed = reads.flatMap((r) => r.keyed ?? []);
  const entries = new Set(reads.flatMap((r) => [...(r.entries ?? [])]));
  const writtenUndefined = reads.flatMap((r) => r.writtenUndefined ?? []);
  return {
    leaves: reads.flatMap((r) => r.leaves),
    blockers: reads.flatMap((r) => r.blockers),
    partlyUnset: reads.some((r) => r.partlyUnset),
    ...(shadowed.size > 0 ? { shadowed } : {}),
    ...(keyed.length > 0 ? { keyed } : {}),
    ...(entries.size > 0 ? { entries } : {}),
    ...(writtenUndefined.length > 0 ? { writtenUndefined } : {}),
  };
}

/** Status of a read: set somewhere, not set anywhere, or not knowable. */
export function readStatus(read: PathRead): "set" | "unset" | "unknown" {
  if (read.leaves.length > 0) return "set";
  if (read.blockers.length > 0) return "unknown";
  return "unset";
}

/**
 * An object's property at `path`, where `base` is what holds when the object does not set its first
 * key (nothing, for an object read on its own; the object it is spread into, for an alternative of a
 * conditional spread). Conditional spreads are applied in written order, each alternative over what
 * held before it; the resolver has already removed from them the keys written after the spread. An
 * unknown entry (a spread, a computed key) blocks a key unless the key is written after it (`overrides`).
 */
function readObject(value: Extract<ResolvedValue, { kind: "object" }>, path: readonly string[], base: PathRead): PathRead {
  const [head, ...rest] = path;
  const prop = value.properties.find((p) => p.key === head);
  let read = prop === undefined ? base : underKey(readPath(prop.value, rest), prop.keyAt);
  const blocking: ResolvedValue[] = [];
  // A key written after every unknown entry of the object is its value whatever they hold.
  const fixed = head !== undefined && (value.overrides ?? []).includes(head);
  for (const o of value.opaque) {
    const alternatives = spreadAlternatives(o);
    if (alternatives === null) {
      if (!fixed) blocking.push(o);
      continue;
    }
    const before = read;
    read = mergeReads(alternatives.map((a) => overlay(a, path, before)));
  }
  if (blocking.length === 0) return read;
  // An unknown spread may set the property too: it blocks a definite "unset", and it may replace
  // every value the read found so far (written before it).
  const shadowed = new Map<ResolvedValue, readonly ResolvedValue[]>(read.shadowed ?? []);
  for (const leaf of read.leaves) shadowed.set(leaf, [...(shadowed.get(leaf) ?? []), ...blocking]);
  const entries = new Set([...(read.entries ?? []), ...blocking]);
  return { leaves: read.leaves, blockers: [...read.blockers, ...blocking], partlyUnset: read.partlyUnset, shadowed, entries, ...(read.keyed !== undefined ? { keyed: read.keyed } : {}), ...(read.writtenUndefined !== undefined ? { writtenUndefined: read.writtenUndefined } : {}) };
}

/** A read of the value written at a key the path names: every blocker in it is met under that key. */
function underKey(read: PathRead, keyAt: SourceLocation): PathRead {
  if (read.blockers.length === 0) return read;
  const inner = read.keyed ?? [];
  const known = new Set(inner.map((k) => k.value));
  return { ...read, keyed: [...inner, ...read.blockers.filter((b) => !known.has(b)).map((value) => ({ value, keyAt, whole: read.entries?.has(value) !== true }))] };
}

function overlay(a: ResolvedValue | null, path: readonly string[], base: PathRead): PathRead {
  if (a === null) return base;
  const alternatives = spreadAlternatives(a);
  if (alternatives !== null) return mergeReads(alternatives.map((x) => overlay(x, path, base)));
  return a.kind === "object" ? readObject(a, path, base) : base;
}

/** Walks `path` (property names) through a resolved value. Never evaluates code. */
export function readPath(value: ResolvedValue | null, path: readonly string[]): PathRead {
  if (value === null) return EMPTY_READ;
  if (value.kind === "one-of") return mergeReads(value.options.map((o) => readPath(o, path)));
  if (value.kind === "undefined") return path.length === 0 ? { ...EMPTY_READ, writtenUndefined: [value] } : EMPTY_READ;
  if (path.length === 0) {
    if (value.kind === "literal" && value.value === null) return { leaves: [value], blockers: [], partlyUnset: false };
    return { leaves: [value], blockers: [], partlyUnset: false };
  }
  if (value.kind === "object") return readObject(value, path, EMPTY_READ);
  if (value.kind === "literal" && value.value === null) return EMPTY_READ;
  if (value.kind === "literal" || value.kind === "regex" || value.kind === "array" || value.kind === "template" || value.kind === "function") {
    // A property of a primitive, an array or a function: not a configuration object.
    return EMPTY_READ;
  }
  return { leaves: [], blockers: [value], partlyUnset: false };
}

/** The source text a value can be shown as (for unresolved provenance). */
export function valueText(value: ResolvedValue): string {
  switch (value.kind) {
    case "literal":
      return JSON.stringify(value.value);
    case "undefined":
      return "undefined";
    case "regex":
      return `/${value.pattern}/${value.flags}`;
    case "template":
      return "`...`";
    case "object":
      return "{...}";
    case "array":
      return "[...]";
    case "one-of":
      return value.testText;
    case "env":
      return `${value.source}.${value.name}`;
    case "call":
      return `${[value.callee.module ?? "", ...value.callee.path].filter(Boolean).join(".")}(...)`;
    case "function":
      return "function";
    case "unknown":
      return value.text;
  }
}

export function locationOf(value: ResolvedValue): SourceLocation {
  return value.origin.at;
}

/** A string a value certainly is, or null. */
export function literalString(value: ResolvedValue): string | null {
  if (value.kind === "literal" && typeof value.value === "string") return value.value;
  if (value.kind === "template" && value.expressions.length === 0) return value.quasis.join("");
  return null;
}

const BROAD_SELECTORS = new Set(["*", "body", "html", ":root", "html *", "body *", "html, body", "body, html"]);
/** The comma parts of a block selector that select every image (A8: `img`, `*`; broad selectors are checked apart). */
const IMAGE_SELECTORS = new Set(["img", "*"]);
const BROAD_URL_STRINGS = new Set(["", "/", "http", "https", "http:", "https:", "http://", "https://"]);
const BROAD_REGEX_SOURCES = new Set([".*", ".+", "^.*$", "^.+$", ".", "^", "", "(.*)", "^(.*)$", "[\\s\\S]*"]);

function isBroadSelector(s: string): boolean {
  const parts = s.split(",").map((p) => p.trim().toLowerCase());
  return BROAD_SELECTORS.has(s.trim().toLowerCase()) || parts.some((p) => BROAD_SELECTORS.has(p));
}

/** true, false, or null when the value cannot be compared statically. */
export function evalPredicate(pred: RiskyPredicate, value: ResolvedValue): boolean | null {
  switch (pred.op) {
    case "unset":
      return value.kind === "undefined";
    case "present":
      return value.kind !== "undefined";
    case "equals":
    case "not-equals": {
      let eq: boolean | null;
      if (value.kind === "literal") eq = value.value === pred.value;
      else if (value.kind === "undefined") eq = pred.value === null ? false : false;
      else if (value.kind === "template" && value.expressions.length === 0) eq = value.quasis.join("") === pred.value;
      else if (value.kind === "object" || value.kind === "array" || value.kind === "function" || value.kind === "regex") eq = false;
      else eq = null;
      if (eq === null) return null;
      return pred.op === "equals" ? eq : !eq;
    }
    case "greater-than":
      if (value.kind === "literal") return typeof value.value === "number" ? value.value > pred.value : false;
      if (value.kind === "undefined") return false;
      return null;
    case "non-empty":
      if (value.kind === "literal") {
        if (typeof value.value === "string") return value.value.length > 0;
        if (typeof value.value === "number") return true;
        return value.value === true;
      }
      if (value.kind === "undefined") return false;
      if (value.kind === "array") return value.elements.length > 0;
      if (value.kind === "object") return value.properties.length > 0 || (value.opaque.length > 0 ? null : false);
      if (value.kind === "function" || value.kind === "regex") return true;
      if (value.kind === "template") return value.quasis.join("").length > 0 || null;
      return null;
    case "member-equals": {
      // An object whose member at the path is the literal value; any other object is not decided here.
      if (value.kind !== "object") return value.kind === "unknown" || value.kind === "call" ? null : false;
      let cur: ResolvedValue | undefined = value;
      for (const key of pred.path) {
        if (cur?.kind !== "object") return null;
        const prop: ResolvedValue | undefined = cur.properties.find((x) => x.key === key)?.value;
        if (prop === undefined) return null;
        cur = prop;
      }
      return cur?.kind === "literal" && cur.value === pred.value ? true : null;
    }
    case "includes": {
      // A list with an element equal to one of the values; an element that is no literal leaves it open.
      if (value.kind !== "array") return value.kind === "unknown" || value.kind === "call" || value.kind === "env" || value.kind === "one-of" ? null : false;
      return anyOf(value.elements, (e) => {
        if (e.kind === "literal") return pred.values.includes(e.value);
        const s = literalString(e);
        if (s !== null) return pred.values.includes(s);
        return null;
      });
    }
    case "omits": {
      if (value.kind !== "array") return value.kind === "unknown" || value.kind === "call" || value.kind === "env" || value.kind === "one-of" ? null : false;
      const held = new Set<string | number | boolean | null>();
      let unread = false;
      for (const e of value.elements) {
        if (e.kind === "literal") held.add(e.value);
        else {
          const s = literalString(e);
          if (s !== null) held.add(s);
          else unread = true;
        }
      }
      if (pred.values.every((v) => held.has(v))) return false;
      return unread ? null : true;
    }
    case "broad-selector": {
      const s = literalString(value);
      if (s !== null) return isBroadSelector(s);
      if (value.kind === "array") return anyOf(value.elements, (e) => evalPredicate(pred, e));
      if (value.kind === "undefined" || (value.kind === "literal" && value.value !== null && typeof value.value !== "string")) return false;
      return null;
    }
    case "narrow-selector": {
      const s = literalString(value);
      if (s !== null) return s.trim() !== "" && !isBroadSelector(s);
      if (value.kind === "array") {
        const broad = value.elements.map((e) => evalPredicate({ op: "broad-selector" }, e));
        if (broad.some((b) => b === true)) return false;
        return broad.length > 0 && broad.every((b) => b === false) ? true : null;
      }
      if (value.kind === "undefined" || (value.kind === "literal" && value.value === null)) return false;
      return null;
    }
    case "misses-images": {
      // An empty string or anything but a string literal is not compared.
      const s = literalString(value);
      if (s !== null) {
        if (s.trim() === "") return null;
        return !s.split(",").some((part) => IMAGE_SELECTORS.has(part.trim().toLowerCase())) && !isBroadSelector(s);
      }
      if (value.kind === "undefined" || (value.kind === "literal" && value.value === null)) return false;
      return null;
    }
    case "broad-url-match": {
      const s = literalString(value);
      if (s !== null) return BROAD_URL_STRINGS.has(s.trim().toLowerCase());
      if (value.kind === "regex") return BROAD_REGEX_SOURCES.has(value.pattern);
      if (value.kind === "array") return anyOf(value.elements, (e) => evalPredicate(pred, e));
      if (value.kind === "undefined" || value.kind === "literal") return false;
      return null;
    }
  }
}

function anyOf(values: readonly ResolvedValue[], f: (v: ResolvedValue) => boolean | null): boolean | null {
  let unknown = false;
  for (const v of values) {
    const r = f(v);
    if (r === true) return true;
    if (r === null) unknown = true;
  }
  return unknown ? null : false;
}

/** Any of the predicates holds: true; none can: false; otherwise null. */
export function isRisky(preds: readonly RiskyPredicate[], value: ResolvedValue): boolean | null {
  let unknown = false;
  for (const p of preds) {
    const r = evalPredicate(p, value);
    if (r === true) return true;
    if (r === null) unknown = true;
  }
  return unknown ? null : false;
}

/** A plain value (from a KB default or a declared setting) as a resolved literal. */
export function syntheticValue(v: unknown, at: SourceLocation): ResolvedValue {
  const origin = { at, via: [] };
  if (v === undefined) return { kind: "undefined", origin };
  if (v === null || typeof v === "string" || typeof v === "number" || typeof v === "boolean") return { kind: "literal", value: v, origin };
  if (Array.isArray(v)) return { kind: "array", elements: v.map((e) => syntheticValue(e, at)), origin };
  if (typeof v === "object") {
    return {
      kind: "object",
      properties: Object.entries(v as Record<string, unknown>).map(([key, val]) => ({ key, value: syntheticValue(val, at), keyAt: at })),
      opaque: [],
      origin,
    };
  }
  return { kind: "unknown", reason: "expression", text: String(v), origin };
}

/** A declared value (always a string in the configuration file) read as the value it names. */
export function parseDeclared(s: string): string | number | boolean | null {
  const t = s.trim();
  if (t === "true") return true;
  if (t === "false") return false;
  if (t === "null") return null;
  if (t !== "" && /^-?\d+(\.\d+)?$/.test(t)) return Number(t);
  return s;
}

// ---------------------------------------------------------------------------------------------
// Callees and init shapes

function samePath(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

function importMatches(module: string, importFrom: readonly string[]): boolean {
  return importFrom.some((m) => module === m || module.startsWith(`${m}/`));
}

/** Whether a resolved callee is the call or constructor of an init (or integration) shape. */
export function calleeMatchesShape(callee: CalleeRef, isNew: boolean, shape: KbInitShape): boolean {
  const m: InitShapeMatch | undefined = shape.match;
  if (m === undefined || (m.kind !== "call" && m.kind !== "new")) return false;
  if ((m.kind === "new") !== isNew) return false;
  if (callee.module === null) return m.globalPaths.some((p) => samePath(p, callee.path));
  return importMatches(callee.module, shape.importFrom) && exportPathMatch(m.exportPaths, callee.path) !== null;
}

/** The calls of an integration shape attached to an init: in its config and in addIntegration-like later calls. */
export function integrationCalls(site: InitSite, shape: KbInitShape): Extract<ResolvedValue, { kind: "call" }>[] {
  const out: Extract<ResolvedValue, { kind: "call" }>[] = [];
  for (const call of site.integrations) if (calleeMatchesShape(call.callee, call.isNew, shape)) out.push(call);
  for (const later of site.laterCalls) {
    for (const arg of laterArgCalls(later.args)) {
      if (calleeMatchesShape(arg.callee, arg.isNew, shape)) out.push(arg);
    }
  }
  return out;
}

/**
 * The calls a later call takes: an argument that is a call (`addIntegration(Replay())`), or a call
 * held by a property of an object argument (`addPlugin({ plugin: FormTrackingPlugin() })`), one level,
 * only when that object is the call's one argument: a further argument may name the clients it acts
 * on (a list of trackers), which is not read, so the call is never counted for this one.
 */
export function laterArgCalls(args: readonly ResolvedValue[]): Extract<ResolvedValue, { kind: "call" }>[] {
  const out: Extract<ResolvedValue, { kind: "call" }>[] = [];
  for (const a of args) {
    if (a.kind === "call") out.push(a);
    else if (a.kind === "object" && args.length === 1) for (const p of a.properties) if (p.value.kind === "call") out.push(p.value);
  }
  return out;
}

/** The config argument index of a call or constructor shape. */
export function shapeConfigIndex(shape: KbInitShape): number | null {
  const m = shape.match;
  if (m !== undefined && (m.kind === "call" || m.kind === "new")) return m.configArgIndex;
  // A draft may describe the index in prose; only a number is usable.
  return typeof shape.configArgIndex === "number" ? shape.configArgIndex : null;
}

// ---------------------------------------------------------------------------------------------
// Globs and hosts

/** A small glob: `**` any directories, `*` within one path segment, `?` one character, `{a,b}` alternatives. */
export function globToRegExp(glob: string): RegExp {
  let re = "";
  let i = 0;
  while (i < glob.length) {
    const c = glob[i] as string;
    if (c === "*") {
      if (glob[i + 1] === "*") {
        const slash = glob[i + 2] === "/";
        re += slash ? "(?:[^/]+/)*" : ".*";
        i += slash ? 3 : 2;
        continue;
      }
      re += "[^/]*";
    } else if (c === "?") re += "[^/]";
    else if (c === "{") {
      const end = glob.indexOf("}", i);
      if (end > i) {
        const alts = glob.slice(i + 1, end).split(",").map((a) => globToRegExp(a).source.slice(1, -1));
        re += `(?:${alts.join("|")})`;
        i = end + 1;
        continue;
      }
      re += "\\{";
    } else re += c.replace(/[.+^$()|[\]\\]/g, "\\$&");
    i += 1;
  }
  return new RegExp(`^${re}$`);
}

/**
 * A path entry of the configuration file (declared.sensitivePaths): a glob from the target root that
 * also covers every file under the folder it names, so `src/billing`, `src/billing/` and
 * `./src/billing` mean the files under `src/billing` as well; `.` or `./` is the whole target.
 */
export function pathEntryRegExp(entry: string): RegExp {
  const e = entry.trim().replace(/^(?:\.\/+)+/, "").replace(/\/+$/, "");
  if (e === "" || e === ".") return /^/;
  return new RegExp(`^${globToRegExp(e).source.slice(1, -1)}(?:/.*)?$`);
}

/** The host of a URL or DSN (no user info, port, path or query), or null. */
export function hostOf(url: string): string | null {
  const m = /^[a-z][a-z0-9+.-]*:\/\/(?:[^@/?#]*@)?([^/:?#]+)/i.exec(url.trim());
  if (m !== null) return (m[1] as string).toLowerCase();
  const bare = /^\/\/(?:[^@/?#]*@)?([^/:?#]+)/.exec(url.trim());
  if (bare !== null) return (bare[1] as string).toLowerCase();
  return null;
}

/** A host pattern from the knowledge base, where `*` stands for part of one DNS label. */
export function hostMatches(pattern: string, host: string): boolean {
  const p = pattern.trim().toLowerCase();
  if (!/^[a-z0-9*.-]+$/.test(p)) return false;
  const re = new RegExp(`^${p.replace(/\./g, "\\.").replace(/\*/g, "[^.]*")}$`);
  return re.test(host);
}
