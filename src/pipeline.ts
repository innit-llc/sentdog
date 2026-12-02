// The stages in order, shared by `inventory` and `scan`.
//
// Invariants this file keeps (ARCHITECTURE.md): no network, no execution of target code, no writes
// (the CLI writes --out, nothing else does), every target read goes through one TargetFs, and the
// result does not depend on readdir order or on where the target sits on disk.

import { classifyFile, walkTarget } from "./walk/walk.ts";
import { prefilter, readerNeedles } from "./walk/prefilter.ts";
import { blockHolding, extractMarkup, wholeFileBlock } from "./extract/extract.ts";
import { parseBlock } from "./parse/parse.ts";
import { inlineScripts } from "./facts/jsx-script.ts";
import { collectFacts } from "./facts/facts.ts";
import { settleHelperDefaults } from "./facts/env-default.ts";
import { collectDeployFacts } from "./facts/deploy.ts";
import { assignedOptionFacts, assignedSecretTexts, optionSecretTexts, withAssignedFacts } from "./facts/assigned.ts";
import { capPreload, findPreloadSites } from "./facts/preload.ts";
import { findInitSites, initCallbackInstance, laterCallNames } from "./facts/init.ts";
import { StaticResolver, createResolver, resolveImportPath } from "./resolve/resolve.ts";
import { buildLockfileIndex, dirname, readJsonObject } from "./version/lockfile.ts";
import { isObject } from "./version/lock-text.ts";
import { resolvePackageVersion, versionFromScriptUrl } from "./version/version.ts";
import { satisfies } from "./version/semver.ts";
import { kbLookupKey } from "./version/kb-key.ts";
import { loadKnowledgeBase } from "./kb/load.ts";
import { packageConstantLookup } from "./kb/lookup.ts";
import { callbackGlobal } from "./facts/command.ts";
import { createTerminalNotes, type TerminalNotes } from "./report/notes.ts";
import { attachEntryFunctionReader, attachImportReader, withDeclaredEntries, bundlerEntryFiles, computeReachability, entryCallOf, entrySiteHeld, runtimeHeldReachability, createEvidenceReach, createTieSides, findEntryPoints, importingFiles, localModuleResolver, sameFileRunsAfter, type ImportReader } from "./reach/reach.ts";
import { conditionFolder, enclosingConditions, runsWheneverInitRuns } from "./facts/conditions.ts";
import { floorCertainty, mergeFloor, type FloorLoss } from "./floor/floor.ts";
import { commandWatchName, computeActivators, computeDestination, computeEffective, computeEnablement, sortProvenance, watchedCallNames } from "./effective/effective.ts";
import { buildFindings, notVisibleFromCode, summarizeVendors, withPresentVendors } from "./report/assemble.ts";
import { NO_ENTRY_POINT_NOTICE } from "./report/labels.ts";
import { couldNotTell } from "./report/untold.ts";
import { findPresentVendors, loadJudgedSetupForms, presenceNeedles, type PresenceEntry } from "./presence/presence.ts";
import { applySuppressions, keepSuppressedOptions } from "./report/suppress.ts";
import { redactEvidence } from "./report/redact.ts";
import { createTargetFs, nodeFs } from "./io/target-fs.ts";
import { emptyTypeOnly, locOf, walk as walkAst } from "./facts/ast.ts";
import { validateDeclaredDashboard } from "./config/config.ts";
import { RULES } from "./rules/index.ts";
import { createCallSites, createObjectPasses, tieableInits, tieToInit } from "./facts/call-sites.ts";
import { createUseReader } from "./facts/uses.ts";
import { pathEntryRegExp } from "./effective/value.ts";
import { markedViewFiles } from "./rules/SR-020.ts";
import { CONFIG_FILE_NAME, TOOL_NAME, TOOL_VERSION } from "./name.ts";
import { weakest } from "./effective/certainty.ts";
import type {
  CallSite,
  ResolvedValue,
  ConditionFact,
  ElementFact,
  EntryPoint,
  InitRuntime,
  ProvenanceEntry,
  InitSite,
  LaterCall,
  FileFacts,
  FileKind,
  WalkedFile,
  FileNotRead,
  ImportFact,
  InventoryReport,
  PresentVendor,
  KnowledgeBase,
  LockfileIndex,
  ParseOutcome,
  PrefilterNeedles,
  PackageVersion,
  ReadOnlyFs,
  Reachability,
  RuleInput,
  RelPath,
  ResolvedInit,
  Resolver,
  Rule,
  ScanReport,
  ScriptBlock,
  SourceLoader,
  SourceLocation,
  TargetFs,
  ToolConfig,
  VendorId,
  WalkResult,
} from "./types.ts";

export interface RunOptions {
  /** Absolute path of the target directory. */
  target: string;
  config: ToolConfig;
  experimental: boolean;
  /** Tests only: a substitute file system (e.g. readdir in reverse order). */
  fs?: ReadOnlyFs;
  /** Called once for each source file the loader reads, the first time (the CLI counts them for its out-of-memory message). */
  onFileRead?: () => void;
}

/** Everything `inventory` computes, kept for `scan`. */
export interface InventoryRun {
  report: InventoryReport;
  kb: KnowledgeBase;
  fs: TargetFs;
  /** The lockfiles found, for package versions outside an init (a call tied to no init). */
  locks: LockfileIndex;
  facts: FileFacts[];
  walk: WalkResult;
  entries: EntryPoint[];
  /** The watched names mentioned in the files read (see watchedNamesMentioned). */
  calledMethods: ReadonlySet<string>;
  /** The presence floor: every file read on its own. */
  floor: readonly ResolvedInit[];
  /** Floor findings the cross-file reading lost (kept and marked; a defect of the scan). Empty when the invariant holds. */
  floorLosses: readonly FloorLoss[];
  /** RuleInput.callSites over the merged inits, with the cross-file resolver and the evidence reach. */
  callSites: RuleInput["callSites"];
  /** RuleInput.initFor: the same tie as call sites, for facts that are not calls (markers). */
  initFor: RuleInput["initFor"];
  /** RuleInput.objectPasses: the calls that take an object as an argument, in its own file. */
  objectPasses: NonNullable<RuleInput["objectPasses"]>;
  /** The facts of any file of the walk, read on demand through the run's loader (SR-021, SR-020). */
  loadFacts(path: RelPath): FileFacts | null;
  /** The values of keys found by where they are assigned (src/facts/assigned.ts): hidden in every output (src/cli/main.ts). */
  secrets: readonly string[];
}

const MARKUP_KINDS: ReadonlySet<FileKind> = new Set(["vue", "svelte", "astro", "html", "template"]);
const SCRIPT_KINDS: ReadonlySet<FileKind> = new Set(["js", "jsx", "ts", "tsx"]);

function compareNotRead(a: FileNotRead, b: FileNotRead): number {
  if (a.file !== b.file) return a.file < b.file ? -1 : 1;
  return (a.line ?? 0) - (b.line ?? 0) || (a.column ?? 0) - (b.column ?? 0) || (a.reason < b.reason ? -1 : a.reason > b.reason ? 1 : 0);
}

/** The loader, plus a file's import edges for reach without keeping what was parsed to find them. */
interface Loader extends SourceLoader {
  imports(path: RelPath): readonly ImportFact[] | null;
}

/**
 * Reads, extracts and parses a source file on first use; records every file that could not be read,
 * once. Syntax trees are most of the memory a scan holds, so only `facts` keeps them: reach asks
 * `imports` of every file that may import an init's file, and keeps the edges itself.
 */
