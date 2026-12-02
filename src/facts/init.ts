// Stage 6: find init sites and the later calls that change them.
//
// Contract:
// - Matches KbInitShape.match (call, new, JSX provider with configProp / keyProp, CDN script tag,
//   snippet) against calls resolved to a CalleeRef; the vendor package of an import is the
//   longest initShapes[].importFrom entry that matches the import source.
// - Resolves the config and key arguments with the Resolver; collects integration calls inside the
//   config (e.g. replayIntegration({...})) and the later calls on the same instance
//   (set_config, startSessionRecording, addIntegration, start, flush, ...), also across files when the
//   instance is an imported singleton. A later call is positive evidence only where its file counts
//   for the init (`FindInitOptions.counts`: the pipeline passes EvidenceReach.countsFor, the init's
//   own file or a file one entry reaches together with the init's file); any other candidate call is
//   reported through `onNotCounted` and stays an untied mention, which can only lower certainty; a
//   call tied to no init is a site of its own.
// - Attaches enclosing conditions to the init and to each later call.
// - A snippet inside a string literal gives an InitSite with inString: true and nothing resolved.
// - Output sorted by InitSite.id; ids are deterministic.
//
// How the knowledge base drives this (no vendor name is written in this file):
// - A call/new/jsx shape matches by export path (imports) or global path (CDN, snippet). A call
//   shape whose matched call sits inside the config of another init of the same vendor, or inside
//   the arguments of a later call, is an integration of that init, not a site of its own.
// - An assign shape is a site where a script assigns an object to one of its global paths
//   (`X.init = { ... }`, `window._xConfig = { ... }`, a classic script's top-level `var _xConfig =
//   { ... }`): the assigned object is the config, the delivery is "snippet", and the root name must
//   not be a local binding or an import.
// - script-src and snippet shapes are delivery evidence: a global init call takes its shape id,
//   delivery and script URL from the evidence in its own file first, then anywhere in the target.
//   A Loader Script (delivery "loader-script") with no init call of its vendor is a site itself.
// - Later calls are calls on the vendor's instance whose method (the path after the instance root,
//   joined with ".") is named by a later-role shape or by an option locator of kind "later-call".
// - Optional match fields this file reads beyond src/types.ts (a contract change requested by
//   group b): call/new `role` ("init" | "later"), `files`, `unlessFiles`, `unlessConfigKeys`, `whenConfigKeys`;
//   jsx `requiredProp`; script-src `delivery`.

import type { File as BabelFile, Node as BabelNode } from "@babel/types";
import type {
  CalleeRef,
  ConditionFact,
  Delivery,
  ElementFact,
  EnclosingContext,
  FileFacts,
  InitShapeMatch,
  InitSite,
  KbInitShape,
  KbVendor,
  KnowledgeBase,
  LaterCall,
  RelPath,
  ResolvedProperty,
  ResolvedValue,
  Resolver,
  SourceLocation,
  ValueOrigin,
  VendorId,
} from "../types.ts";
import { compareLocations, isFunctionNode, keyName, locOf, textOf, unwrap, walk } from "./ast.ts";
import { conditionFolder, enclosingConditions, markupConditions } from "./conditions.ts";
import { snippetPatterns } from "./facts.ts";
import { isLocalQueueStub, StaticResolver } from "../resolve/resolve.ts";
import { typedParameterCallee } from "./call-sites.ts";
import { exportPathMatch } from "../kb/lookup.ts";
import { argumentsOf, commandCallee, commandInstances } from "./command.ts";
// The presence list is read as data here (src/presence/presence.ts reads it too and imports the
// prefilter, which imports this module through effective.ts).
import presenceList from "../../kb/presence/list.json" with { type: "json" };

// ---------------------------------------------------------------------------------------------
// Match fields read beyond the contract (requested as a contract change; absent fields keep the
// contract's meaning).

type CallMatch = Extract<InitShapeMatch, { kind: "call" | "new" }> & {
  /** "later": the call changes an existing instance (set_config, addIntegration); default "init". */
  role?: "init" | "later" | "integration";
  /** The shape applies only in files whose path ends with one of these (glob `*` within a name). */
  files?: string[];
  /** The shape does not apply when one of these files exists next to the matched call's file. */
  unlessFiles?: string[];
  /** The shape does not apply when the resolved config has (or may have) one of these keys. */
  unlessConfigKeys?: string[];
};
type JsxMatch = Extract<InitShapeMatch, { kind: "jsx" }> & {
  /** The shape applies when this prop is present, and then wins over shapes without it. */
  requiredProp?: string | null;
};
type ScriptMatch = Extract<InitShapeMatch, { kind: "script-src" }> & { delivery?: Delivery };
type AssignMatch = Extract<InitShapeMatch, { kind: "assign" }>;

interface ShapeRef {
  vendor: VendorId;
  shape: KbInitShape;
}

interface VendorPrep {
  vendor: KbVendor;
  /** Export-path prefixes and global-path prefixes after which a method name starts. */
  moduleRoots: string[][];
  globalRoots: string[][];
  laterMethods: Set<string>;
  /**
   * Methods that the knowledge base names only on instances of given shapes (every later-call
   * locator of the method has `onShapes`): the roots those instances have. `Sentry.flush()` on the
   * module is then no replay `flush()` (run 1 defect: it was taken for an init site).
   */
  instanceRoots: Map<string, string[][]>;
  /** Fallback delivery for a global init with no evidence: the least certain the vendor has. */
  fallbackDelivery: Delivery;
  fallbackShape: string | null;
  scriptShapes: { shape: KbInitShape; match: ScriptMatch; res: RegExp[] }[];
}

interface Prep {
  /** Init and integration call shapes by kind and global path ("call\0Sentry.init"), for calls recognised by name (NEW-Q). */
  globalByName: Map<string, ShapeRef>;
  /** Shapes matched beside another vendor's at the same call (InitShapeMatch.alongside), by kind and global path. */
  alongside: Map<string, ShapeRef[]>;
  /** importFrom entries, longest first. */
  entries: string[];
  byEntry: Map<string, ShapeRef[]>;
  callShapes: ShapeRef[];
  jsxShapes: ShapeRef[];
  /** Assign shapes with their global paths (window, globalThis, self dropped), and the first names of those paths. */
  assignShapes: { ref: ShapeRef; paths: string[][] }[];
  assignRoots: string[];
  vendors: Map<VendorId, VendorPrep>;
  /**
   * Script URLs that name a vendor by themselves: every script-src pattern that needs no attribute,
   * and every script form of the presence list (a product the release lists, a judged vendor's own
   * setup). A shape known by an attribute never takes one of another vendor's (scriptShapeMatches).
   */
  urlOwners: { vendor: string; re: RegExp }[];
}

const PREP_CACHE = new WeakMap<KnowledgeBase, Prep>();
const DELIVERY_UNCERTAINTY: readonly Delivery[] = ["loader-script", "snippet", "cdn-latest", "cdn-versioned", "npm"];

/**
 * A script-src URL glob (InitShapeMatch): `*` is any run of characters; the scheme is optional
 * (http, https or protocol-relative), the host is compared without case.
 */
export function urlGlob(pattern: string): RegExp {
  const body = pattern.replace(/^[a-z][a-z0-9+.-]*:/i, "").replace(/^\/\//, "");
  const re = body
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\/]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^(?:https?:)?//${re}$`, "i");
}

/**
 * Whether a script element is a script-src shape's. A shape that names attributes (InitShapeMatch
 * `attributes`: a script served from any host and known by an attribute it must carry) needs every one
 * of them on the element and none of its `unlessConfigKeys` settings, and matches a relative source as
 * one served from the page's own host; it never takes a URL that names another vendor by itself
 * (Prep.urlOwners: `cdn.example-vendor.com/script.js` is that vendor's, whatever attributes its tag
 * carries). A source written as an expression (`src` null) is matched by the attributes alone, and
 * only by a shape that names them: the URL that would decide is not in the code.
 */
function scriptShapeMatches(prep: Prep, vendor: VendorId, s: { match: ScriptMatch; res: RegExp[] }, attributeNames: readonly string[], src: string | null): boolean {
  const need = s.match.attributes;
  if (need === undefined) return src !== null && s.res.some((re) => re.test(src));
  if (!need.every((a) => attributeNames.includes(a))) return false;
  // A setting only another product's tag writes beside the same attribute (InitShapeMatch unlessConfigKeys).
  if (s.match.unlessConfigKeys?.some((k) => attributeNames.includes(`data-${k}`)) === true) return false;
  // A source written as an expression is no URL to match: the attributes decide (ElementFact.srcExpression).
  if (src === null) return true;
  const full = /^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(src) ? src : `//page.invalid/${src.replace(/^\.?\/+/, "")}`;
  return s.res.some((re) => re.test(full)) && !prep.urlOwners.some((o) => o.vendor !== vendor && o.re.test(full));
}

/** A resolved value as URL text: a string, or a template whose parts the scan cannot read are `*` (any run of characters). */
function urlOfValue(v: ResolvedValue, depth = 0): string | null {
  if (v.kind === "literal") return typeof v.value === "string" ? v.value : v.value === null ? null : String(v.value);
  if (v.kind !== "template" || depth > 3) return null;
  return v.quasis.map((q, i) => `${q}${i < v.expressions.length ? (urlOfValue(v.expressions[i] as ResolvedValue, depth + 1) ?? "*") : ""}`).join("");
}

/**
 * A script element whose src the file's own reading could not read (ElementFact.srcNode: a name it
 * imports), with the src the resolver reads by following the import (`import { LOADER_SRC } from
 * "./config"`); the element as it is when that gives no text.
 */
function withImportedSrc(resolver: Resolver, file: RelPath, el: ElementFact): ElementFact {
  if (el.scriptSrc !== null || el.srcNode === undefined) return el;
  const url = urlOfValue(resolver.resolve({ file, node: el.srcNode }));
  if (url === null) return el;
  const collapsed = url.replace(/\*+/g, "*");
  if (collapsed.replace(/\*/g, "").length === 0) return el;
  const { srcExpression: _unread, srcNode: _node, ...rest } = el;
  return { ...rest, scriptSrc: collapsed, attributes: el.attributes.map((a) => (a.name.toLowerCase() === "src" && a.value === null ? { ...a, value: collapsed } : a)) };
}

/**
 * The vendors whose script-src shapes take a script element with this source and these attribute
 * names, as the scan reads one (the source's query and fragment dropped).
 */
export function scriptSrcVendors(kb: KnowledgeBase, src: string, attributeNames: readonly string[]): VendorId[] {
  const prep = prepare(kb);
  const names = attributeNames.map((a) => a.toLowerCase());
  const bare = src.trim().replace(/[?#].*$/, "");
  return [...prep.vendors.values()].filter((vp) => vp.scriptShapes.some((s) => scriptShapeMatches(prep, vp.vendor.vendor, s, names, bare))).map((vp) => vp.vendor.vendor);
}

/**
 * The settings a script known by its attributes carries (InitShapeMatch `attributes`): every `data-*`
 * attribute of the element, keyed by its name without `data-`, as the config its loader reads; an
 * attribute written without a value is the empty string, as the browser reads it.
 */
function attributeConfig(el: ElementFact): ResolvedValue {
  const properties: ResolvedProperty[] = [];
  for (const a of el.attributes) {
    const name = a.name.toLowerCase();
    if (!name.startsWith("data-") || name.length <= 5 || properties.some((p) => p.key === name.slice(5))) continue;
    properties.push({ key: name.slice(5), value: { kind: "literal", value: a.value ?? "", origin: { at: a.location, via: [] } }, keyAt: a.location });
  }
  return { kind: "object", properties, opaque: [], origin: { at: el.location, via: [] } };
}

function eqPath(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

function startsWith(path: readonly string[], prefix: readonly string[]): boolean {
  return path.length > prefix.length && prefix.every((x, i) => x === path[i]);
}

function prepare(kb: KnowledgeBase): Prep {
  const cached = PREP_CACHE.get(kb);
  if (cached) return cached;
  const byEntry = new Map<string, ShapeRef[]>();
  const callShapes: ShapeRef[] = [];
  const jsxShapes: ShapeRef[] = [];
  const assignShapes: Prep["assignShapes"] = [];
  const vendors = new Map<VendorId, VendorPrep>();
  for (const v of kb.vendors) {
    const moduleRoots: string[][] = [];
    const globalRoots: string[][] = [];
    const laterMethods = new Set<string>();
    const scriptShapes: VendorPrep["scriptShapes"] = [];
    const deliveries: { d: Delivery; shape: string }[] = [];
    const addRoot = (list: string[][], p: string[]): void => {
      if (!list.some((q) => eqPath(q, p))) list.push(p);
    };
    for (const s of v.initShapes) {
      const m = s.match;
      if (!m) continue;
      const ref: ShapeRef = { vendor: v.vendor, shape: s };
      for (const e of s.importFrom) byEntry.set(e, [...(byEntry.get(e) ?? []), ref]);
      if (m.kind === "call" || m.kind === "new") {
        callShapes.push(ref);
        const cm = m as CallMatch;
        if (cm.role === "later") continue;
        for (const p of m.exportPaths) {
          addRoot(moduleRoots, p.slice(0, -1));
          if (m.kind === "new" || s.configArgIndex !== null) addRoot(moduleRoots, p);
        }
        for (const p of m.globalPaths) {
          if (p.length > 1) addRoot(globalRoots, p.slice(0, -1));
          addRoot(globalRoots, p);
        }
      } else if (m.kind === "jsx") jsxShapes.push(ref);
      else if (m.kind === "script-src") {
        const res: RegExp[] = [];
        for (const pat of m.urlPatterns) res.push(urlGlob(pat));
        const sm = m as ScriptMatch;
        scriptShapes.push({ shape: s, match: sm, res });
        deliveries.push({ d: sm.delivery ?? "cdn-latest", shape: s.id });
      } else if (m.kind === "snippet") deliveries.push({ d: "snippet", shape: s.id });
      else if (m.kind === "assign") {
        assignShapes.push({ ref, paths: m.globalPaths.map(dropGlobalRoots).filter((x) => x.length > 0) });
        deliveries.push({ d: "snippet", shape: s.id });
      }
    }
    for (const s of v.initShapes) {
      const m = s.match;
      if ((m?.kind === "call" || m?.kind === "new") && (m as CallMatch).role === "later") {
        for (const p of [...m.exportPaths, ...m.globalPaths]) {
          for (const r of [...moduleRoots, ...globalRoots]) if (startsWith(p, r)) laterMethods.add(p.slice(r.length).join("."));
        }
      }
    }
    for (const o of v.options) for (const l of o.locate ?? []) if (l.in === "later-call") laterMethods.add(l.method);
    const instanceRoots = new Map<string, string[][]>();
    const anyRoot = new Set<string>(laterMethods);
    for (const o of v.options) {
      for (const l of o.locate ?? []) if (l.in === "later-call" && l.onShapes !== undefined && l.onShapes.length > 0) anyRoot.delete(l.method);
    }
    for (const s of v.initShapes) {
      const m = s.match;
      if ((m?.kind === "call" || m?.kind === "new") && (m as CallMatch).role === "later") for (const p of [...m.exportPaths, ...m.globalPaths]) for (const r of [...moduleRoots, ...globalRoots]) if (startsWith(p, r)) anyRoot.add(p.slice(r.length).join("."));
    }
    for (const o of v.options) {
      for (const l of o.locate ?? []) {
        if (l.in !== "later-call" || anyRoot.has(l.method) || l.onShapes === undefined) continue;
        const roots = instanceRoots.get(l.method) ?? [];
        for (const id of l.onShapes) {
          const m = v.initShapes.find((x) => x.id === id)?.match;
          if (m?.kind === "call" || m?.kind === "new") for (const p of [...m.exportPaths, ...m.globalPaths]) if (!roots.some((q) => eqPath(q, p))) roots.push(p);
        }
        instanceRoots.set(l.method, roots);
      }
    }
    // A later call that lifts an off switch must be tied to its init, or the switch reads as holding.
    for (const g of v.sdkGates ?? []) for (const l of g.liftedBy ?? []) if ("laterCall" in l) laterMethods.add(l.laterCall);
    for (const g of v.sdkGates ?? []) for (const l of g.liftedBy ?? []) if ("laterCall" in l) instanceRoots.delete(l.laterCall);
    deliveries.sort((a, b) => DELIVERY_UNCERTAINTY.indexOf(a.d) - DELIVERY_UNCERTAINTY.indexOf(b.d));
    vendors.set(v.vendor, {
      vendor: v,
      moduleRoots: moduleRoots.sort((a, b) => b.length - a.length),
      globalRoots: globalRoots.sort((a, b) => b.length - a.length),
      laterMethods,
      instanceRoots,
      fallbackDelivery: deliveries[0]?.d ?? "cdn-latest",
      fallbackShape: deliveries[0]?.shape ?? null,
      scriptShapes,
    });
  }
  const entries = [...byEntry.keys()].sort((a, b) => b.length - a.length || (a < b ? -1 : a > b ? 1 : 0));
  const globalByName = new Map<string, ShapeRef>();
  const alongside = new Map<string, ShapeRef[]>();
  for (const ref of callShapes) {
    const m = ref.shape.match as CallMatch;
    if (m.role === "later" || m.files !== undefined) continue;
    for (const p of m.globalPaths) {
      const k = `${m.kind}\0${p.join(".")}`;
      if (m.alongside === true) alongside.set(k, [...(alongside.get(k) ?? []), ref]);
      else if (p.length > 1 && !globalByName.has(k)) globalByName.set(k, ref);
    }
  }
  const assignRoots = [...new Set(assignShapes.flatMap((a) => a.paths.map((x) => x[0] as string)))].sort();
  const urlOwners: Prep["urlOwners"] = [];
  for (const vp of vendors.values()) for (const s of vp.scriptShapes) if (s.match.attributes === undefined) for (const re of s.res) urlOwners.push({ vendor: vp.vendor.vendor, re });
  const listed = presenceList as { vendors?: { vendor: string; scripts: string[] }[]; judgedSetupForms?: { vendor: string; scripts: string[] }[] };
  for (const e of [...(listed.vendors ?? []), ...(listed.judgedSetupForms ?? [])]) for (const g of e.scripts) urlOwners.push({ vendor: e.vendor, re: urlGlob(g) });
  const prep = { globalByName, alongside, entries, byEntry, callShapes, jsxShapes, assignShapes, assignRoots, vendors, urlOwners };
  PREP_CACHE.set(kb, prep);
  return prep;
}

/** Whether a shape of the vendor builds an integration that an init takes (role "integration"). */
function isIntegrationShape(prep: Prep, vendor: VendorId, shapeId: string): boolean {
  const m = prep.vendors.get(vendor)?.vendor.initShapes.find((x) => x.id === shapeId)?.match;
  return m !== undefined && (m.kind === "call" || m.kind === "new") && (m as CallMatch).role === "integration";
}

/**
 * The init shape a call tied to no init is read against: the vendor's init call imported from the
 * call's entry (a global call: one written as a global), so that every option the init's config
 * holds reads "unknown" there rather than taking a default of an init that is not in the code.
 */
function untiedShapeId(prep: Prep, vp: VendorPrep, entry: string | null): string {
  const isInit = (r: ShapeRef): boolean => {
    const m = r.shape.match;
    return m !== undefined && (m.kind === "call" || m.kind === "new") && ((m as CallMatch).role ?? "init") === "init";
  };
  const own = (entry === null ? prep.callShapes.filter((r) => r.vendor === vp.vendor.vendor && (r.shape.match as CallMatch).globalPaths.length > 0) : (prep.byEntry.get(entry) ?? []).filter((r) => r.vendor === vp.vendor.vendor)).find(isInit);
  return own?.shape.id ?? vp.fallbackShape ?? vp.vendor.initShapes.find((x) => x.match !== undefined)?.id ?? vp.vendor.initShapes[0]?.id ?? "";
}

/** The longest importFrom entry that the import source is, or is a subpath of. */
function entryFor(prep: Prep, source: string): string | null {
  for (const e of prep.entries) if (source === e || source.startsWith(`${e}/`)) return e;
  return null;
}

/** The npm package name of an import source ("@scope/name/sub" -> "@scope/name"). */
export function packageName(source: string): string {
  const parts = source.split("/");
  return source.startsWith("@") ? parts.slice(0, 2).join("/") : (parts[0] ?? source);
}

function globToRe(glob: string): RegExp {
  const body = glob.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*").replace(/\?/g, "[^/]");
  return new RegExp(`(?:^|/)${body}$`);
}

function fileMatches(file: RelPath, globs: readonly string[]): boolean {
  return globs.some((g) => globToRe(g).test(file));
}

interface CallMatchResult {
  ref: ShapeRef;
  match: CallMatch;
  /** The matched export or global path. */
  path: readonly string[];
  entry: string | null;
}

/** The shape a resolved call matches, if any (exported for group e: integration calls in a config). */
export function matchCallShape(kb: KnowledgeBase, callee: CalleeRef, isNew: boolean, file: RelPath): CallMatchResult | null {
  const prep = prepare(kb);
  const kind = isNew ? "new" : "call";
  let refs: ShapeRef[];
  let entry: string | null = null;
  if (callee.module !== null) {
    if (callee.module.startsWith(".") || callee.module.startsWith("/")) return null;
    entry = entryFor(prep, callee.module);
    if (entry === null) return null;
    refs = prep.byEntry.get(entry) ?? [];
  } else refs = prep.callShapes;
  const found: CallMatchResult[] = [];
  for (const ref of refs) {
    const m = ref.shape.match as CallMatch | undefined;
    if (!m || m.kind !== kind) continue;
    const paths = callee.module !== null ? m.exportPaths : m.globalPaths;
    const p = callee.module !== null ? exportPathMatch(paths, callee.path) : paths.find((q) => eqPath(q, callee.path));
    if (!p) continue;
    if (m.files && !fileMatches(file, m.files)) continue;
    found.push({ ref, match: m, path: p, entry });
  }
  found.sort((a, b) => Number(Boolean(b.match.files)) - Number(Boolean(a.match.files)));
  return found.find((f) => f.match.alongside !== true) ?? found[0] ?? null;
}

/**
 * The instance a function in an init's config is called with (InitShapeMatch `instanceCallbacks`),
 * for the resolver (ResolverOptions.initCallbackInstance): the init call's callee without its method
 * (`posthog.init` gives `posthog`), when the call matches a call shape of role init whose config is
 * argument `argIndex` and which lists the property path and parameter; otherwise null.
 */
export function initCallbackInstance(kb: KnowledgeBase, callee: CalleeRef, argIndex: number, property: readonly string[], paramIndex: number, file: RelPath): CalleeRef | null {
  if (callee.path.length < 2) return null;
  const m = matchCallShape(kb, callee, false, file);
  if (m === null || (m.match.role ?? "init") !== "init" || m.match.configArgIndex !== argIndex) return null;
  const listed = (m.match.instanceCallbacks ?? []).some((c) => c.paramIndex === paramIndex && eqPath(c.property, property));
  return listed ? { module: callee.module, path: callee.path.slice(0, -1) } : null;
}

/**
 * The shapes of other vendors matched beside the primary match at the same call
 * (InitShapeMatch.alongside: one call, two setups), one per vendor.
 */
function alsoMatches(kb: KnowledgeBase, callee: CalleeRef, isNew: boolean, file: RelPath, primary: CallMatchResult): CallMatchResult[] {
  const prep = prepare(kb);
  const pool = callee.module !== null ? (prep.byEntry.get(primary.entry ?? "") ?? []) : (prep.alongside.get(`${isNew ? "new" : "call"}\0${callee.path.join(".")}`) ?? []);
  const out: CallMatchResult[] = [];
  for (const ref of pool) {
    const m = ref.shape.match as CallMatch | undefined;
    if (!m || m.alongside !== true || ref.vendor === primary.ref.vendor || out.some((o) => o.ref.vendor === ref.vendor)) continue;
    if (m.kind !== (isNew ? "new" : "call") || (m.role ?? "init") !== "init") continue;
    const p = callee.module !== null ? exportPathMatch(m.exportPaths, callee.path) : m.globalPaths.find((q) => eqPath(q, callee.path));
    if (!p || (m.files && !fileMatches(file, m.files))) continue;
    out.push({ ref, match: m, path: p, entry: primary.entry });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------

interface Candidate {
  ref: ShapeRef;
  file: RelPath;
  ast: BabelFile;
  node: BabelNode;
  callee: CalleeRef;
  kind: "call" | "jsx" | "assign";
  match: CallMatch | JsxMatch | AssignMatch;
  entry: string | null;
  location: SourceLocation;
  key: string;
  /** The markup around the call's block (ScriptBlock.enclosing). */
  enclosing: readonly EnclosingContext[];
  /** The import source when the call was recognised by its name only (the per-file reading). */
  untraced: string | null;
  /** Present when the call was recognised by its receiver's written type instead (`(ph: PostHog) => ph.init(...)`). */
  untracedByType?: true;
  /** Present when the call is made on a command stub bound to a local name (InitSite.localStub). */
  localStub?: true;
  /** An assign site's assigned value (its config). */
  assigned?: BabelNode;
}

interface PendingLater {
  vendor: VendorId;
  method: string;
  callee: CalleeRef;
  file: RelPath;
  ast: BabelFile;
  node: BabelNode;
  /** Set when the instance is known exactly (a binding of the init's result, or a callback parameter). */
  site: string | null;
  enclosing: readonly EnclosingContext[];
  /**
   * A function written in the init's own config (`loaded: (ph) => ...`): the SDK calls it when the
   * init runs, so it is the init's own call chain, not a condition of the call.
   */
  chainFn?: BabelNode;
  untraced?: string;
}

function locKey(l: SourceLocation): string {
  return `${l.file}:${l.startLine}:${l.startColumn}`;
}

function memberPath(raw: BabelNode): { root: BabelNode; path: string[] } | null {
  const path: string[] = [];
  let n = unwrap(raw);
  for (;;) {
    if (n.type === "Identifier") return { root: n, path: path.reverse() };
    if (n.type === "MemberExpression" || n.type === "OptionalMemberExpression") {
      const k = keyName(n.property as BabelNode, n.computed);
      if (k === null) return null;
      path.push(k);
      n = unwrap(n.object as BabelNode);
    } else if (n.type === "CallExpression" || n.type === "OptionalCallExpression") n = unwrap(n.callee as BabelNode);
    else return null;
  }
}

/** `this.a.b`: the member path under `this`, or null. */
function thisMemberPath(raw: BabelNode): { root: BabelNode; path: string[] } | null {
  const path: string[] = [];
  let n = unwrap(raw);
  while (n.type === "MemberExpression" || n.type === "OptionalMemberExpression") {
    const k = keyName(n.property as BabelNode, n.computed);
    if (k === null) return null;
    path.unshift(k);
    n = unwrap(n.object as BabelNode);
  }
  return n.type === "ThisExpression" && path.length > 0 ? { root: n, path } : null;
}

const GLOBAL_OBJECTS = new Set(["window", "globalThis", "self"]);

function dropGlobalRoots(path: readonly string[]): string[] {
  const out = [...path];
  while (out.length > 1 && GLOBAL_OBJECTS.has(out[0] as string)) out.shift();
  return out;
}

/** The written path of an assignment's target (names and string keys only), with its root identifier. */
function assignedPath(raw: BabelNode): { root: BabelNode; path: string[] } | null {
  const path: string[] = [];
  let n = raw;
  for (;;) {
    if (n.type === "Identifier") return { root: n, path: [n.name, ...path.reverse()] };
    if (n.type !== "MemberExpression") return null;
    const k = keyName(n.property as BabelNode, n.computed);
    if (k === null) return null;
    path.push(k);
    n = n.object as BabelNode;
  }
}

/**
 * Assignments of a value to an assign shape's global path in one block: `X.y = v` anywhere, and
 * `var x = v` at the top level of a classic script for a one-part path. A root name bound in the file
 * (a function's variable, a parameter, an import) is not the global, except a classic script's own
 * top-level `var`, and a parameter of a function called on the spot whose argument at that place
 * is the global object (`(function (h) { h.x = v })(window)`, the form vendor snippets are written in):
 * that parameter stands for the global, so `h.x` is the global `x`.
 */
function assignSites(file: RelPath, ast: BabelFile, prep: Prep, exact: StaticResolver | null): { ref: ShapeRef; node: BabelNode; value: BabelNode; path: string[] }[] {
  const out: { ref: ShapeRef; node: BabelNode; value: BabelNode; path: string[] }[] = [];
  const classic = ast.program.sourceType === "script";
  const topVars = new Set<BabelNode>();
  if (classic) {
    for (const st of ast.program.body) {
      if (st.type !== "VariableDeclaration" || st.kind !== "var") continue;
      for (const d of st.declarations) if (d.id.type === "Identifier") topVars.add(d.id);
    }
  }
  const shapeFor = (path: readonly string[]): ShapeRef | null => prep.assignShapes.find((a) => a.paths.some((q) => eqPath(q, path)))?.ref ?? null;
  const isGlobal = (root: BabelNode, stripped: boolean): boolean => {
    if (stripped || exact === null) return true;
    const b = exact.bindingOf(file, root);
    return b === null || (b.kind === "var" && topVars.has(b.node));
  };
  // Parameters that stand for the global object: a function expression called on the spot with an
  // unbound `window`, `globalThis` or `self` at the parameter's place.
  const globalParams = new Set<BabelNode>();
  walk(ast.program, (n) => {
    if (n.type !== "CallExpression") return;
    const fn = unwrap(n.callee as BabelNode);
    if (fn.type !== "FunctionExpression" && fn.type !== "ArrowFunctionExpression") return;
    fn.params.forEach((p, i) => {
      const a = n.arguments[i] as BabelNode | undefined;
      if (p.type !== "Identifier" || a === undefined || a.type !== "Identifier" || !GLOBAL_OBJECTS.has(a.name)) return;
      if (exact !== null && exact.bindingOf(file, a) !== null) return;
      globalParams.add(p);
    });
  });
  const viaGlobalParam = (root: BabelNode): boolean => {
    if (globalParams.size === 0 || exact === null) return false;
    const b = exact.bindingOf(file, root);
    return b !== null && b.kind === "param" && globalParams.has(b.node);
  };
  walk(ast.program, (n) => {
    if (n.type === "AssignmentExpression" && n.operator === "=") {
      const w = assignedPath(n.left as BabelNode);
      if (w === null) return;
      if (w.path.length > 1 && viaGlobalParam(w.root)) {
        const path = dropGlobalRoots(w.path.slice(1));
        const ref = shapeFor(path);
        if (ref !== null) out.push({ ref, node: n, value: n.right as BabelNode, path });
        return;
      }
      const path = dropGlobalRoots(w.path);
      const ref = shapeFor(path);
      if (ref !== null && isGlobal(w.root, path.length < w.path.length)) out.push({ ref, node: n, value: n.right as BabelNode, path });
    } else if (n.type === "VariableDeclarator" && topVars.has(n.id as BabelNode) && n.init) {
      const name = (n.id as Extract<BabelNode, { type: "Identifier" }>).name;
      const ref = shapeFor([name]);
      if (ref !== null) out.push({ ref, node: n, value: n.init as BabelNode, path: [name] });
    }
  });
  return out;
}

function isCall(node: BabelNode): node is Extract<BabelNode, { type: "CallExpression" | "OptionalCallExpression" | "NewExpression" }> {
  return node.type === "CallExpression" || node.type === "OptionalCallExpression" || node.type === "NewExpression";
}

/** Every call value inside a resolved value, depth first in property and element order. */
function callsIn(v: ResolvedValue, out: Extract<ResolvedValue, { kind: "call" }>[] = [], depth = 0): Extract<ResolvedValue, { kind: "call" }>[] {
  if (depth > 32) return out;
  switch (v.kind) {
    case "call":
      out.push(v);
      for (const a of v.args) callsIn(a, out, depth + 1);
      break;
    case "object":
      for (const p of v.properties) callsIn(p.value, out, depth + 1);
      for (const o of v.opaque) callsIn(o, out, depth + 1);
      break;
    case "array":
      for (const e of v.elements) callsIn(e, out, depth + 1);
      break;
    case "one-of":
      for (const o of v.options) callsIn(o, out, depth + 1);
      break;
    case "template":
      for (const e of v.expressions) callsIn(e, out, depth + 1);
      break;
    default:
      break;
  }
  return out;
}

/** May the resolved config hold `key`? (present, or hidden in an opaque part or an unknown). */
/** Whether a config surely has the key written with a value (not undefined, null or ""); an unknown or opaque config does not. */
function hasWrittenKey(v: ResolvedValue | null, key: string): boolean {
  if (v === null) return false;
  if (v.kind === "one-of") return v.options.some((o) => hasWrittenKey(o, key));
  if (v.kind !== "object") return false;
  const p = v.properties.find((x) => x.key === key);
  if (p === undefined) return false;
  const value = p.value;
  if (value.kind === "undefined") return false;
  return !(value.kind === "literal" && (value.value === null || value.value === ""));
}

export function mayHaveKey(v: ResolvedValue | null, key: string): boolean {
  if (v === null || v.kind === "undefined") return false;
  if (v.kind === "object") return v.properties.some((p) => p.key === key) || v.opaque.length > 0;
  if (v.kind === "one-of") return v.options.some((o) => mayHaveKey(o, key));
  if (v.kind === "literal") return false;
  return true;
}

/**
 * The calls and JSX elements of a syntax tree in the walk's order: the only nodes the init finder
 * looks at. The resolver's file index lists them during its own walk; without an exact resolver they
 * are listed here, once per tree.
 */
const CALLS_AND_ELEMENTS = new WeakMap<BabelFile, readonly BabelNode[]>();

function callsAndElements(ast: BabelFile): readonly BabelNode[] {
  const cached = CALLS_AND_ELEMENTS.get(ast);
  if (cached !== undefined) return cached;
  const out: BabelNode[] = [];
  walk(ast.program, (node) => {
    if (isCall(node) || node.type === "JSXElement") out.push(node);
  });
  CALLS_AND_ELEMENTS.set(ast, out);
  return out;
}

/** Block code with string contents blanked, so snippet needles are found in code only. */
const CODE_WITHOUT_STRINGS = new WeakMap<BabelFile, string>();

function codeWithoutStrings(block: { code: string }, ast: BabelFile): string {
  const cached = CODE_WITHOUT_STRINGS.get(ast);
  if (cached !== undefined) return cached;
  const code = blankStrings(block, ast);
  CODE_WITHOUT_STRINGS.set(ast, code);
  return code;
}

function blankStrings(block: { code: string }, ast: BabelFile): string {
  const chars = block.code.split("");
  const base = ast.start ?? 0;
  walk(ast.program, (node) => {
    if (node.type === "StringLiteral" || node.type === "TemplateElement" || node.type === "JSXText") {
      if (node.start == null || node.end == null) return;
      for (let i = node.start - base; i < node.end - base && i < chars.length; i++) if (chars[i] !== "\n") chars[i] = " ";
    }
    return;
  });
  return chars.join("");
}

function jsxAttr(node: BabelNode, name: string): BabelNode | null {
  if (node.type !== "JSXElement") return null;
  for (const a of node.openingElement.attributes) {
    if (a.type === "JSXAttribute" && a.name.type === "JSXIdentifier" && a.name.name === name) return a;
  }
  return null;
}

/**
 * The props of a JSX element read as one config object (KbInitShape match `configFromProps`): every
 * named prop is a key whose value `prop` reads; a spread prop is merged when it resolves to an object and is
 * otherwise an unknown part that may set any key, so only keys written after it override it.
 */
function propsConfig(node: BabelNode, at: ValueOrigin, prop: (name: string) => ResolvedValue | null, resolve: (n: BabelNode) => ResolvedValue): ResolvedValue {
  const byKey = new Map<string, ResolvedProperty>();
  const opaque: ResolvedValue[] = [];
  let after: string[] = [];
  if (node.type === "JSXElement") {
    for (const a of node.openingElement.attributes) {
      if (a.type === "JSXSpreadAttribute") {
        const v = resolve(a.argument as BabelNode);
        if (v.kind === "object") {
          for (const p of v.properties) byKey.set(p.key, p);
          if (v.opaque.length > 0) {
            opaque.push(...v.opaque);
            after = [...(v.overrides ?? [])];
          } else after.push(...v.properties.map((p) => p.key));
        } else {
          opaque.push(v);
          after = [];
        }
        continue;
      }
      if (a.name.type !== "JSXIdentifier") continue;
      const value = prop(a.name.name);
      if (value === null) continue;
      byKey.set(a.name.name, { key: a.name.name, value, keyAt: locOf(at.at.file, a as BabelNode) });
      after.push(a.name.name);
    }
  }
  return { kind: "object", properties: [...byKey.values()], opaque, ...(opaque.length > 0 ? { overrides: [...new Set(after)] } : {}), origin: at };
}

function hasSpreadAttr(node: BabelNode): BabelNode | null {
  if (node.type !== "JSXElement") return null;
  return (node.openingElement.attributes.find((a) => a.type === "JSXSpreadAttribute") as BabelNode | undefined) ?? null;
}

/** How the pipeline decides which later calls count for an init. */
export interface FindInitOptions {
  /**
   * Whether the package that holds a file lists one of the names as a dependency
   * (InitShapeMatch.needsDependency). Absent: no shape that needs a dependency applies.
   */
  dependsOn?: (file: RelPath, names: readonly string[]) => boolean;
  /**
   * Whether a later call in `callFile` is positive evidence for an init in `initFile`. Default:
   * every candidate counts (unit tests of the linking itself).
   */
  counts?: (initFile: RelPath, callFile: RelPath, call: LaterCall, initConditions: readonly ConditionFact[], initAt: SourceLocation, vendor: VendorId) => boolean;
  /**
   * Told of every candidate call that does not count for an init (site id, the names the call is
   * made through: its method's segments and the callees of the calls in its arguments, and the call
   * itself, so that what it may set is read precisely).
   */
  onNotCounted?: (siteId: string, names: readonly string[], call: LaterCall) => void;
  /** Told of every provider that only points at a client made elsewhere (never a site): its vendor and where it is. */
  onReference?: (vendor: VendorId, location: SourceLocation) => void;
  /**
   * Told of every call a shape with `onlyConfigKeys` leaves out because its config has none of the
   * keys: no site, but a call a global setup's default reaches (InitShapeMatch.governs).
   */
  onKeyless?: (vendor: VendorId, shapeId: string, location: SourceLocation) => void;
  /** Told of every file in which a call, element or snippet of some shape was found (the floor reads only those). */
  onShapeFile?: (file: RelPath) => void;
  /**
   * The per-file reading only: a call whose callee goes through an import or a
   * `require()` that does not lead to a vendor package, written as a knowledge-base global path
   * (`Sentry.init`, `posthog.set_config`), is a site or a later call recognised by its name, marked
   * `untracedImport`. Without it, such a call only makes the file one the per-file reading reads.
   */
  byName?: boolean;
  /**
   * Whether code in `file` may run together with the init in `initFile` (EvidenceReach.mayRunWith):
   * a global init takes its delivery from the vendor's script on every page that may load it, and
   * holds each of those scripts. Default: every file may.
   */
  loadsWith?: (initFile: RelPath, file: RelPath) => boolean;
}

/** The conditions a later call runs under (loops and try/catch arms included) and the markup around its block. */
export function onLoadConditions(file: RelPath, ast: BabelFile, node: BabelNode, enclosing: readonly EnclosingContext[]): ConditionFact[] {
  return [...markupConditions(enclosing, locOf(file, node)), ...enclosingConditions(ast, { file, node }, { blocks: true })];
}

/** The names a later call is made through: its method's segments and the callees of the calls in its arguments. */
export function laterCallNames(call: Pick<LaterCall, "method" | "args">): string[] {
  const names = new Set<string>(call.method.split("."));
  for (const a of call.args) for (const c of callsIn(a)) {
    const last = c.callee.path[c.callee.path.length - 1];
    if (last !== undefined) names.add(last);
  }
  return [...names].sort();
}

export function findInitSites(facts: readonly FileFacts[], kb: KnowledgeBase, resolver: Resolver, options: FindInitOptions = {}): InitSite[] {
  const prep = prepare(kb);
  const exact = resolver instanceof StaticResolver ? resolver : null;
  const snippets = snippetPatterns(kb);
  const byFile = new Map<RelPath, FileFacts>(facts.map((f) => [f.file, f]));

  const candidates: Candidate[] = [];
  const laters: PendingLater[] = [];
  const scripts: { vendor: VendorId; shape: KbInitShape; match: ScriptMatch; element: ElementFact; file: RelPath }[] = [];
  const snippetCode: { vendor: VendorId; shapeId: string; file: RelPath; ast: BabelFile }[] = [];

  const laterOf = (callee: CalleeRef): { vendor: VendorId; method: string } | null => {
    let vendors: VendorPrep[];
    if (callee.module !== null) {
      const entry = entryFor(prep, callee.module);
      if (entry === null) return null;
      const ids = new Set((prep.byEntry.get(entry) ?? []).map((r) => r.vendor));
      vendors = [...ids].map((id) => prep.vendors.get(id)).filter((x): x is VendorPrep => x !== undefined);
    } else vendors = [...prep.vendors.values()];
    for (const vp of vendors) {
      const roots = callee.module !== null ? vp.moduleRoots : vp.globalRoots;
      for (const r of roots) {
        if (!startsWith(callee.path, r)) continue;
        const method = callee.path.slice(r.length).join(".");
        const only = vp.instanceRoots.get(method);
        if (only !== undefined && !only.some((q) => eqPath(q, r))) continue;
        if (vp.laterMethods.has(method)) return { vendor: vp.vendor.vendor, method };
      }
    }
    return null;
  };

  /**
   * A call written as a knowledge-base global path (`Sentry.init`, `posthog.set_config`) whose root
   * is bound to an import or `require()` that does not lead to a vendor package (a barrel deeper
   * than the resolver follows, a CommonJS re-export, a path alias): the shape or later method by
   * name, with the import source. Never for a call the resolver tied to a vendor package.
   */
  const untracedByName = (file: RelPath, node: BabelNode, callee: CalleeRef | null): { ref: ShapeRef | null; later: { vendor: VendorId; method: string } | null; source: string; written: string[] } | null => {
    if (!isCall(node) || exact === null) return null;
    if (callee !== null && callee.module !== null && entryFor(prep, callee.module) !== null) return null;
    const mp = memberPath(node.callee as BabelNode);
    if (mp === null || mp.root.type !== "Identifier" || mp.path.length === 0) return null;
    const written = [mp.root.name, ...mp.path];
    const ref = prep.globalByName.get(`${node.type === "NewExpression" ? "new" : "call"}\0${written.join(".")}`) ?? null;
    const later = ref === null ? laterOf({ module: null, path: written }) : null;
    if (ref === null && later === null) return null;
    const b = exact.bindingOf(file, mp.root);
    if (b === null || b.kind !== "import" || entryFor(prep, b.source) !== null) return null;
    return { ref, later, source: b.source, written };
  };

  /**
   * `ph.init(...)` on a parameter written with a type
   * of a vendor package (`(ph: PostHog) => ph.init(...)`, `ph: import("posthog-js").PostHog`). The
   * type names an instance, so the call is read as that method on one of the package's instance
   * exports (`default.init`), never on the module itself. A type annotation is not a runtime fact: like
   * a call recognised by name, the site is the per-file reading's, never above "unresolved".
   */
  // The methods an instance export's init is called through (`default.init` -> "init"): only a call
  // through one of them is looked up (a binding lookup builds the file's scope index).
  const instanceInitMethods = new Set<string>();
  for (const vp of prep.vendors.values()) {
    for (const s of vp.vendor.initShapes) {
      const m = s.match;
      if ((m?.kind !== "call" && m?.kind !== "new") || (m as CallMatch).role === "later") continue;
      for (const p of m.exportPaths) if (p.length >= 2) instanceInitMethods.add(p[p.length - 1] as string);
    }
  }
  const typedInit = (file: RelPath, node: BabelNode): { ref: ShapeRef; match: CallMatch; source: string; entry: string; written: string[] } | null => {
    if (node.type !== "CallExpression" || exact === null) return null;
    const c = unwrap(node.callee as BabelNode);
    if (c.type !== "MemberExpression" && c.type !== "OptionalMemberExpression") return null;
    const method = keyName(c.property as BabelNode, c.computed);
    if (method === null || !instanceInitMethods.has(method)) return null;
    const typed = typedParameterCallee(exact, file, node.callee as BabelNode);
    if (typed === null || typed.module === null || typed.path.length < 2) return null;
    const entry = entryFor(prep, typed.module);
    if (entry === null) return null;
    const rest = typed.path.slice(1);
    for (const vendor of [...new Set((prep.byEntry.get(entry) ?? []).map((r) => r.vendor))].sort()) {
      for (const root of prep.vendors.get(vendor)?.moduleRoots ?? []) {
        if (root.length === 0) continue;
        const m = matchCallShape(kb, { module: typed.module, path: [...root, ...rest] }, false, file);
        if (m === null || m.match.role === "later" || m.ref.vendor !== vendor) continue;
        // The receiver as written: a name, or `this` for a field (`this.client.init(...)`).
        const mp = memberPath(node.callee as BabelNode) ?? thisMemberPath(node.callee as BabelNode);
        if (mp === null || (mp.root.type !== "Identifier" && mp.root.type !== "ThisExpression")) return null;
        return { ref: m.ref, match: m.match, source: typed.module, entry, written: [mp.root.type === "Identifier" ? mp.root.name : "this", ...mp.path] };
      }
    }
    return null;
  };

  for (const f of facts) {
    const before = candidates.length + laters.length + scripts.length + snippetCode.length;
    let byName = false;
    for (const { block, ast } of f.asts) {
      const enclosing = block.enclosing ?? [];
      const visit = (node: BabelNode): void => {
        if (isCall(node)) {
          const callee = commandCallee(kb, resolver.resolveCallee({ file: f.file, node }), node.arguments, node);
          const m = callee === null ? null : matchCallShape(kb, callee, node.type === "NewExpression", f.file);
          if (callee !== null && m && m.match.role !== "later") {
            const location = locOf(f.file, node);
            const stub = callee.module === null && exact !== null && localStubCall(exact, f.file, node);
            candidates.push({ ref: m.ref, file: f.file, ast, node, callee, kind: "call", match: m.match, entry: m.entry, location, key: locKey(location), enclosing, untraced: null, ...(stub ? { localStub: true as const } : {}) });
            // Another vendor's setup started by the same call: its own site, keyed apart so that the
            // call's later calls and nesting stay with the primary vendor's site.
            for (const a of alsoMatches(kb, callee, node.type === "NewExpression", f.file, m)) {
              candidates.push({ ref: a.ref, file: f.file, ast, node, callee, kind: "call", match: a.match, entry: a.entry, location, key: `${locKey(location)}\0${a.ref.vendor}`, enclosing, untraced: null });
            }
            return;
          }
          const later = callee === null ? null : laterOf(callee);
          if (callee !== null && later) laters.push({ ...later, callee, file: f.file, ast, node, site: null, enclosing });
          else if (callee !== null && m) {
            // A later-role shape whose method is not under an instance root of its vendor.
            const vp = prep.vendors.get(m.ref.vendor);
            const roots = callee.module !== null ? (vp?.moduleRoots ?? []) : (vp?.globalRoots ?? []);
            const root = roots.find((r) => startsWith(m.path, r)) ?? [];
            laters.push({ vendor: m.ref.vendor, method: m.path.slice(root.length).join("."), callee, file: f.file, ast, node, site: null, enclosing });
          } else {
            const named = untracedByName(f.file, node, callee);
            if (named === null) {
              const typed = callee === null ? typedInit(f.file, node) : null;
              if (typed === null) return;
              // Without byName the call only marks the file for the per-file reading.
              byName = true;
              if (options.byName !== true) return;
              const location = locOf(f.file, node);
              candidates.push({ ref: typed.ref, file: f.file, ast, node, callee: { module: typed.source, path: typed.written }, kind: "call", match: typed.match, entry: typed.entry, location, key: locKey(location), enclosing, untraced: typed.source, untracedByType: true });
              return;
            }
            // Without byName the call only marks the file for the per-file reading.
            byName = true;
            if (options.byName !== true) return;
            const location = locOf(f.file, node);
            const untracedCallee: CalleeRef = { module: named.source, path: named.written };
            if (named.ref !== null) {
              candidates.push({ ref: named.ref, file: f.file, ast, node, callee: untracedCallee, kind: "call", match: named.ref.shape.match as CallMatch, entry: null, location, key: locKey(location), enclosing, untraced: named.source });
              for (const a of alsoMatches(kb, { module: null, path: named.written }, node.type === "NewExpression", f.file, { ref: named.ref, match: named.ref.shape.match as CallMatch, path: named.written, entry: null })) {
                candidates.push({ ref: a.ref, file: f.file, ast, node, callee: untracedCallee, kind: "call", match: a.match, entry: null, location, key: `${locKey(location)}\0${a.ref.vendor}`, enclosing, untraced: named.source });
              }
            } else if (named.later !== null) {
              laters.push({ ...named.later, callee: untracedCallee, file: f.file, ast, node, site: null, enclosing, untraced: named.source });
            }
          }
          return;
        }
        if (node.type === "JSXElement") {
          const callee = resolver.resolveCallee({ file: f.file, node: node.openingElement.name as BabelNode });
          if (callee === null || callee.module === null || callee.path.length !== 1) return;
          const entry = entryFor(prep, callee.module);
          if (entry === null) return;
          const name = callee.path[0] as string;
          const fitting = (prep.byEntry.get(entry) ?? []).filter((r) => r.shape.match?.kind === "jsx" && r.shape.match.exportNames.includes(name));
          const withRequired = fitting.filter((r) => {
            const req = (r.shape.match as JsxMatch).requiredProp;
            return req != null && jsxAttr(node, req) !== null;
          });
          const pool = withRequired.length > 0 ? withRequired : fitting.filter((r) => (r.shape.match as JsxMatch).requiredProp == null);
          const score = (r: ShapeRef): number => {
            const m = r.shape.match as JsxMatch;
            if (m.keyProp && jsxAttr(node, m.keyProp)) return 3;
            if (m.configProp && jsxAttr(node, m.configProp)) return 2;
            return m.keyProp === null && m.configProp === null ? 1 : 0;
          };
          const chosen = [...pool].sort((a, b) => score(b) - score(a))[0];
          if (!chosen) return;
          const location = locOf(f.file, node);
          candidates.push({ ref: chosen, file: f.file, ast, node, callee, kind: "jsx", match: chosen.shape.match as JsxMatch, entry, location, key: locKey(location), enclosing, untraced: null });
        }
        return;
      };
      for (const node of exact?.index(f.file)?.callsAndElements(ast) ?? callsAndElements(ast)) visit(node);
      // Assign shapes: only a block whose code names one of their roots is walked.
      if (prep.assignRoots.some((r) => block.code.includes(r))) {
        for (const a of assignSites(f.file, ast, prep, exact)) {
          const location = locOf(f.file, a.node);
          candidates.push({ ref: a.ref, file: f.file, ast, node: a.node, callee: { module: null, path: a.path }, kind: "assign", match: a.ref.shape.match as AssignMatch, entry: null, location, key: locKey(location), enclosing, untraced: null, assigned: a.value });
        }
      }
      // Blanking only turns characters into spaces, so a needle without a space that the blanked code
      // holds is in the block's own code too: a block that lacks one of every snippet's needles holds
      // no snippet, and is not blanked.
      if (snippets.some((s) => s.needles.every((n) => n.includes(" ") || block.code.includes(n)))) {
        const code = codeWithoutStrings(block, ast);
        for (const s of snippets) if (s.needles.every((n) => code.includes(n))) snippetCode.push({ vendor: s.vendor, shapeId: s.shapeId, file: f.file, ast });
      }
    }
    for (const written of f.elements) {
      if (written.scriptSrc === null && written.srcExpression !== true) continue;
      const el = withImportedSrc(resolver, f.file, written);
      const names = el.attributes.map((x) => x.name.toLowerCase());
      for (const vp of prep.vendors.values()) {
        const src = el.scriptSrc === null ? null : el.scriptSrc.trim().replace(/[?#].*$/, "");
        const hit = vp.scriptShapes.find((s) => scriptShapeMatches(prep, vp.vendor.vendor, s, names, src));
        if (hit) scripts.push({ vendor: vp.vendor.vendor, shape: hit.shape, match: hit.match, element: el, file: f.file });
      }
    }
    if (candidates.length + laters.length + scripts.length + snippetCode.length > before || f.snippetsInStrings.length > 0 || byName) options.onShapeFile?.(f.file);
  }

  // The vendor of the shape a call in a config matches (by its import, else by the name it is written with).
  const ownIntegration = (callee: CalleeRef, file: RelPath): VendorId | null =>
    (matchCallShape(kb, callee, false, file) ?? (callee.module !== null ? matchCallShape(kb, { module: null, path: callee.path }, false, file) : null))?.ref.vendor ?? null;

  // Resolve configs and keys; drop shapes whose exclusions apply.
  interface Built {
    c: Candidate;
    config: ResolvedValue | null;
    key: ResolvedValue | null;
  }
  const built: Built[] = [];
  for (const c of candidates) {
    const at = { at: c.location, via: [] as SourceLocation[] };
    let config: ResolvedValue | null = null;
    let key: ResolvedValue | null = null;
    if (c.kind === "call" && isCall(c.node)) {
      const args = argumentsOf(kb, c.node);
      const arg = (i: number | null): ResolvedValue | null => {
        if (i === null) return null;
        const a = args[i];
        if (a === undefined) return { kind: "undefined", origin: at };
        if (a.type === "SpreadElement" || a.type === "ArgumentPlaceholder") return { kind: "unknown", reason: "expression", text: textOf(c.ast, a as BabelNode), origin: { at: locOf(c.file, a as BabelNode), via: [] } };
        return resolver.resolve({ file: c.file, node: a as BabelNode });
      };
      const m = c.match as CallMatch;
      config = arg(m.configArgIndex);
      key = arg(m.keyArgIndex);
      if (m.unlessFiles && exact) {
        const dir = c.file.includes("/") ? c.file.slice(0, c.file.lastIndexOf("/") + 1) : "";
        if (m.unlessFiles.some((n) => exact.fs.exists(dir + n))) continue;
      }
      if (m.unlessConfigKeys && m.unlessConfigKeys.some((k) => mayHaveKey(config, k))) continue;
      // A setup started beside another vendor's (alongside) whose config also adds one of its own
      // integrations is reported there: that integration's site says what it records, once.
      if (m.needsDependency !== undefined && options.dependsOn?.(c.file, m.needsDependency) !== true) continue;
      if (m.alongside === true && config !== null && callsIn(config).some((call) => ownIntegration(call.callee, c.file) === c.ref.vendor)) continue;
      if (m.whenConfigKeys && !m.whenConfigKeys.some((k) => hasWrittenKey(config, k))) continue;
      if (m.onlyConfigKeys && !m.onlyConfigKeys.some((k) => mayHaveKey(config, k))) {
        options.onKeyless?.(c.ref.vendor, c.ref.shape.id, c.location);
        continue;
      }
    } else if (c.kind === "assign") {
      config = c.assigned === undefined ? null : resolver.resolve({ file: c.file, node: c.assigned });
    } else {
      const m = c.match as JsxMatch;
      const prop = (name: string | null): ResolvedValue | null => {
        if (name === null) return null;
        const a = jsxAttr(c.node, name);
        if (a === null || a.type !== "JSXAttribute") {
          const spread = hasSpreadAttr(c.node);
          if (spread) return { kind: "unknown", reason: "expression", text: textOf(c.ast, spread), origin: { at: locOf(c.file, spread), via: [] } };
          return { kind: "undefined", origin: at };
        }
        const v = a.value as BabelNode | null;
        if (v === null) return { kind: "literal", value: true, origin: { at: locOf(c.file, a), via: [] } };
        if (v.type === "JSXExpressionContainer") {
          if (v.expression.type === "JSXEmptyExpression") return { kind: "undefined", origin: { at: locOf(c.file, v), via: [] } };
          return resolver.resolve({ file: c.file, node: v.expression as BabelNode });
        }
        return resolver.resolve({ file: c.file, node: v });
      };
      config = m.configFromProps === true ? propsConfig(c.node, at, prop, (n) => resolver.resolve({ file: c.file, node: n })) : prop(m.configProp);
      key = prop(m.keyProp);
    }
    built.push({ c, config, key });
  }

  // Calls inside a config or a later call's arguments are integrations, not sites of their own. Only
  // of the vendor whose config holds them: another vendor's setup written inside it (Sentry's AI
  // integrations in an init's list, when the AI product is a vendor of its own) is that vendor's site.
  const siteKeys = new Map<string, Built>();
  for (const b of built) siteKeys.set(b.c.key, b);
  const holders = new Map<string, Set<VendorId>>();
  for (const b of built) {
    for (const call of [...(b.config ? callsIn(b.config) : []), ...(b.key ? callsIn(b.key) : [])]) {
      const k = locKey(call.origin.at);
      holders.set(k, (holders.get(k) ?? new Set()).add(b.c.ref.vendor));
    }
  }
  const nestedIn = (c: Candidate): boolean => holders.get(c.key)?.has(c.ref.vendor) === true;

  // Later calls bound exactly: `const x = <init call>` and functions written in the init's config.
  const laterArgs = new Map<PendingLater, ResolvedValue[]>();
  const resolveArgs = (l: PendingLater): ResolvedValue[] => {
    let a = laterArgs.get(l);
    if (!a) {
      a = isCall(l.node)
        ? argumentsOf(kb, l.node).map((x) =>
            x.type === "SpreadElement" || x.type === "ArgumentPlaceholder"
              ? ({ kind: "unknown", reason: "expression", text: textOf(l.ast, x as BabelNode), origin: { at: locOf(l.file, x as BabelNode), via: [] } } as ResolvedValue)
              : resolver.resolve({ file: l.file, node: x as BabelNode }),
          )
        : [];
      laterArgs.set(l, a);
    }
    return a;
  };
  for (const l of laters) {
    if (!exact || !isCall(l.node)) continue;
    const mp = memberPath(l.node.callee as BabelNode);
    if (!mp) continue;
    const b = exact.bindingOf(l.file, mp.root);
    if (b && b.kind === "var" && b.init) {
      const init = unwrap(b.init);
      const site = siteKeys.get(locKey(locOf(l.file, init)));
      if (site && !nestedIn(site.c)) l.site = site.c.key;
      else {
        // A binding of an integration call: the init whose config holds it.
        const k = locKey(locOf(l.file, init));
        for (const s of built) if (s.config && callsIn(s.config).some((call) => locKey(call.origin.at) === k)) l.site = s.c.key;
      }
    }
  }
  for (const b of built) {
    const c = b.c;
    if (c.kind !== "call" || !isCall(c.node)) continue;
    const vp = prep.vendors.get(c.ref.vendor);
    if (!vp) continue;
    const configNode = argumentsOf(kb, c.node)[(c.match as CallMatch).configArgIndex ?? -1] as BabelNode | undefined;
    if (!configNode || unwrap(configNode).type !== "ObjectExpression") continue;
    for (const p of (unwrap(configNode) as Extract<BabelNode, { type: "ObjectExpression" }>).properties) {
      const fn = p.type === "ObjectMethod" ? (p as BabelNode) : p.type === "ObjectProperty" ? unwrap(p.value as BabelNode) : null;
      if (!fn || !isFunctionNode(fn)) continue;
      const param = (fn as unknown as { params: BabelNode[] }).params[0];
      if (!param || param.type !== "Identifier") continue;
      walk(fn, (n) => {
        if (n !== fn && isFunctionNode(n)) return false;
        if (!isCall(n)) return;
        const mp = memberPath(n.callee as BabelNode);
        if (!mp || mp.root.type !== "Identifier" || mp.root.name !== param.name || mp.path.length === 0) return;
        const bound = exact?.bindingOf(c.file, mp.root);
        if (exact && (!bound || bound.kind !== "param" || bound.node !== param)) return;
        const method = mp.path.join(".");
        if (!vp.laterMethods.has(method)) return;
        // The resolver may read the parameter as the instance too (InitShapeMatch instanceCallbacks):
        // that reading found the same call with no site; the call is this init's own chain, once.
        const found = laters.findIndex((x) => x.node === n && x.site === null);
        if (found >= 0) laters.splice(found, 1);
        laters.push({ vendor: c.ref.vendor, method, callee: { module: c.callee.module, path: [...c.callee.path.slice(0, -1), ...mp.path] }, file: c.file, ast: c.ast, node: n, site: c.key, enclosing: c.enclosing, chainFn: fn });
        return;
      });
    }
  }

  // Sites.
  interface SiteDraft {
    key: string;
    vendor: VendorId;
    shapeId: string;
    pkg: string | null;
    delivery: Delivery;
    scriptUrl: string | null;
    /** InitSite.loadsScript. */
    loadsScript?: string;
    location: SourceLocation;
    config: ResolvedValue | null;
    keyValue: ResolvedValue | null;
    file: RelPath;
    ast: BabelFile | null;
    node: BabelNode | null;
    global: boolean;
    reference: boolean;
    rootBinding: unknown;
    enclosing: readonly EnclosingContext[];
    /** The import source of a site recognised by name only (NEW-Q), and the name its calls are written through. */
    untraced: string | null;
    /** Recognised by its receiver's written type (A12 for inits), not by name. */
    untracedByType?: true;
    localStub?: true;
    writtenRoot: string | null;
    /**
     * The script elements a global init took its delivery from (a Loader Script, a CDN bundle): the
     * vendor's script on every page that may load the init.
     */
    deliveredBy: SourceLocation[];
  }
  const drafts: SiteDraft[] = [];
  const usedScripts = new Set<ElementFact>();
  const loadsWith = options.loadsWith ?? (() => true);
  for (const b of built) {
    const c = b.c;
    if (nestedIn(c)) continue;
    const vp = prep.vendors.get(c.ref.vendor);
    const global = c.callee.module === null;
    let shapeId = c.ref.shape.id;
    let delivery: Delivery = "npm";
    let scriptUrl: string | null = null;
    let deliveredBy: SourceLocation[] = [];
    // An integration's own shape is kept: only an init takes the page's script or snippet shape
    // (a global replayIntegration(...) read as the CDN bundle would be tied to a call that holds it and
    // dropped with it).
    const integrationRole = c.kind === "call" && (c.match as CallMatch).role === "integration";
    // An assign site is the snippet itself: it keeps its own shape and is delivered by the snippet.
    if (c.kind === "assign") delivery = "snippet";
    else if (global && vp && integrationRole) delivery = vp.fallbackDelivery;
    else if (global && vp) {
      const sameFileSnippet = snippetCode.find((s) => s.vendor === c.ref.vendor && s.file === c.file);
      const preceding = scripts
        .filter((s) => s.vendor === c.ref.vendor && s.file === c.file && compareLocations(s.element.location, c.location) <= 0)
        .sort((x, y) => compareLocations(y.element.location, x.element.location))[0];
      const sameFileScript = preceding ?? scripts.find((s) => s.vendor === c.ref.vendor && s.file === c.file);
      // A global init in a file of its own (`window.sentryOnLoad = ...` in app.js) is loaded by every
      // page that loads that file; each such page's script delivers it.
      const pageScripts = scripts.filter((s) => s.vendor === c.ref.vendor && s.file !== c.file && loadsWith(c.file, s.file));
      const anyScript = pageScripts[0] ?? scripts.find((s) => s.vendor === c.ref.vendor);
      const anySnippet = snippetCode.find((s) => s.vendor === c.ref.vendor);
      const script = sameFileSnippet ? undefined : (sameFileScript ?? (anyScript && !anySnippet ? anyScript : undefined));
      if (sameFileSnippet || (!script && anySnippet)) {
        shapeId = (sameFileSnippet ?? anySnippet)?.shapeId ?? shapeId;
        delivery = "snippet";
      } else if (script) {
        const delivering = script === sameFileScript ? [script] : [script, ...pageScripts.filter((s) => s !== script)];
        for (const s of delivering) usedScripts.add(s.element);
        deliveredBy = delivering.map((s) => s.element.location);
        shapeId = script.shape.id;
        scriptUrl = script.element.scriptSrc;
        delivery = script.match.delivery ?? (/\/v?\d+\.\d+\.\d+[^/]*\//.test(scriptUrl ?? "") ? "cdn-versioned" : "cdn-latest");
      } else {
        delivery = vp.fallbackDelivery;
        if (vp.fallbackShape) shapeId = vp.fallbackShape;
      }
    }
    const reference = c.kind === "jsx" && (c.match as JsxMatch).configProp === null && (c.match as JsxMatch).keyProp === null;
    let config = b.config;
    if (reference) {
      const client = (c.match as JsxMatch).requiredProp ? jsxAttr(c.node, (c.match as JsxMatch).requiredProp as string) : null;
      config = { kind: "unknown", reason: "expression", text: textOf(c.ast, client ?? c.node), origin: { at: locOf(c.file, client ?? c.node), via: [] } };
    }
    const mp = c.kind === "call" && isCall(c.node) ? memberPath(c.node.callee as BabelNode) : null;
    // A component that injects its vendor's versionless script (jsx `loadsScript`): the init runs in that
    // script, so it is delivered as the vendor's CDN script, whatever the package's version.
    const loadsScript = c.kind === "jsx" ? ((c.match as JsxMatch).loadsScript?.url ?? null) : null;
    if (loadsScript !== null) delivery = "cdn-latest";
    drafts.push({
      key: c.key,
      vendor: c.ref.vendor,
      shapeId,
      pkg: c.entry !== null ? packageName(c.entry) : null,
      delivery,
      scriptUrl,
      location: c.location,
      config,
      keyValue: b.key,
      file: c.file,
      ast: c.ast,
      node: c.node,
      global,
      reference,
      rootBinding: mp && exact ? exact.bindingOf(c.file, mp.root) : null,
      enclosing: c.enclosing,
      untraced: c.untraced,
      ...(c.untracedByType === true ? { untracedByType: true as const } : {}),
      ...(c.localStub === true ? { localStub: true as const } : {}),
      writtenRoot: c.untraced !== null && c.untracedByType !== true ? (c.callee.path[0] ?? null) : null,
      deliveredBy,
      ...(loadsScript !== null ? { loadsScript } : {}),
    });
  }
  // A Loader Script that no init of its vendor took its delivery from initialises the SDK itself: on
  // a page that loads no init of the vendor, it is a site of its own (as the per-file reading of
  // that page has it).
  for (const s of scripts) {
    if (usedScripts.has(s.element) || s.match.delivery !== "loader-script") continue;
    if (drafts.some((d) => d.vendor === s.vendor && d.global && loadsWith(d.file, s.file))) continue;
    drafts.push({
      key: locKey(s.element.location),
      vendor: s.vendor,
      shapeId: s.shape.id,
      pkg: null,
      delivery: "loader-script",
      scriptUrl: s.element.scriptSrc,
      location: s.element.location,
      config: s.match.attributes !== undefined ? attributeConfig(s.element) : null,
      keyValue: null,
      file: s.file,
      // A script element built in code runs where its src is written (its conditions); markup runs with the page.
      ast: s.element.built?.ast ?? null,
      node: s.element.built?.node ?? null,
      global: true,
      reference: false,
      rootBinding: null,
      enclosing: s.element.built?.enclosing ?? [],
      untraced: null,
      writtenRoot: null,
      deliveredBy: [],
    });
  }
  // A provider that only points at a client made elsewhere (`<PostHogProvider client={x}>`) is never a
  // site: it calls no init, and its unset options are that client's, set where it is initialised.
  // Where no init of its vendor is found, the inventory says the vendor is used without one
  // (onReference).
  const live = drafts.filter((d) => !d.reference);
  const dropped = drafts.filter((d) => d.reference);
  for (const d of dropped) options.onReference?.(d.vendor, d.location);

  // Link later calls.
  const linked = new Map<string, LaterCall[]>();
  const laterCall = (l: PendingLater, binding: LaterCall["binding"]): LaterCall => {
    const conditions = onLoadConditions(l.file, l.ast, l.node, l.enclosing);
    return { method: l.method, callee: l.callee, args: resolveArgs(l), location: locOf(l.file, l.node), conditions, binding };
  };
  // What an init runs under, in the same terms as a later call's conditions (for options.counts).
  const initConditions = new Map<string, ConditionFact[]>();
  const conditionsOfDraft = (d: SiteDraft): ConditionFact[] => {
    let c = initConditions.get(d.key);
    if (c === undefined) initConditions.set(d.key, (c = d.ast && d.node ? onLoadConditions(d.file, d.ast, d.node, d.enclosing) : []));
    return c;
  };
  const push = (key: string, l: PendingLater, binding: LaterCall["binding"]): void => {
    linked.set(key, [...(linked.get(key) ?? []), laterCall(l, binding)]);
  };
  // Positive evidence counts only where its file counts for the init (options.counts): a start call
  // or an added integration in a test, an unreached file or another app of a monorepo is no evidence
  // for this init. It stays an untied mention (onNotCounted), which can only lower certainty.
  const counts = options.counts ?? (() => true);
  const tied = new Set<PendingLater>();
  const link = (d: SiteDraft, l: PendingLater, binding: LaterCall["binding"]): void => {
    // A call is never tied to a site written inside its own arguments:
    // addIntegration(replayIntegration({...})) is reported by the integration's own site.
    if (resolveArgs(l).some((a) => callsIn(a).some((call) => locKey(call.origin.at) === d.key))) return;
    const call = laterCall(l, binding);
    // A function in the init's own config (`loaded: (ph) => ...`) is the init's own call chain.
    const chain = l.chainFn !== undefined && l.site === d.key ? locKey(locOf(l.file, l.chainFn)) : null;
    const own = chain === null ? call : { ...call, conditions: call.conditions.filter((c) => !((c.kind === "function" || c.kind === "callback") && locKey(c.location) === chain)) };
    if (counts(d.file, l.file, own, conditionsOfDraft(d), d.location, d.vendor)) {
      push(d.key, l, binding);
      tied.add(l);
      return;
    }
    options.onNotCounted?.(`${d.vendor}:${d.location.file}:${d.location.startLine}:${d.location.startColumn}`, laterCallNames(call), call);
  };
  // A call that names the instances it acts on (a written tracker list, a command's suffix or
  // leading name) is tied only to the inits whose own name (InitShapeMatch.instanceId) it lists. A
  // list, or a name of an init it could be tied to, that the scan cannot settle ties it to none: it
  // stays a site of its own, at most "unresolved".
  const settledText = (v: ResolvedValue | null | undefined): string | null => {
    if (v?.kind === "literal" && typeof v.value === "string") return v.value;
    if (v?.kind === "template" && v.expressions.length === 0 && v.quasis.length === 1) return v.quasis[0] ?? null;
    return null;
  };
  const namedInstances = (l: PendingLater): string[] | null | undefined => {
    if (!isCall(l.node)) return undefined;
    const fromCommand = commandInstances(kb, l.node);
    if (fromCommand !== undefined) return fromCommand;
    const index = (matchCallShape(kb, l.callee, l.node.type === "NewExpression", l.file)?.match as CallMatch | undefined)?.instancesArgIndex;
    if (index === undefined) return undefined;
    const v = resolveArgs(l)[index];
    if (v === undefined || v.kind === "undefined") return undefined;
    if (v.kind !== "array") return null;
    const names = v.elements.map(settledText);
    return names.every((n): n is string => n !== null) ? names : null;
  };
  const instanceIdOf = (d: SiteDraft): string | null => {
    const m = kb.vendors.find((v) => v.vendor === d.vendor)?.initShapes.find((x) => x.id === d.shapeId)?.match;
    const at = m !== undefined && (m.kind === "call" || m.kind === "new") ? m.instanceId : undefined;
    if (at === undefined || d.node === null || !isCall(d.node)) return null;
    const a = argumentsOf(kb, d.node)[at.argIndex];
    if (a === undefined || a.type === "SpreadElement" || a.type === "ArgumentPlaceholder") return null;
    let v: ResolvedValue | null = resolver.resolve({ file: d.file, node: a as BabelNode });
    for (const k of at.property) {
      if (v?.kind !== "object" || (v.opaque.length > 0 && !(v.overrides ?? []).includes(k))) return null;
      v = v.properties.find((x) => x.key === k)?.value ?? null;
    }
    return settledText(v);
  };
  for (const l of laters) {
    if (l.site !== null) {
      const d = live.find((x) => x.key === l.site);
      if (d !== undefined) link(d, l, "same-binding");
      continue;
    }
    const mp = isCall(l.node) ? memberPath(l.node.callee as BabelNode) : null;
    const rootBinding = mp && exact ? exact.bindingOf(l.file, mp.root) : null;
    // A site of an integration is not an init: a call that adds one is never tied to it (it would
    // hide that integration's own site behind a call tied to nothing).
    let pool = live.filter((d) => d.vendor === l.vendor && !d.reference && !isIntegrationShape(prep, d.vendor, d.shapeId) && (l.callee.module === null) === d.global);
    const named = namedInstances(l);
    if (named !== undefined) {
      const ids = pool.map(instanceIdOf);
      pool = named === null || ids.some((x) => x === null) ? [] : pool.filter((_, i) => named.includes(ids[i] as string));
    }
    for (const d of pool) {
      if (l.callee.module === null) {
        if (d.global) link(d, l, "global");
      } else if (!d.global) {
        link(d, l, d.file === l.file && rootBinding !== null && rootBinding === d.rootBinding ? "same-binding" : "same-module-import");
      }
    }
  }
  // Calls inside linked later calls (addIntegration(replayIntegration({...}))) belong to that call.
  const laterNested = new Set<string>();
  for (const calls of linked.values()) for (const lc of calls) for (const a of lc.args) for (const call of callsIn(a)) laterNested.add(locKey(call.origin.at));

  const sites: InitSite[] = [];
  const seen = new Set<string>();
  for (const d of live) {
    if (laterNested.has(d.key)) continue;
    const id = `${d.vendor}:${d.location.file}:${d.location.startLine}:${d.location.startColumn}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const vp = prep.vendors.get(d.vendor);
    // A site recognised by name (NEW-Q): its integrations are written through the same untraced
    // import (`Sentry.replayIntegration` beside `Sentry.init`), so they are read by name too.
    const byNameCall = (call: Extract<ResolvedValue, { kind: "call" }>): Extract<ResolvedValue, { kind: "call" }> =>
      d.untraced !== null && d.writtenRoot !== null && call.callee.module === d.untraced
        ? { ...call, callee: { module: null, path: call.callee.path[0] === d.writtenRoot ? call.callee.path : [d.writtenRoot, ...call.callee.path] } }
        : call;
    const integrations = d.config
      ? callsIn(d.config)
          .map(byNameCall)
          .filter((call) => {
            if (call.callee.module !== null) {
              const e = entryFor(prep, call.callee.module);
              return e !== null && (prep.byEntry.get(e) ?? []).some((r) => r.vendor === d.vendor);
            }
            return (vp?.globalRoots ?? []).some((r) => r.length > 0 && startsWith(call.callee.path, r.slice(0, 1)));
          })
          .sort((a, b) => compareLocations(a.origin.at, b.origin.at))
      : [];
    // A test the resolver fixes so that the init never runs is marked: a gate.
    const conditions: ConditionFact[] = d.ast && d.node ? enclosingConditions(d.ast, { file: d.file, node: d.node }, { fold: conditionFolder(resolver, d.file) }) : [];
    const laterCalls = [...(linked.get(d.key) ?? [])].sort((a, b) => compareLocations(a.location, b.location) || (a.method < b.method ? -1 : a.method > b.method ? 1 : 0));
    // Providers that only point at a client made elsewhere, dropped because an init of the vendor
    // was found: what they would report is this init's (the floor reads them on their own).
    const references = d.reference || isIntegrationShape(prep, d.vendor, d.shapeId) ? [] : dropped.filter((x) => x.vendor === d.vendor).map((x) => x.location);
    // The script it took its delivery from (a Loader Script read on its own is a site of its own; NEW-O).
    for (const at of d.deliveredBy) if (!references.some((r) => locKey(r) === locKey(at))) references.push(at);
    sites.push({
      id,
      vendor: d.vendor,
      shapeId: d.shapeId,
      package: d.pkg,
      delivery: d.delivery,
      scriptUrl: d.scriptUrl,
      ...(d.loadsScript !== undefined ? { loadsScript: d.loadsScript } : {}),
      location: d.location,
      config: d.config,
      key: d.keyValue,
      integrations,
      laterCalls,
      conditions,
      inString: false,
      ...(references.length > 0 ? { references } : {}),
      ...(d.untraced !== null ? { untracedImport: d.untraced } : {}),
      ...(d.untracedByType === true ? { untracedByType: true as const } : {}),
      ...(d.localStub === true ? { localStub: true as const } : {}),
    });
  }

  // A later call tied to no init is its own site: a value written there is reported where it is
  // written, at most "unresolved", never dropped or made unknown because the call could not be
  // tied. Its config and key are unknown (they are the init's). A call whose argument is an
  // integration that is a site of its own (addIntegration(replayIntegration({...}))) is reported by
  // that site.
  const liveKeys = new Set(live.map((d) => d.key));
  for (const l of laters) {
    if (tied.has(l)) continue;
    const args = resolveArgs(l);
    if (args.some((a) => callsIn(a).some((call) => liveKeys.has(locKey(call.origin.at)) && !laterNested.has(locKey(call.origin.at))))) continue;
    const vp = prep.vendors.get(l.vendor);
    if (vp === undefined) continue;
    const location = locOf(l.file, l.node);
    const id = `${l.vendor}:${location.file}:${location.startLine}:${location.startColumn}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const entry = l.callee.module === null || l.untraced !== undefined ? null : entryFor(prep, l.callee.module);
    const own = laterCall(l, "own-site");
    const notHere = (text: string): ResolvedValue => ({ kind: "unknown", reason: "no-init", text, origin: { at: location, via: [] } });
    sites.push({
      id,
      vendor: l.vendor,
      shapeId: untiedShapeId(prep, vp, entry),
      package: entry === null ? null : packageName(entry),
      delivery: entry === null && l.untraced === undefined ? vp.fallbackDelivery : "npm",
      scriptUrl: null,
      location,
      config: notHere("the config of the init this call belongs to"),
      key: notHere("the key of the init this call belongs to"),
      integrations: [],
      laterCalls: [own],
      conditions: own.conditions,
      inString: false,
      untiedCall: true,
      ...(l.untraced !== undefined ? { untracedImport: l.untraced } : {}),
    });
  }

  // Snippets inside string literals: listed, never analysed.
  for (const f of byFile.values()) {
    for (const s of f.snippetsInStrings) {
      // The shape whose needles the string holds (a vendor with two snippets, such as an old and a new one).
      const shape = snippets.find((p) => p.vendor === s.vendor && p.shapeId === s.shapeId) ?? snippets.find((p) => p.vendor === s.vendor);
      const id = `${s.vendor}:${s.location.file}:${s.location.startLine}:${s.location.startColumn}`;
      if (!shape || seen.has(id)) continue;
      seen.add(id);
      sites.push({
        id,
        vendor: s.vendor,
        shapeId: shape.shapeId,
        package: null,
        delivery: "snippet",
        scriptUrl: null,
        location: s.location,
        config: null,
        key: null,
        integrations: [],
        laterCalls: [],
        conditions: [],
        inString: true,
      });
    }
  }
  return sites.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Whether a call's callee is written through a command stub bound to a local name (`twq(...)` after `const twq = (...args) => {...}`). */
function localStubCall(resolver: StaticResolver, file: RelPath, node: BabelNode): boolean {
  if (!isCall(node)) return false;
  const mp = memberPath(node.callee as BabelNode);
  if (mp === null || mp.root.type !== "Identifier") return false;
  return isLocalQueueStub(resolver.bindingOf(file, mp.root) as Parameters<typeof isLocalQueueStub>[0]);
}