function createLoader(fs: TargetFs, kb: KnowledgeBase, walk: WalkResult, notRead: FileNotRead[], onFileRead?: () => void): Loader {
  const kinds = new Map<RelPath, FileKind>(walk.files.map((f) => [f.path, f.kind]));
  const cache = new Map<RelPath, FileFacts | null>();
  const reported = new Set<RelPath>();
  /** Reads one file; its problems join notRead the first time the file is read only. */
  const read = (path: RelPath): FileFacts | null => {
    const problems: FileNotRead[] = [];
    const facts = readFacts(path, problems);
    if (!reported.has(path)) {
      reported.add(path);
      notRead.push(...problems);
      if (facts !== null) onFileRead?.();
    }
    return facts;
  };
  const readFacts = (path: RelPath, problems: FileNotRead[]): FileFacts | null => {
    const kind = kinds.get(path) ?? classifyFile(path);
    if (kind === "unsupported-source") {
      problems.push({ file: path, reason: "unsupported-language", detail: "this language is not parsed", line: null, column: null });
      return null;
    }
    if (!MARKUP_KINDS.has(kind) && !SCRIPT_KINDS.has(kind) && kind !== "deploy") return null;
    const text = fs.readText(path);
    if (text === null) {
      problems.push({ file: path, reason: fs.refusal(path) ?? "unreadable", detail: "could not be read", line: null, column: null });
      return null;
    }
    // Deployment files are read for key lines only (SH-002, SH-003).
    if (kind === "deploy") return collectDeployFacts(path, text, kb);
    let blocks: ScriptBlock[];
    let elements: ElementFact[] = [];
    if (MARKUP_KINDS.has(kind)) {
      const extracted = extractMarkup(path, kind, text);
      blocks = extracted.scripts;
      elements = extracted.elements;
      problems.push(...extracted.problems);
    } else {
      blocks = [wholeFileBlock(path, kind, text)];
    }
    const parsed: Extract<ParseOutcome, { ok: true }>[] = [];
    // The inline code of a script element written in JSX is read as a script block (jsx-script.ts);
    // the literal it is written in is then not read again as a string.
    const readAsScript = new Set<object>();
    for (const block of blocks) {
      const outcome = parseBlock(block);
      if (!outcome.ok) {
        problems.push(outcome.notRead);
        continue;
      }
      parsed.push(outcome);
      if (!SCRIPT_KINDS.has(kind)) continue;
      for (const inline of inlineScripts(block, outcome.ast)) {
        const read = parseBlock(inline.block);
        if (!read.ok) problems.push(read.notRead);
        else {
          parsed.push(read);
          readAsScript.add(inline.literal);
        }
      }
    }
    return collectFacts(path, parsed, elements, kb, readAsScript);
  };
  return {
    facts(path: RelPath): FileFacts | null {
      const cached = cache.get(path);
      if (cached !== undefined) return cached;
      cache.set(path, null);
      const facts = read(path);
      // Kept for the run: the syntax no stage reads is let go.
      if (facts !== null) for (const { ast } of facts.asts) emptyTypeOnly(ast as unknown as BabelNodeLike);
      cache.set(path, facts);
      return facts;
    },
    imports(path: RelPath): readonly ImportFact[] | null {
      // A file being read (or not readable) gives none, as `facts` does.
      if (cache.has(path)) return cache.get(path)?.imports ?? null;
      return read(path)?.imports ?? null;
    },
  };
}

function keyOf(l: { file: string; startLine: number; startColumn: number }): string {
  return `${l.file}\0${l.startLine}\0${l.startColumn}`;
}

/** The calls the init linking recognised: init and integration sites, their integrations, their later calls and those calls' call arguments. */
function recognisedCalls(sites: readonly InitSite[]): Set<string> {
  const out = new Set<string>();
  for (const s of sites) {
    out.add(keyOf(s.location));
    for (const c of s.integrations) out.add(keyOf(c.origin.at));
    for (const l of s.laterCalls) {
      out.add(keyOf(l.location));
      for (const a of l.args) if (a.kind === "call") out.add(keyOf(a.origin.at));
    }
  }
  return out;
}

/**
 * The watched names (watchedCallNames: gate lifts, adders and builders of integrations, the names a
 * call of an option can be made through) mentioned anywhere in the files read in a way the init
 * linking did not recognise: a call not tied to any init, a member read (`client.addIntegration.bind(
 * client)`), an import specifier (`replayIntegration as recorder`), a computed member with a string
 * key. A mention that is the callee of a recognised call (recognisedCalls) is accounted for. Plus the
 * export names of every integration-role site found (an aliased builder resolves to one). Closed
 * world: an unrecognised mention can only make an absence-based conclusion unknown, never "off". Each
 * name maps to the files it is mentioned in, so that a mention lowers only the inits whose code may
 * run with it.
 */
function watchedNamesMentioned(kb: KnowledgeBase, facts: readonly FileFacts[], sites: readonly InitSite[]): Map<string, Set<RelPath>> {
  const wanted = watchedNames(kb);
  const found = new Map<string, Set<RelPath>>();
  const add = (name: string, file: RelPath): void => {
    const files = found.get(name) ?? new Set<RelPath>();
    files.add(file);
    found.set(name, files);
  };
  const known = recognisedCalls(sites);
  for (const site of sites) {
    const shape = kb.vendors.find((v) => v.vendor === site.vendor)?.initShapes.find((s) => s.id === site.shapeId);
    const m = shape?.match;
    if (m === undefined || (m.kind !== "call" && m.kind !== "new") || m.role !== "integration") continue;
    for (const p of [...m.exportPaths, ...m.globalPaths]) if (p.length > 0) add(p[p.length - 1] as string, site.location.file);
  }
  if (wanted.size === 0) return found;
  // A command's watched name (commandWatchName) is looked for by its global function's name.
  const names = [...new Set([...wanted].map((n) => COMMAND_WATCH.exec(n)?.[1] ?? n))];
  for (const f of facts) {
    for (const { block, ast } of f.asts) {
      // A block whose text names none of them mentions none: skip its syntax tree.
      if (!names.some((n) => block.code.includes(n))) continue;
      for (const { name, key } of mentionsIn(f.file, ast, wanted)) {
        if (found.get(name)?.has(f.file) === true) continue;
        if (!known.has(key)) add(name, f.file);
      }
    }
  }
  return found;
}

/** Every mention of a watched name in one syntax tree, in the walk's order, with the location key of the call it is the callee of (or of itself). */
interface Mention {
  name: string;
  key: string;
}

/** watchedCallNames once per knowledge base (the per-file reading asks once per file). */
const WANTED = new WeakMap<KnowledgeBase, ReadonlySet<string>>();

function watchedNames(kb: KnowledgeBase): ReadonlySet<string> {
  let wanted = WANTED.get(kb);
  if (wanted === undefined) {
    wanted = watchedCallNames(kb);
    WANTED.set(kb, wanted);
  }
  return wanted;
}

/** Listed once per tree and set of names: both readings ask for the same tree. */
const MENTIONS = new WeakMap<object, { wanted: ReadonlySet<string>; list: readonly Mention[] }>();

function mentionsIn(file: RelPath, ast: FileFacts["asts"][number]["ast"], wanted: ReadonlySet<string>): readonly Mention[] {
  const cached = MENTIONS.get(ast);
  if (cached !== undefined && cached.wanted === wanted) return cached.list;
  const list: Mention[] = [];
  walkAst(ast.program, (node, ancestors) => {
    let name: string | null = null;
    let call: BabelNodeLike | null = null;
    if (node.type === "Identifier") {
      // An import that keeps the name (`import { f } from "x"`, `import f from "x"`) is no use of
      // it: every use of the binding is written under the same name and is a mention of its own,
      // read where it is. An import under another name (`f as g`) is one, since `g` hides the uses.
      if (unaliasedImport(node, ancestors[ancestors.length - 1])) return;
      name = node.name;
      if (wanted.has(name)) call = calleeCallOf(node, ancestors);
    } else if ((node.type === "MemberExpression" || node.type === "OptionalMemberExpression") && node.property.type === "StringLiteral") {
      name = node.property.value;
      if (wanted.has(name)) call = calleeCallOf(node.property, [...ancestors, node]);
    }
    // A command call (commandWatchName): the global function, called with the command's first
    // argument as a string (`twq('set', key, ...)`, `window.twq?.('set', ...)`).
    if (name === null && CALLS.has(node.type) && node.type !== "NewExpression") {
      const callNode = node as unknown as { callee: BabelNodeLike; arguments: BabelNodeLike[] };
      // A queued command: `q.push('cmd', ...)` or `q.push(['cmd', ...])` on a written global path.
      const queued = queuePushPath(callNode.callee);
      const fn = queued ?? calledName(callNode.callee);
      const arg0 = callNode.arguments[0] as unknown as { type: string; value?: unknown; elements?: ({ type: string; value?: unknown } | null)[] } | undefined;
      const first = queued !== null && arg0?.type === "ArrayExpression" && callNode.arguments.length === 1 ? (arg0.elements?.[0] ?? undefined) : arg0;
      if (fn !== null && first?.type === "StringLiteral" && typeof first.value === "string") {
        const command = commandWatchName(fn, first.value);
        if (wanted.has(command)) list.push({ name: command, key: keyOf(locOf(file, node)) });
      }
      return;
    }
    if (name === null || !wanted.has(name)) return;
    list.push({ name, key: keyOf(locOf(file, call ?? node)) });
  });
  MENTIONS.set(ast, { wanted, list });
  return list;
}

type BabelNodeLike = Parameters<typeof locOf>[1];

/** Whether `node` is a name in an import specifier that binds it under the same name. */
function unaliasedImport(node: BabelNodeLike, parent: BabelNodeLike | undefined): boolean {
  if (parent === undefined) return false;
  if (parent.type === "ImportDefaultSpecifier") return true;
  if (parent.type !== "ImportSpecifier") return false;
  const { imported, local } = parent as unknown as { imported: { type: string; name?: string; value?: string }; local: { name: string } };
  const importedName = imported.type === "Identifier" ? imported.name : imported.value;
  return importedName === local.name && (node as unknown as { name?: string }).name === local.name;
}

const CALLS = new Set(["CallExpression", "OptionalCallExpression", "NewExpression"]);

/** A command's watched name (commandWatchName): the global function's name is group 1. */
const COMMAND_WATCH = /^([A-Za-z_$][\w$]*)\('/;
const GLOBAL_OBJECTS = new Set(["window", "globalThis", "self"]);

/** The function name a call's callee writes: `f`, or `window.f` / `globalThis.f` / `self.f`; null otherwise. */
/**
 * `q.push` / `window.Countly.q.push` / `(window.q = window.q || []).push`: the queue's written global
 * path joined with "." plus ".push", or null (an assigned receiver is its left side, as the resolver reads it).
 */
function queuePushPath(callee: BabelNodeLike): string | null {
  const names: string[] = [];
  let c = callee as unknown as { type: string; name?: string; object?: unknown; property?: { type: string; name?: string }; computed?: boolean; operator?: string; left?: unknown; expression?: unknown };
  for (;;) {
    if (c.type === "ParenthesizedExpression" || c.type === "TSAsExpression" || c.type === "TSNonNullExpression") c = c.expression as typeof c;
    else if (c.type === "AssignmentExpression" && names.length > 0 && ["=", "||=", "??="].includes(c.operator ?? "")) c = c.left as typeof c;
    else if ((c.type === "MemberExpression" || c.type === "OptionalMemberExpression") && c.computed !== true && c.property?.type === "Identifier") {
      names.unshift(c.property.name ?? "");
      c = c.object as typeof c;
    } else break;
  }
  if (c.type !== "Identifier" || names.length === 0 || names[names.length - 1] !== "push") return null;
  const path = GLOBAL_OBJECTS.has(c.name ?? "") ? names : [c.name ?? "", ...names];
  return path.length >= 2 ? path.join(".") : null;
}

function calledName(callee: BabelNodeLike): string | null {
  const c = callee as unknown as { type: string; name?: string; object?: { type: string; name?: string }; property?: { type: string; name?: string }; computed?: boolean };
  if (c.type === "Identifier") return c.name ?? null;
  if ((c.type === "MemberExpression" || c.type === "OptionalMemberExpression") && c.computed !== true && c.object?.type === "Identifier" && GLOBAL_OBJECTS.has(c.object.name ?? "") && c.property?.type === "Identifier") return c.property.name ?? null;
  return null;
}

/** The call whose callee `node` is (`f()`, `a.f()`, `a["f"]()`), or null. */
function calleeCallOf(node: BabelNodeLike, ancestors: readonly BabelNodeLike[]): BabelNodeLike | null {
  const parent = ancestors[ancestors.length - 1];
  if (parent === undefined) return null;
  if (CALLS.has(parent.type) && (parent as { callee?: unknown }).callee === node) return parent;
  const member = parent.type === "MemberExpression" || parent.type === "OptionalMemberExpression" ? (parent as { property?: unknown; object?: unknown }) : null;
  if (member === null || member.property !== node) return null;
  const grand = ancestors[ancestors.length - 2];
  return grand !== undefined && CALLS.has(grand.type) && (grand as { callee?: unknown }).callee === parent ? grand : null;
}

/** What one reading of a set of files needs to turn sites into resolved inits. */
interface Reading {
  fs: TargetFs;
  kb: KnowledgeBase;
  config: ToolConfig;
  locks: LockfileIndex;
  /** Whether a later call counts as positive evidence for an init (see FindInitOptions.counts). */
  counts: (initFile: RelPath, callFile: RelPath, call: LaterCall, initConditions: readonly ConditionFact[], initAt: SourceLocation, vendor: VendorId) => boolean;
  /** Whether code in `file` may run with the init in `initFile` (an untied mention lowers only then). */
  mayRunWith: (initFile: RelPath, file: RelPath) => boolean;
  /**
   * Whether the init covers `file` by side (TieSides.select): a framework init file (Next.js
   * `instrumentation.*`) is an entry of its own, so no entry reaches both it and a route, yet it runs on
   * that side of its app for every file its app's entries reach there. Read by a global setup's
   * governed calls only (capGoverned): it never ties a later call or lowers through a mention.
   */
  coversBySide: (site: InitSite, file: RelPath) => boolean;
  /** Whether one entry loads both files unconditionally (an untied call there is named with its condition). */
  sharesEntry: (initFile: RelPath, file: RelPath) => boolean;
  reachability: (file: RelPath) => Reachability;
  /**
   * Why an init written in the body of the function an entry's framework calls may not run although its file is
   * that entry (entrySiteHeld: Next.js `register` under an Edge test, in an app with no Edge entry), or null.
   */
  entryHeld?: (site: InitSite) => string | null;
  /** The per-file reading (the floor): calls recognised by name, unreadable calls never make a value unknown. */
  floor?: boolean;
  /** Where an init runs (KbOption.onlyInBrowser); the same for both readings. */
  runsIn?: (site: InitSite) => InitRuntime | null;
  /** Whether the package that holds a file lists one of the names (InitShapeMatch.needsDependency). */
  dependsOn?: (file: RelPath, names: readonly string[]) => boolean;
  /** Whether the framework renders the component around an element site on load (InitSite.renderedOnLoad); the same for both readings. */
  renderedOnLoad?: (site: InitSite) => InitSite["renderedOnLoad"] | null;
}

/**
 * An element site (a JSX init shape) whose one condition is the function around it, given where the
 * framework renders that function on load (InitSite.renderedOnLoad); an init at the top of a JSX
 * script element's inline code takes its element's (the element's one condition is the component
 * around it, EnclosingContext.renderedUnder); every other site as it is.
 */
function withRenderedOnLoad(r: Reading, site: InitSite, files: readonly FileFacts[]): InitSite {
  const [only, more] = site.conditions;
  if (r.renderedOnLoad === undefined || site.inString) return site;
  if (only === undefined) {
    const blocks = (files.find((f) => f.file === site.location.file)?.asts ?? []).map((x) => x.block);
    const element = blockHolding(blocks, site.location)?.enclosing?.find((e) => e.renderedUnder !== undefined);
    const [component, other] = element?.renderedUnder ?? [];
    if (element?.location == null || component?.kind !== "function" || other !== undefined) return site;
    const on = r.renderedOnLoad({ ...site, location: element.location });
    return on === null || on === undefined ? site : { ...site, renderedOnLoad: { ...on, inlineOf: { element: element.location, component: component.text } } };
  }
  if (only.kind !== "function" || more !== undefined) return site;
  const shape = r.kb.vendors.find((v) => v.vendor === site.vendor)?.initShapes.find((x) => x.id === site.shapeId);
  if (shape?.match?.kind !== "jsx") return site;
  const on = r.renderedOnLoad(site);
  return on === null || on === undefined ? site : { ...site, renderedOnLoad: on };
}

/**
 * A site in a file reached only through a dynamic import in the body of the function an entry's
 * framework calls (Next.js instrumentation's `register`; KbFrameworkFiles.entryFunction): it runs
 * where that import runs, so the import's conditions (the function, a runtime test) come first in its
 * own. The per-file reading computes no reach and leaves the site as it is.
 */
function withEntryCall(r: Reading, site: InitSite): InitSite {
  if (r.floor === true) return site;
  const call = entryCallOf(r.reachability(site.location.file));
  return call === null ? site : { ...site, conditions: [...call.conditions, ...site.conditions] };
}

/**
 * Whether a call or JSX render at `at` (a location the use reader gives) runs whenever the function
 * around it runs: its only condition, loops and try arms included, is that one function.
 */
function onlyItsFunction(facts: FileFacts | null, at: SourceLocation): boolean {
  for (const { block, ast } of facts?.asts ?? []) {
    if (block.origin !== "whole-file") continue;
    let node: BabelNodeLike | null = null;
    walkAst(ast.program as unknown as BabelNodeLike, (n) => {
      if (node !== null) return false;
      const l = n.loc;
      if (l === null || l === undefined) return;
      if (l.start.line > at.startLine || l.end.line < at.startLine) return false;
      const here = locOf(at.file, n);
      if (here.startLine === at.startLine && here.startColumn === at.startColumn && here.endLine === at.endLine && here.endColumn === at.endColumn) node = n;
    });
    if (node === null) continue;
    const c = enclosingConditions(ast, { file: at.file, node }, { blocks: true });
    return c.length === 1 && c[0]?.kind === "function";
  }
  return false;
}

/**
 * Where a site of a server-only setup runs (InitShapeMatch.eitherSide): "server" for a package of
 * the shape that runs on the server only, else where the scan places the init's file; undefined for
 * a shape that is not server-only.
 */
function serverPlacement(r: Reading, site: InitSite): InitRuntime | null | undefined {
  const m = r.kb.vendors.find((v) => v.vendor === site.vendor)?.initShapes.find((x) => x.id === site.shapeId);
  const match = m?.match;
  if (m === undefined || match === undefined || (match.kind !== "call" && match.kind !== "new") || match.eitherSide === undefined) return undefined;
  const pkg = site.package ?? (site.untracedImport !== undefined && site.untiedCall !== true ? packageNameOf(site.untracedImport) : null);
  if (pkg !== null && site.untracedImport === undefined && m.importFrom.includes(pkg) && !match.eitherSide.includes(pkg)) return "server";
  return r.runsIn?.(site) ?? null;
}

function packageNameOf(source: string): string {
  const parts = source.split("/");
  return source.startsWith("@") ? parts.slice(0, 2).join("/") : (parts[0] ?? source);
}

/** A site of a server-only setup (InitShapeMatch.eitherSide) that the scan places in the browser is no site. */
function siteApplies(r: Reading, site: InitSite): boolean {
  return serverPlacement(r, site) !== "browser";
}

/** A server-only setup at an init the scan cannot place: what it exposes is at most "unresolved". */
function capUnplaced(r: Reading, init: ResolvedInit): ResolvedInit {
  if (serverPlacement(r, init.site) !== null) return init;
  const note: ProvenanceEntry = { kind: "unresolved", location: init.site.location, text: "where this init runs", reason: "the setup exists only on the server, and the scan cannot tell where this init runs" };
  return {
    ...init,
    effective: init.effective.map((e) => (e.state === "protected" ? e : { ...e, certainty: weakest(e.certainty, "unresolved"), provenance: sortProvenance([...e.provenance, note]) })),
  };
}

/**
 * Whether the package.json that holds a file (the nearest one above it), a package of the target that
 * one depends on, or the workspace root's lists one of `names` as a dependency of any kind.
 */
function dependencyReader(fs: TargetFs, files: readonly { path: RelPath }[]): (file: RelPath, names: readonly string[]) => boolean {
  const manifests = new Set(files.map((f) => f.path).filter((p) => p === "package.json" || p.endsWith("/package.json")));
  const deps = new Map<RelPath, Set<string>>();
  const byName = new Map<string, RelPath>();
  const depsOf = (path: RelPath): Set<string> => {
    let d = deps.get(path);
    if (d === undefined) {
      const pj = readJsonObject(fs, path);
      d = new Set<string>();
      for (const k of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
        const t = pj?.[k];
        if (isObject(t)) for (const n of Object.keys(t)) d.add(n);
      }
      deps.set(path, d);
    }
    return d;
  };
  let named = false;
  const nameIndex = (): void => {
    if (named) return;
    named = true;
    for (const path of [...manifests].sort()) {
      const name = readJsonObject(fs, path)?.["name"];
      if (typeof name === "string" && !byName.has(name)) byName.set(name, path);
    }
  };
  return (file, names) => {
    let nearest: RelPath | null = null;
    for (let dir = dirname(file); ; dir = dirname(dir)) {
      const path = dir === "" ? "package.json" : `${dir}/package.json`;
      if (manifests.has(path)) {
        nearest = path;
        break;
      }
      if (dir === "") break;
    }
    const read = new Set<RelPath>();
    if (nearest !== null) read.add(nearest);
    if (manifests.has("package.json")) read.add("package.json");
    if (nearest !== null) {
      nameIndex();
      for (const n of depsOf(nearest)) {
        const local = byName.get(n);
        if (local !== undefined) read.add(local);
      }
    }
    return [...read].some((path) => names.some((n) => depsOf(path).has(n)));
  };
}

/**
 * A later call raises certainty only when it runs on load, unconditionally:
 * at its module's top level, or within the init's own context in the init's own file. Anything else
 * is reported where it is written, with its condition, at most "unresolved".
 */
function runsOnLoad(initFile: RelPath, callFile: RelPath, call: LaterCall, initConditions: readonly ConditionFact[]): boolean {
  return runsWheneverInitRuns(call.conditions, initConditions, initFile === callFile);
}

/** Whether the init runs on load: in no function or callback (a later call in another file can then be placed after it). */
const BEFORE_METHODS = new WeakMap<KnowledgeBase, Map<VendorId, Set<string>>>();

/**
 * Whether a later call of this vendor holds only when it runs before the init (a later-call locator
 * of the vendor with this method carries `before`: a Google tag consent default).
 */
function holdsOnlyBefore(kb: KnowledgeBase, vendor: VendorId, call: LaterCall): boolean {
  let table = BEFORE_METHODS.get(kb);
  if (table === undefined) {
    table = new Map();
    for (const v of kb.vendors) {
      for (const o of v.options) {
        for (const l of o.locate ?? []) if (l.in === "later-call" && l.before !== undefined) table.set(v.vendor, (table.get(v.vendor) ?? new Set()).add(l.method));
      }
    }
    BEFORE_METHODS.set(kb, table);
  }
  return table.get(vendor)?.has(call.method) === true;
}

function initRunsOnLoad(initConditions: readonly ConditionFact[]): boolean {
  return !initConditions.some((c) => c.kind === "function" || c.kind === "callback");
}

/** Sites found in `files` (with `resolver`), each resolved: version, knowledge-base key, enablement, effective settings. */
function readSites(
  r: Reading,
  files: readonly FileFacts[],
  resolver: Resolver,
  preloads: readonly InitSite[] = [],
): {
  sites: InitSite[];
  inits: ResolvedInit[];
  shapeFiles: ReadonlySet<RelPath>;
  mentions: ReadonlyMap<string, ReadonlySet<RelPath>>;
  references: readonly { vendor: VendorId; location: SourceLocation }[];
} {
  const { fs, kb, config, locks } = r;
  const wanted = watchedNames(kb);
  // A call that does not count for an init is an untied mention for it: the watched names it is made
  // through join that init's calledMethods (lowering only), and the call is read precisely. A call
  // tied to no init is its own site (findInitSites), so a value written there is still reported.
  const untied = new Map<string, { names: string[]; call: LaterCall }[]>();
  const addUntied = (siteId: string, names: readonly string[], call: LaterCall): void => {
    untied.set(siteId, [...(untied.get(siteId) ?? []), { names: names.filter((n) => wanted.has(n)), call }]);
  };
  const shapeFiles = new Set<RelPath>();
  const references: { vendor: VendorId; location: SourceLocation }[] = [];
  const keyless: Keyless[] = [];
  const sites = findInitSites(files, kb, resolver, {
    counts: r.counts,
    onKeyless: (vendor, shapeId, location) => keyless.push({ vendor, shapeId, location }),
    onNotCounted: addUntied,
    onShapeFile: (file) => shapeFiles.add(file),
    onReference: (vendor, location) => references.push({ vendor, location }),
    byName: r.floor === true,
    loadsWith: r.mayRunWith,
    ...(r.dependsOn !== undefined ? { dependsOn: r.dependsOn } : {}),
  })
    .filter((site) => siteApplies(r, site))
    .map((site) => withRenderedOnLoad(r, site, files))
    .map((site) => withEntryCall(r, site));
  // Preload hooks named in package.json scripts and deployment files: sites of their own,
  // read by the cross-file reading only (no source file holds them, so the per-file reading has none).
  sites.push(...preloads);
  // A call tied to no init (its own site) is also an untied call for every init of its vendor: it
  // may be any of theirs.
  for (const own of sites.filter((x) => x.untiedCall === true)) {
    const call = own.laterCalls[0];
    if (call === undefined) continue;
    for (const s of sites) if (s.vendor === own.vendor && s.untiedCall !== true && !s.inString) addUntied(s.id, laterCallNames(call), call);
  }
  const mentions = watchedNamesMentioned(kb, files, sites);
  const inits = sites.map((site): ResolvedInit => {
    let version: PackageVersion | null = null;
    if (site.package !== null) version = resolvePackageVersion(fs, locks, site.location.file, site.package);
    else if (site.scriptUrl !== null) version = versionFromScriptUrl(site.scriptUrl, site.location);
    const key = kbLookupKey(site, version, kb, fs, locks);
    const initFile = site.location.file;
    const reached = r.reachability(initFile);
    const held = reached.status === "reached" ? (r.entryHeld?.(site) ?? null) : null;
    // Only code that may run with this init lowers it.
    const mentioned = new Set<string>();
    for (const [name, where] of mentions) {
      for (const file of where) {
        if (!r.mayRunWith(initFile, file)) continue;
        mentioned.add(name);
        break;
      }
    }
    // A call that only its condition kept from counting is named with it ("starts only when ...");
    // one in a file no entry loads with the init is not cited.
    const extra = (untied.get(site.id) ?? [])
      .filter((u) => r.mayRunWith(initFile, u.call.location.file))
      .map((u) => (u.call.conditions.length === 0 || r.sharesEntry(initFile, u.call.location.file) ? u : { ...u, call: { ...u.call, conditions: [] } }));
    const calledMethods = new Set(mentioned);
    for (const u of extra) for (const n of u.names) calledMethods.add(n);
    // The untied calls are read precisely (what their argument may set); only unrecognised mentions open options by name.
    const evidence = extra.length === 0 ? null : { calls: extra.map((u) => u.call), optionNames: mentioned };
    // No result is shared between the readings: the per-file reading computes its settings in its
    // own mode, so a cross-file result never stands for it (a memo keyed on the inputs and the mode
    // never matched; its key, a JSON text of every site, was dropped for speed).
    const mode = { floor: r.floor === true, runsIn: r.runsIn?.(site) ?? null };
    const enablement = computeEnablement(site, key, kb, config, calledMethods, evidence, mode);
    const activators = computeActivators(site, key, kb, config, calledMethods, evidence, mode);
    return capPreload(
      {
        site,
        version,
        key,
        reachability: held === null ? reached : runtimeHeldReachability(held),
        enablement,
        destination: computeDestination(site, kb, key),
        effective: computeEffective(site, key, kb, config, enablement, calledMethods, evidence, mode),
        ...(activators !== undefined ? { activators } : {}),
      },
      kb,
    );
  });
  // A global setup governs the calls that may run with it: by a shared entry, or on its side of its app.
  const governs = (init: ResolvedInit, file: RelPath): boolean => r.mayRunWith(init.site.location.file, file) || r.coversBySide(init.site, file);
  const libraryVersion = (file: RelPath, name: string): string | null => resolvePackageVersion(fs, locks, file, name).version;
  return { sites, inits: inits.map((i) => capUnpaired(r, kb, libraryVersion, capLocalStub(capUnplaced(r, capGoverned(i, kb, inits, keyless, governs))))), shapeFiles, mentions, references };
}

/**
 * InitShapeMatch.pairs: a setup that records calls of libraries keeps its certainty only when a library
 * its package lists (needsDependency) is, at the version read, one the knowledge base verifies the
 * SDK patches at the init's own version. Otherwise what it exposes is at most "unresolved", naming
 * each library and why (lowered and shown, never hidden).
 */
function capUnpaired(r: Reading, kb: KnowledgeBase, libraryVersion: (file: RelPath, name: string) => string | null, init: ResolvedInit): ResolvedInit {
  const m = kb.vendors.find((v) => v.vendor === init.site.vendor)?.initShapes.find((s) => s.id === init.site.shapeId)?.match;
  if (m === undefined || m === null || (m.kind !== "call" && m.kind !== "new") || m.pairs === undefined || m.needsDependency === undefined) return init;
  const file = init.site.location.file;
  const sdk = init.key.initVersion?.version ?? init.version?.version ?? null;
  const sdkName = init.site.package ?? init.site.vendor;
  const reasons: string[] = [];
  for (const name of m.needsDependency) {
    if (r.dependsOn !== undefined && !r.dependsOn(file, [name])) continue;
    const v = libraryVersion(file, name);
    if (sdk === null) {
      reasons.push(`the version of ${sdkName} could not be read, so whether it records calls of ${name} is not known`);
      continue;
    }
    if (v === null) {
      reasons.push(`the version of ${name} could not be read, so whether ${sdkName} ${sdk} records its calls is not known`);
      continue;
    }
    const rows = m.pairs.filter((p) => p.dependency === name && p.status !== "unverified");
    if (rows.some((p) => satisfies(sdk, p.sdkVersions) === true && satisfies(v, p.versions) === true)) return init;
    reasons.push(`${name} ${v} is not among the versions the knowledge base verifies ${sdkName} ${sdk} records`);
  }
  if (reasons.length === 0) return init;
  const notes: ProvenanceEntry[] = reasons.map((reason) => ({ kind: "unresolved", location: init.site.location, text: "the AI libraries this setup records", reason }));
  return { ...init, effective: init.effective.map((e) => (e.state === "protected" ? e : { ...e, certainty: weakest(e.certainty, "unresolved"), provenance: sortProvenance([...e.provenance, ...notes]) })) };
}

/** A site set up through a command stub bound to a local name (InitSite.localStub): at most "unresolved", saying so. */
function capLocalStub(init: ResolvedInit): ResolvedInit {
  if (init.site.localStub !== true) return init;
  const note = { kind: "unresolved" as const, location: init.site.location, text: "a local command stub", reason: "made on a local function shaped as the vendor's command stub: that the vendor's script reads it is not traced" };
  return { ...init, effective: init.effective.map((e) => ({ ...e, certainty: weakest(e.certainty, "unresolved"), provenance: sortProvenance([...e.provenance, note]) })) };
}

/** A call a shape with `onlyConfigKeys` left out (InitShapeMatch.onlyConfigKeys): no site, but reached by a global default. */
interface Keyless {
  vendor: VendorId;
  shapeId: string;
  location: SourceLocation;
}

/**
 * InitShapeMatch.governs: a global setup's default decides only the
 * calls that do not settle it themselves. Its settings keep their certainty while one such call exists
 * where the setup may run (a call that leaves the per-call setting out, or writes it as a literal
 * object that does not turn it off and does not keep the concern protected); otherwise every call passes a setting the scan cannot settle, or
 * none was found, and the site is at most "unresolved" (lowering only, never removing).
 */
function capGoverned(init: ResolvedInit, kb: KnowledgeBase, inits: readonly ResolvedInit[], keyless: readonly Keyless[], runsWith: (init: ResolvedInit, file: RelPath) => boolean): ResolvedInit {
  const shape = (vendor: string, id: string) => kb.vendors.find((v) => v.vendor === vendor)?.initShapes.find((s) => s.id === id)?.match;
  const m = shape(init.site.vendor, init.site.shapeId);
  if (m === undefined || (m.kind !== "call" && m.kind !== "new") || m.governs === undefined) return init;
  const g = m.governs;
  const vendor = g.vendor ?? init.site.vendor;
  const settled = (v: ResolvedValue): boolean => v.kind === "literal" || v.kind === "undefined" || (v.kind === "object" && v.opaque.length === 0 && v.properties.every((p) => settled(p.value)));
  const at = (v: ResolvedValue, path: readonly string[]): ResolvedValue | undefined => {
    if (path.length === 0) return v;
    const next = v.kind === "object" ? v.properties.find((p) => p.key === path[0]) : undefined;
    return next === undefined ? undefined : at(next.value, path.slice(1));
  };
  const literalSetting = (i: ResolvedInit): boolean => {
    const s = i.site;
    // A call whose own setting keeps the concern protected is not one the default decides.
    if (i.effective.some((e) => e.state === "protected")) return false;
    const sm = shape(vendor, s.shapeId);
    const keys = sm !== undefined && (sm.kind === "call" || sm.kind === "new") ? (sm.onlyConfigKeys ?? []) : [];
    if (s.config === null || s.config.kind !== "object" || s.config.opaque.length > 0) return false;
    const written = s.config.properties.filter((p) => keys.includes(p.key));
    if (written.length === 0) return true;
    return written.every((p) => {
      if (!settled(p.value)) return false;
      const off = g.off === undefined ? undefined : at(p.value, g.off.property);
      return !(off !== undefined && off.kind === "literal" && off.value === g.off?.value);
    });
  };
  const reached =
    keyless.some((k) => k.vendor === vendor && g.shapes.includes(k.shapeId) && runsWith(init, k.location.file)) ||
    inits.some((i) => i.site.vendor === vendor && g.shapes.includes(i.site.shapeId) && !i.site.inString && runsWith(init, i.site.location.file) && literalSetting(i));
  if (reached) return init;
  const note = { kind: "unresolved" as const, location: init.site.location, text: "a default for every call", reason: "no call it decides was found where this setup may run: every call passes its own setting, which the scan cannot settle, or there is none" };
  return { ...init, effective: init.effective.map((e) => ({ ...e, certainty: weakest(e.certainty, "unresolved"), provenance: sortProvenance([...e.provenance, note]) })) };
}

/**
 * A file that calls an instance imported from a module of the target holds no needle when neither
 * the import nor the local name says the vendor (`import { tracker } from "../lib/tracking"`), so
 * the prefilter drops it and its calls are never seen. The files that import a read module which
 * imports a vendor package (also for its types only) and exports something are read too (one import
 * hop; reach's edges).
 */
function readImportersOfSdkModules(fs: TargetFs, files: readonly WalkedFile[], kb: KnowledgeBase, loader: Loader, facts: FileFacts[]): void {
  const modules = new Set<string>();
  for (const v of kb.vendors) {
    for (const p of v.packages) if (!p.name.startsWith("cdn:")) modules.add(p.name);
    for (const s of v.initShapes) for (const m of s.importFrom) modules.add(m);
  }
  const isSdk = (source: string): boolean => modules.has(source) || [...modules].some((m) => source.startsWith(`${m}/`));
  const read = new Set(facts.map((f) => f.file));
  const added: FileFacts[] = [];
  // A type-only import counts too (`import type`, `import { type X }`): a module that writes the vendor's
  // type on what it exports hands out the vendor's instance (`getClient(): PostHog | null`), read
  // through that written type.
  for (const seed of facts.filter((f) => (f.imports.some((i) => isSdk(i.source)) || importsTypesOf(f, isSdk)) && exportsAnything(f))) {
    for (const importer of importingFiles(fs, files, seed.file)) {
      if (read.has(importer)) continue;
      read.add(importer);
      const f = loader.facts(importer);
      if (f !== null) added.push(f);
    }
  }
  if (added.length === 0) return;
  facts.push(...added);
  facts.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
}

/** An `import type` of a vendor package at the top of any block (the facts keep no type-only import). */
function importsTypesOf(f: FileFacts, isSdk: (source: string) => boolean): boolean {
  return f.asts.some(({ ast }) => ast.program.body.some((s) => s.type === "ImportDeclaration" && s.importKind === "type" && isSdk(s.source.value)));
}

/** A top-level export (ES or CommonJS) in any block of the file. */
function exportsAnything(f: FileFacts): boolean {
  return f.asts.some(({ ast }) =>
    ast.program.body.some((s) => {
      if (s.type === "ExportDefaultDeclaration" || s.type === "ExportAllDeclaration") return true;
      if (s.type === "ExportNamedDeclaration") return s.exportKind !== "type";
      if (s.type !== "ExpressionStatement" || s.expression.type !== "AssignmentExpression") return false;
      const left = s.expression.left;
      if (left.type !== "MemberExpression") return false;
      const object = left.object;
      if (object.type === "Identifier") return object.name === "exports" || (object.name === "module" && left.property.type === "Identifier" && left.property.name === "exports");
      return object.type === "MemberExpression" && object.object.type === "Identifier" && object.object.name === "module";
    }),
  );
}

/** The import edges of a file as its syntax tree gives them (reach). */
function importReader(loader: Loader): ImportReader {
  return (file) => {
    const imports = loader.imports(file);
    if (imports === null) return null;
    return imports.filter((i) => i.typeOnly !== true).map((i) => ({ source: i.source, lazy: i.lazy === true, requireAt: i.kind === "require" ? i.location : null }));
  };
}

const FLOOR_REACH: Reachability = { status: "unknown", entry: null, chain: [], reason: "the per-file reading does not compute reach" };

/**
 * The presence floor: every file read on its own, with no cross-file
 * linking. Sites, values and later calls of one file only (a value from another file is unknown);
 * the package.json and lockfile give the version. Every risky value written in the file and every
 * knowledge-base default of an option an init leaves unset is a finding here, at "unresolved". The
 * cross-file reading may only set certainty and add evidence to these.
 */
function readFloor(r: Reading, facts: readonly FileFacts[], linkedFiles: ReadonlySet<RelPath>, linkedIds: ReadonlySet<string>): ResolvedInit[] {
  const out: ResolvedInit[] = [];
  const local: Reading = {
    ...r,
    counts: (initFile, callFile, call, initConditions, initAt, vendor) =>
      initFile === callFile &&
      runsOnLoad(initFile, callFile, call, initConditions) &&
      (holdsOnlyBefore(r.kb, vendor, call) ? initRunsOnLoad(initConditions) && sameFileRunsAfter(r.fs, call.location, initAt) : sameFileRunsAfter(r.fs, initAt, call.location)),
    mayRunWith: () => true,
    coversBySide: () => false,
    sharesEntry: (initFile, file) => initFile === file,
    reachability: () => FLOOR_REACH,
    floor: true,
  };
  for (const f of facts) {
    // A file where the cross-file reading found no call, element or snippet of any shape holds none
    // the per-file reading could find: it resolves fewer callees (no import is followed), never others.
    if (!linkedFiles.has(f.file)) continue;
    const resolver = createResolver(r.fs, { facts: (path) => (path === f.file ? f : null) }, { packageConstant: packageConstantLookup(r.kb), callbackGlobal: (callee, args, fn) => callbackGlobal(r.kb, callee, args, fn), initCallbackInstance: (callee, argIndex, property, paramIndex, file) => initCallbackInstance(r.kb, callee, argIndex, property, paramIndex, file) });
    for (const init of readSites(local, [f], resolver).inits) {
      // A site recognised by name that the cross-file reading traced to its package is that
      // reading's (it knows the package and version the name alone cannot give).
      if (init.site.untracedImport !== undefined && init.site.untiedCall !== true && linkedIds.has(init.site.id)) continue;
      out.push(floorCertainty(untracedNote(init)));
    }
  }
  return out;
}

/** A site recognised by its callee's name says so on every setting it shows. */
function untracedNote(init: ResolvedInit): ResolvedInit {
  const source = init.site.untracedImport;
  if (source === undefined) return init;
  const note =
    init.site.untracedByType === true
      ? {
          kind: "unresolved" as const,
          location: init.site.location,
          text: `an instance typed from "${source}"`,
          reason: "SDK import not traced: the init is on a value whose written type is the SDK's, and a type is not a runtime fact",
        }
      : {
          kind: "unresolved" as const,
          location: init.site.location,
          text: `import from "${source}"`,
          reason: "SDK import not traced: the call is recognised by its name only",
        };
  return { ...init, effective: init.effective.map((s) => (s.state === "protected" ? s : { ...s, provenance: sortProvenance([...s.provenance, note]) })) };
}

export function runInventory(options: RunOptions): InventoryRun {
  const rawFs = options.fs ?? nodeFs;
  const fs = createTargetFs(options.target, rawFs);
  const kb = loadKnowledgeBase();
  validateDeclaredDashboard(options.config, kb);
  const walk = walkTarget(fs.root, rawFs, { include: options.config.include, exclude: options.config.exclude });
  // One read of every file serves the readers' prefilter and both presence readings (PrefilterOptions.also).
  const needles = scanNeedles(kb);
  const kept = prefilter(walk.files, fs, needles.readers, { also: needles.also });
  // The judged vendors' presence reading, once (usedWithoutSetup). Every file it names as a judged
  // vendor's use is read by the readers too (CK9a B3): a line printed as "<vendor> used at" is never a
  // line the readers did not read, whatever form the search words missed.
  const judgedList = judgedPackageList(kb);
  const judgedPresent = judgedList.length === 0 ? [] : findPresentVendors(fs, walk.files, judgedList, kept.also?.[1]);
  const toRead = [...new Set([...kept.kept, ...judgedPresent.flatMap((p) => p.evidence.map((e) => e.location.file))])].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const notRead: FileNotRead[] = [];
  const loader = createLoader(fs, kb, walk, notRead, options.onFileRead);

  const facts: FileFacts[] = [];
  for (const path of toRead) {
    const f = loader.facts(path);
    if (f !== null) facts.push(f);
  }
  // Bare specifiers that name a module of the target (an alias, a workspace package) are followed by
  // the cross-file reading only.
  const localModule = localModuleResolver(fs, walk.files);
  const resolver = createResolver(fs, loader, { localModule, packageConstant: packageConstantLookup(kb), callbackGlobal: (callee, args, fn) => callbackGlobal(kb, callee, args, fn), initCallbackInstance: (callee, argIndex, property, paramIndex, file) => initCallbackInstance(kb, callee, argIndex, property, paramIndex, file) });
  const locks = buildLockfileIndex(fs, walk.files);
  notRead.push(...locks.problems);
  attachImportReader(fs, walk.files, importReader(loader));
  // A test fixed in code around an import there is read as an init's own (the "appears switched off in code" gate);
  // a name in a test there is read by the binding the resolver's scope finds where the test is written.
  attachEntryFunctionReader(fs, walk.files, (file) => loader.facts(file), (file) => conditionFolder(resolver, file), (file) => (resolver instanceof StaticResolver ? resolver.index(file) : null));
  readImportersOfSdkModules(fs, walk.files, kb, loader, facts);
  // An environment helper imported from a module of the target: its body is read there (SH-001, U2-ZODDEFAULT).
  settleHelperDefaults(facts, (file) => loader.facts(file), (from, source) => (source.startsWith(".") ? resolveImportPath(fs, from, source) : localModule(from, source)));
  // Bundler entries written through values (path.resolve(__dirname, ...)) are read with the resolver.
  const entries = withDeclaredEntries(
    findEntryPoints(fs, walk.files, kb, locks, (file) => bundlerEntryFiles(fs, file, loader.facts(file), resolver)),
    (options.config.entries ?? []).map((e) => e.value),
    options.config.file ?? CONFIG_FILE_NAME,
    walk.files,
  );
  // Positive evidence counts only from the init's own file or a file that one entry reaches together
  // with the init's file unconditionally, and never from a call under an environment or feature switch.
  const reach = createEvidenceReach(fs, walk.files, entries);
  const reachability = (file: RelPath): Reachability => computeReachability(fs, walk.files, entries, file);
  // Calls and markers tie by side: client init files cover client-side files, server inits the App
  // Router's server side.
  const sides = createTieSides(fs, walk.files, entries, kb, createUseReader(resolver));
  const kinds = new Map(walk.files.map((f) => [f.path, f.kind]));
  const reading: Reading = {
    fs,
    kb,
    config: options.config,
    locks,
    // ... and only when it runs after the init (a start that runs first finds no recorder),
    // or, for a method the knowledge base says holds only when it runs first (`before`), only
    // when it runs before an init that runs on load.
    counts: (initFile, callFile, call, initConditions, initAt, vendor) =>
      runsOnLoad(initFile, callFile, call, initConditions) &&
      reach.countsFor(initFile, callFile) &&
      (holdsOnlyBefore(kb, vendor, call) ? initRunsOnLoad(initConditions) && reach.runsAfter(call.location, initAt, true) : reach.runsAfter(initAt, call.location, initRunsOnLoad(initConditions))),
    mayRunWith: (initFile, file) => reach.mayRunWith(initFile, file),
    coversBySide: (site, file) => sides.select([{ id: site.id, at: site.location }], file, "call")?.covering.has(site.id) === true,
    sharesEntry: (initFile, file) => reach.countsFor(initFile, file),
    reachability,
    entryHeld: (site) => entrySiteHeld(fs, walk.files, entries, site.location),
    // A script, snippet or loader delivery and an HTML page run in the browser; a package import where
    // the framework rows place its file (KbOption.onlyInBrowser).
    runsIn: (site) => (site.delivery !== "npm" || ["html", "template"].includes(kinds.get(site.location.file) ?? "") ? "browser" : sides.runsIn(site.location.file)),
    dependsOn: dependencyReader(fs, walk.files),
    renderedOnLoad: (site) => sides.renderedOnLoad({ id: site.id, at: site.location }, (file, at) => onlyItsFunction(loader.facts(file), at)),
  };
  const linked = readSites(reading, facts, resolver, findPreloadSites(fs, walk.files, kb));
  const floor = readFloor(reading, facts, linked.shapeFiles, new Set(linked.sites.map((x) => x.id)));
  // Presence is decided by the floor, certainty by the linking.
  const merged = mergeFloor(floor, linked.inits, reachability);
  const inits = merged.inits;
  // The cross-file reading's mentions: the same function of the same files and sites.
  const calledMethods = new Set(linked.mentions.keys());

  // A vendor used only through a provider handed an instance made elsewhere, with no init of it found
  // anywhere: listed as used, with no init and no default findings.
  const withoutInit = new Map<VendorId, SourceLocation[]>();
  for (const ref of linked.references) {
    if (inits.some((i) => i.site.vendor === ref.vendor)) continue;
    withoutInit.set(ref.vendor, [...(withoutInit.get(ref.vendor) ?? []), ref.location]);
  }
  const sharesEntry = (initFile: RelPath, file: RelPath): boolean => reach.countsFor(initFile, file);
  const callSites = createCallSites({ facts, inits, kb, resolver, sharesEntry, sides });
  // A judged vendor the tree depends on, imports or calls, with no setup call found (a React Native SDK
  // started natively, a setup in a file the scan does not read): listed as used, never dropped.
  const unset = usedWithoutSetup(kb, inits, callSites, judgedPresent);
  for (const [vendor, at] of unset.without) {
    if (!withoutInit.has(vendor)) withoutInit.set(vendor, at);
  }
  const vendorIds = [...new Set([...inits.map((i) => i.site.vendor), ...withoutInit.keys()])].sort() as VendorId[];
  const uniqueNotRead = dedupeNotRead(notRead);
  const report: InventoryReport = {
    tool: { name: TOOL_NAME, version: TOOL_VERSION, kbChecked: kb.checked },
    files: { listed: walk.files.length, read: facts.length },
    // The products the release lists but does not judge in this version are shown where the tree depends on or loads them.
    vendors: withPresentVendors(summarizeVendors(inits, kb, withoutInit), withLoadersApart(findPresentVendors(fs, walk.files, undefined, kept.also?.[0]), unset.loadersApart)),
    inits,
    filesNotRead: uniqueNotRead,
    notVisibleFromCode: notVisibleFromCode(vendorIds, kb),
    outboundSends: [],
  };
  const initFor = (vendor: VendorId, file: RelPath): string | null => tieToInit(tieableInits(inits, vendor), file, sharesEntry, sides, "element", kb);
  const objectPasses = createObjectPasses({ facts, resolver });
  // The values every output hides: those the scan hides, for the inventory's own outputs too, and
  // the literal at every option the knowledge base names as carrying a secret key, whatever its status.
  const secrets = [...new Set([...assignedSecretTexts(withAssignedFacts(facts, assignedOptionFacts(inits, kb))), ...optionSecretTexts(inits, kb)])].sort((a, b) => b.length - a.length || (a < b ? -1 : a > b ? 1 : 0));
  return { report, kb, fs, locks, facts, walk, entries, calledMethods, floor, floorLosses: merged.losses, callSites, initFor, objectPasses, loadFacts: (path) => loader.facts(path), secrets };
}

/**
 * The judged vendors used with no init of them found: a dependency on, or an import of, a package one
 * of its init shapes is read from (a package two judged vendors read tells neither), a form of its own
 * setup (the presence list's judgedSetupForms: its snippet's loader, a call on the global its setup
 * defines, as a tag manager's snippet makes it), or a call its knowledge base lists as a data call.
 * Each with where it is used.
 */
function usedWithoutSetup(
  kb: KnowledgeBase,
  inits: readonly ResolvedInit[],
  callSites: (vendor: VendorId, methods: readonly string[]) => readonly CallSite[],
  judgedPresent: readonly PresentVendor[],
): { without: Map<VendorId, SourceLocation[]>; loadersApart: PresentVendor[] } {
  const withInit = new Set<string>(inits.map((i) => i.site.vendor));
  const out = new Map<VendorId, SourceLocation[]>();
  // A vendor with a setup found keeps, as also used, a loader of its setup seen in a file with no setup
  // of it (a second setup whose settings the code may not hold); in a file with one, it is that setup's.
  const initFiles = new Map<string, Set<string>>();
  for (const i of inits) initFiles.set(i.site.vendor, new Set([...(initFiles.get(i.site.vendor) ?? []), i.site.location.file]));
  const loadersApart: PresentVendor[] = [];
  // Read for every judged vendor (a package belongs to one vendor, so each vendor's evidence is its
  // own), then those with an init dropped: the list and its needles do not depend on the tree.
  for (const p of judgedPresent) {
    if (!withInit.has(p.vendor)) out.set(p.vendor as VendorId, p.evidence.map((e) => e.location));
    else {
      const apart = p.evidence.filter((e) => e.kind === "script" && !(initFiles.get(p.vendor)?.has(e.location.file) ?? false));
      if (apart.length > 0) loadersApart.push({ ...p, evidence: apart });
    }
  }
  for (const v of kb.vendors) {
    if (withInit.has(v.vendor) || out.has(v.vendor)) continue;
    const methods = [...new Set((v.dataCalls ?? []).map((d) => d.method))];
    if (methods.length === 0) continue;
    const sites = callSites(v.vendor, methods);
    if (sites.length > 0) out.set(v.vendor, sites.map((s) => s.location));
  }
  return { without: out, loadersApart };
}

/** The presence list's products with a judged vendor's loaders seen apart from its setup added (one entry per vendor, sorted). */
function withLoadersApart(present: readonly PresentVendor[], apart: readonly PresentVendor[]): PresentVendor[] {
  if (apart.length === 0) return [...present];
  const byVendor = new Map(present.map((p) => [p.vendor, p]));
  for (const a of apart) {
    const p = byVendor.get(a.vendor);
    const evidence = [...(p?.evidence ?? []), ...a.evidence].sort((x, y) => (x.location.file < y.location.file ? -1 : x.location.file > y.location.file ? 1 : x.location.startLine - y.location.startLine || x.location.startColumn - y.location.startColumn || (x.item < y.item ? -1 : x.item > y.item ? 1 : 0)));
    byVendor.set(a.vendor, { ...(p ?? a), evidence });
  }
  return [...byVendor.values()].sort((x, y) => (x.vendor < y.vendor ? -1 : x.vendor > y.vendor ? 1 : 0));
}

const JUDGED_PACKAGES = new WeakMap<KnowledgeBase, readonly PresenceEntry[]>();

/**
 * Per judged vendor, the packages only its call, `new` or JSX init shapes import from or its data calls
 * are made through (KbDataCall.packages: a React Native SDK started natively is read only through its
 * calls), its own setup forms from the presence list, and the loader URLs of its script-src shapes
 * (usedWithoutSetup).
 */
/**
 * The strings a file must hold to be read: the readers' needles (the knowledge base's), and those of
 * both presence readings (the presence list's products, the judged vendors' own packages and setup forms).
 */
export function scanNeedles(kb: KnowledgeBase): { readers: PrefilterNeedles; also: PrefilterNeedles[] } {
  return { readers: readerNeedles(kb), also: [presenceNeedles(), presenceNeedles(judgedPackageList(kb))] };
}

export function judgedPackageList(kb: KnowledgeBase): readonly PresenceEntry[] {
  const kept = JUDGED_PACKAGES.get(kb);
  if (kept !== undefined) return kept;
  const owners = new Map<string, Set<string>>();
  const own = (spec: string, vendor: string): void => {
    if (!/^(?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*(?:\/[\w.-]+)*$/.test(spec)) return;
    const pkg = spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : (spec.split("/")[0] as string);
    owners.set(pkg, new Set([...(owners.get(pkg) ?? []), vendor]));
  };
  for (const v of kb.vendors) {
    for (const s of v.initShapes) {
      const m = s.match;
      if (m === undefined || m === null || (m.kind !== "call" && m.kind !== "new" && m.kind !== "jsx")) continue;
      for (const spec of s.importFrom) own(spec, v.vendor);
    }
    for (const d of v.dataCalls ?? []) for (const spec of d.packages ?? []) own(spec, v.vendor);
  }
  const setup = new Map(loadJudgedSetupForms().map((f) => [f.vendor, f]));
  const list: PresenceEntry[] = [];
  for (const v of kb.vendors) {
    const own = setup.get(v.vendor);
    const packages = [...new Set([...[...owners].filter(([, o]) => o.size === 1 && o.has(v.vendor)).map(([p]) => p), ...(own?.packages ?? [])])].sort();
    // Its loaders: the presence list's, and every script-src shape's URL known without an attribute
    // (a loader URL written anywhere in code is at least "used", even where the route that hands it
    // to a script is not read), as the list's patterns read a URL (no scheme, no "//").
    const loaders = v.initShapes.flatMap((sh) => (sh.match?.kind === "script-src" && sh.match.attributes === undefined ? sh.match.urlPatterns.map((u) => u.replace(/^[a-z][a-z0-9+.-]*:/i, "").replace(/^\/\//, "")) : []));
    const scripts = [...new Set([...(own?.scripts ?? []), ...loaders])];
    const calls = own?.calls ?? [];
    if (packages.length + scripts.length + calls.length > 0) list.push({ vendor: v.vendor, name: v.vendor, packages, imports: [], exports: [], scripts, calls });
  }
  JUDGED_PACKAGES.set(kb, list);
  return list;
}

function dedupeNotRead(list: readonly FileNotRead[]): FileNotRead[] {
  const seen = new Set<string>();
  const out: FileNotRead[] = [];
  for (const item of [...list].sort(compareNotRead)) {
    const k = `${item.file}\0${item.reason}\0${item.line ?? ""}\0${item.column ?? ""}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(item);
  }
  return out;
}

const VIEW_KINDS: ReadonlySet<FileKind> = new Set([...MARKUP_KINDS, "jsx", "tsx"]);

/** Files of the walk that match `declared.sensitivePaths` (pathEntryRegExp: a folder entry covers the files under it), sorted. */
function sensitiveFiles(files: readonly WalkedFile[], config: ToolConfig): RelPath[] {
  const globs = config.declared.sensitivePaths?.value ?? [];
  if (globs.length === 0) return [];
  const res = globs.map((g) => pathEntryRegExp(g));
  return files.filter((f) => (SCRIPT_KINDS.has(f.kind) || MARKUP_KINDS.has(f.kind)) && res.some((r) => r.test(f.path))).map((f) => f.path);
}

/** The view files in the directories of `marked`, other than those files (SR-020's siblings). */
function siblingViews(files: readonly WalkedFile[], marked: readonly RelPath[]): RelPath[] {
  if (marked.length === 0) return [];
  const dir = (p: RelPath): string => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
  const dirs = new Set(marked.map(dir));
  const own = new Set(marked);
  return files.filter((f) => VIEW_KINDS.has(f.kind) && dirs.has(dir(f.path)) && !own.has(f.path)).map((f) => f.path);
}

/** `facts` plus the facts of `extra` files not already in it, sorted by file. */
function withFiles(facts: readonly FileFacts[], extra: readonly RelPath[], load: (path: RelPath) => FileFacts | null): FileFacts[] {
  const have = new Set(facts.map((f) => f.file));
  const added = extra.filter((p) => !have.has(p)).map(load).filter((f): f is FileFacts => f !== null);
  if (added.length === 0) return [...facts];
  return [...facts, ...added].sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
}

export function runScan(options: RunOptions, rules: readonly Rule[] = RULES): ScanReport {
  return runScanChecked(options, rules).report;
}

/** `scan` with the floor invariant's result: the CLI reports a loss and exits 2 in test mode. */
/** `inits`: the run's inits, for the terminal's vendor lines only (display; never in JSON). `secrets`: InventoryRun.secrets. */
export function runScanChecked(options: RunOptions, rules: readonly Rule[] = RULES): { report: ScanReport; floorLosses: readonly FloorLoss[]; inits?: readonly ResolvedInit[]; notes?: TerminalNotes; secrets?: readonly string[] } {
  const run = runInventory(options);
  const { report: inv, kb, fs, facts, walk, entries } = run;
  // SR-021: the views the user declares sensitive are read even when they never mention an SDK, so
  // the rules see their elements. Nothing is read when sensitivePaths is not declared.
  // A secret key with no distinctive form is a key fact where code writes it at an init option that
  // carries it (src/facts/assigned.ts); its value, and every value assigned in a deployment file, is
  // hidden in every output.
  const ruleFacts = withAssignedFacts(withFiles(facts, sensitiveFiles(walk.files, options.config), run.loadFacts), assignedOptionFacts(inv.inits, kb));
  const secrets = [...new Set([...run.secrets, ...assignedSecretTexts(ruleFacts)])].sort((a, b) => b.length - a.length || (a < b ? -1 : a > b ? 1 : 0));
  // The rules see the run's --experimental (the CLI flag or the configuration file), not only the file's.
  const input: RuleInput = { inits: inv.inits, floor: run.floor, facts: ruleFacts, config: { ...options.config, experimental: options.experimental }, kb, callSites: run.callSites, initFor: run.initFor, objectPasses: run.objectPasses };
  const active = rules.filter((r) => options.experimental || !r.experimental);
  // The experimental rules alone also see the views beside a view that carries a privacy marker
  // (SR-020 compares siblings); the other rules see the same files with or without the flag, so
  // --experimental never changes their findings or the exit code.
  const experimentalInput: RuleInput = active.some((r) => r.experimental) ? { ...input, facts: withFiles(ruleFacts, siblingViews(walk.files, markedViewFiles(ruleFacts, kb)), run.loadFacts) } : input;
  // A gate never removes a finding: the effective settings keep their own state under a gate, and
  // buildFindings caps what a gate bears on at "unresolved" with the gate's evidence.
  const hits = active.flatMap((r) => r.evaluate(r.experimental ? experimentalInput : input));
  const built = buildFindings({
    hits,
    inits: inv.inits,
    facts,
    fs,
    kb,
    config: options.config,
    experimental: options.experimental,
    rules: active,
    reach: (file) => computeReachability(fs, walk.files, entries, file),
    versionOf: (file, name) => resolvePackageVersion(fs, run.locks, file, name),
    gitIgnored: new Set(walk.files.filter((f) => f.gitIgnored === true).map((f) => f.path)),
    secrets,
  });
  // Suppression comments: a rule id is known when any rule of the tool has it.
  const applied = applySuppressions(built, fs, rules.map((r) => r.id), (text) => redactEvidence(text, kb, secrets));
  const suppressed = applied.suppressed;
  const findings = keepSuppressedOptions(applied.findings, kb, active);
  const report: ScanReport = {
    tool: inv.tool,
    files: inv.files,
    // Nothing can be shown to run: said first, in every output (the exit code is unchanged).
    ...(entries.length === 0 && inv.inits.length > 0 ? { noEntryPoint: NO_ENTRY_POINT_NOTICE } : {}),
    vendors: inv.vendors,
    findings,
    filesNotRead: inv.filesNotRead,
    notVisibleFromCode: inv.notVisibleFromCode,
    suppressed,
    outboundSends: inv.outboundSends,
  };
  // Settings neither reported nor cleared: named in every output, never silent (report/untold.ts).
  const untold = couldNotTell(findings, inv.inits, rules);
  if (untold.length > 0) report.couldNotTell = untold;
  return { report, floorLosses: run.floorLosses, inits: inv.inits, notes: createTerminalNotes(fs, walk.files, kb, rules.map((r) => r.id), secrets), secrets };
}
