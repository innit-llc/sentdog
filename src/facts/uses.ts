// Where code held in a function runs: what holds that function, and where it is called.
//
// An init inside a function runs where that function is called, not wherever its module is loaded
// (the tie by side): a file that imports a constant from the init's module loads the module but never
// starts the SDK. Only a call (or a JSX render of a component) runs a function. Any other reference
// (`export default f;`, a re-export, a property of an object or class, an argument to a wrapper such
// as `once(...)` or `setTimeout(...)`, an assignment) does not run it: it passes the question on to
// the uses of whatever now holds the function. reach.ts (TieSides) asks this reader what holds an
// init's function and where it goes in each module, and follows the exports across modules. Only the
// whole-file block of a JavaScript or TypeScript module is read for holders; code in any other block
// (a page script, a component file's script) is taken to run as its file loads, as before. Nothing is
// evaluated.
//
// Choices where the specification is silent:
// - The outermost function around the code that is not invoked in place decides; code in functions
//   inside it (an effect, a handler) is taken to run when it runs, its condition shown elsewhere.
// - A holder is a binding (any scope) or an export, with a member path inside it: `{ start() {} }`
//   is member `start` of the object; a static class member is a member of the class; the constructor,
//   an instance field and an instance method run when the class is constructed (`new C()`, then the
//   method is a member of the new object) or rendered (`<C />`, whose lifecycle runs them).
// - A reference that passes the function somewhere this reader cannot follow (an argument: the
//   wrapper may call it; an array, a return value, a JSX attribute, a getter) is "maybe": the function
//   may run anywhere its module is loaded, which may only make a tie less certain. An argument also
//   passes on to the call's result (`const start = once(() => ...)`).
// - A reference that reaches no call the walk can see (`typeof f`, `if (f)`, an alias or an object
//   nothing uses, an export no module imports) is "maybe" too: it never gives a tie, and it keeps
//   another init from being the only one that ties. Only a function with no reference at all, or one
//   whose every reference reaches a call, is not "maybe".

import type { Node as BabelNode } from "@babel/types";
import { isFunctionNode, keyName, locOf, unwrap, walk } from "./ast.ts";
import { StaticResolver } from "../resolve/resolve.ts";
import { cjsExportName, isModuleExports, type Binding, type FileIndex } from "../resolve/scope.ts";
import type { RelPath, Resolver, SourceLocation } from "../types.ts";

/** An export of a module that now holds the function: export `name`, at member `path` inside it ("*": CommonJS `module.exports` as a whole). */
export interface Passed {
  name: string;
  path: readonly string[];
}

/** Where a function goes inside one module. */
export interface Follow {
  /** Calls and JSX renders of the function in the module. */
  runs: SourceLocation[];
  /** Exports of the module that now hold it. */
  exports: Passed[];
  /** Some reference passes it somewhere this reader cannot follow: it may run wherever its module is loaded. */
  maybe: boolean;
}

/** What holds the code at a location: nothing (it runs as its module loads), or a function, with where that function goes. */
export type Holding = { kind: "load" } | ({ kind: "held"; key: string } & Follow);

/** A name the module exports from another module (`export { a as b } from "x"`, `export * as ns from "x"`, `export * from "x"`: imported and exported "*"). */
export interface Reexport {
  source: string;
  imported: string;
  exported: string;
}

export interface UseReader {
  /** What holds the code at `at`, and where the holding function goes in its own module. */
  holderOf(file: RelPath, at: SourceLocation): Holding;
  /**
   * Where the value a module imports as export `name` (at member `path` inside it) goes in `file`;
   * `from` accepts the import sources that point at the exporting module. Null when no binding of
   * `file` takes that export.
   */
  importedRuns(file: RelPath, from: (source: string) => boolean, name: string, path: readonly string[]): Follow | null;
  /** The names the module exports from other modules. */
  reexports(file: RelPath): readonly Reexport[];
}

const MODULE_FILE = /\.(?:[cm]?[jt]sx?)$/;
const CALLS: ReadonlySet<string> = new Set(["CallExpression", "OptionalCallExpression", "NewExpression"]);
const MEMBERS: ReadonlySet<string> = new Set(["MemberExpression", "OptionalMemberExpression"]);
const SKIP: ReadonlySet<string> = new Set(["ImportDeclaration", "ExportAllDeclaration", "LabeledStatement", "BreakStatement", "ContinueStatement"]);
const WRAPPERS: ReadonlySet<string> = new Set(["TSAsExpression", "TSSatisfiesExpression", "TSNonNullExpression", "TSTypeAssertion", "TSInstantiationExpression", "TypeCastExpression", "ParenthesizedExpression"]);
const CLASS_FIELDS: ReadonlySet<string> = new Set(["ClassProperty", "ClassPrivateProperty", "ClassAccessorProperty"]);
/** The member path step "constructed": what runs on `new C()` or `<C />`; never a property name. */
const NEW = "\0new";
/** Longest member path followed (deeper: "maybe"). */
const MAX_PATH = 8;
/** Most bindings one follow visits (more: "maybe"). */
const MAX_STEPS = 2000;

type Loc = { line: number; column: number };
const before = (a: Loc, b: Loc): boolean => a.line < b.line || (a.line === b.line && a.column <= b.column);

/** Whether node `n` spans the 1-based location `at` (start to end). */
function spans(n: BabelNode, at: SourceLocation): boolean {
  const l = n.loc;
  if (!l) return false;
  return before(l.start, { line: at.startLine, column: at.startColumn - 1 }) && before({ line: at.endLine, column: at.endColumn - 1 }, l.end);
}

/** Whether `id` (an Identifier child of `parent`) is read as a value there, not declared, named or typed. */
function isValueReference(id: BabelNode, parent: BabelNode, grand: BabelNode | undefined): boolean {
  const p = parent as unknown as Record<string, unknown>;
  switch (parent.type) {
    case "MemberExpression":
    case "OptionalMemberExpression":
      return p.property !== id || p.computed === true;
    case "ObjectProperty":
      if (grand?.type === "ObjectPattern") return false;
      return p.key !== id || p.computed === true;
    case "ObjectMethod":
    case "ClassMethod":
    case "ClassPrivateMethod":
    case "ClassProperty":
    case "ClassPrivateProperty":
    case "ClassAccessorProperty":
      if (p.key === id && p.computed !== true) return false;
      return (p.params as unknown[] | undefined)?.includes(id) !== true;
    case "VariableDeclarator":
      return p.id !== id;
    case "FunctionDeclaration":
    case "FunctionExpression":
    case "ArrowFunctionExpression":
      return p.id !== id && !(p.params as unknown[]).includes(id);
    case "ClassDeclaration":
    case "ClassExpression":
      return p.id !== id;
    case "AssignmentPattern":
      return p.left !== id;
    case "ArrayPattern":
    case "RestElement":
    case "CatchClause":
    case "ExportSpecifier":
    case "ExportNamespaceSpecifier":
    case "ExportDefaultSpecifier":
      return false;
    default:
      return true;
  }
}

type ImportBinding = Extract<Binding, { kind: "import" }>;

interface ModuleIndex {
  /** The references to each binding of the module (Identifier and JSXIdentifier nodes), by the binding's node. */
  uses: Map<BabelNode, BabelNode[]>;
  /** The module's import bindings that are referenced or exported again. */
  imports: ImportBinding[];
  /** The names each binding is exported under (`export { f as g }`, `export default f;`, `exports.g = f`). */
  exportNames: Map<BabelNode, string[]>;
  reexports: Reexport[];
}

/** A binding to follow (`first`: the function's own holder, which may have no reference at all), or an export that now holds it. */
type Seed = { binding: BabelNode; path: readonly string[]; first?: true } | { passed: Passed };

export function createUseReader(resolver: Resolver): UseReader | undefined {
  if (!(resolver instanceof StaticResolver)) return undefined;
  const modules = new Map<RelPath, ModuleIndex>();
  const ids = new Map<BabelNode, number>();
  const idOf = (n: BabelNode): number => {
    let i = ids.get(n);
    if (i === undefined) ids.set(n, (i = ids.size));
    return i;
  };

  const moduleIndex = (file: RelPath): ModuleIndex => {
    const cached = modules.get(file);
    if (cached !== undefined) return cached;
    const out: ModuleIndex = { uses: new Map(), imports: [], exportNames: new Map(), reexports: [] };
    modules.set(file, out);
    const idx = resolver.index(file);
    if (idx === null) return out;
    const imports = new Set<ImportBinding>();
    const record = (name: string, node: BabelNode): void => {
      const b = idx.lookup(name, node);
      if (b === null) return;
      const list = out.uses.get(b.node);
      if (list === undefined) out.uses.set(b.node, [node]);
      else list.push(node);
      if (b.kind === "import") imports.add(b);
    };
    for (const { ast } of idx.facts.asts) {
      walk(ast.program, (node, ancestors) => {
        if (SKIP.has(node.type)) return false;
        const parent = ancestors[ancestors.length - 1];
        if (parent === undefined) return;
        if (node.type === "Identifier") {
          if (isValueReference(node, parent, ancestors[ancestors.length - 2])) record(node.name, node);
        } else if (node.type === "JSXIdentifier") {
          // `<Monitor />` and `<ns.Monitor />`: a component in markup; attribute names are not.
          const isName = (parent.type === "JSXOpeningElement" && (parent as { name: BabelNode }).name === node) || (parent.type === "JSXMemberExpression" && (parent as { object: BabelNode }).object === node);
          if (!isName || (parent.type === "JSXOpeningElement" && !/^[A-Z]/.test(node.name))) return;
          record(node.name, node);
        }
      });
    }
    for (const [exported, e] of idx.exports) {
      if (e.kind === "reexport") {
        out.reexports.push({ source: e.source, imported: e.imported, exported });
        continue;
      }
      const b = e.kind === "local" ? idx.lookup(e.localName, e.ast.program) : e.node.type === "Identifier" ? idx.lookup(e.node.name, e.node) : null;
      if (b === null) continue;
      const names = out.exportNames.get(b.node);
      if (names === undefined) out.exportNames.set(b.node, [exported]);
      else names.push(exported);
      if (b.kind === "import") imports.add(b);
    }
    for (const source of idx.starSources) out.reexports.push({ source, imported: "*", exported: "*" });
    out.imports = [...imports];
    return out;
  };

  /** Follows the seeds through the module's references; references inside `exclude` (the function itself) are skipped. */
  const follow = (file: RelPath, idx: FileIndex, seeds: readonly Seed[], exclude: BabelNode | null, out: Follow): Follow => {
    const mi = moduleIndex(file);
    const seen = new Set<string>();
    const queue: Seed[] = [...seeds];
    let steps = 0;
    while (queue.length > 0) {
      const s = queue.pop() as Seed;
      if ("passed" in s) {
        const key = `e\0${s.passed.name}\0${s.passed.path.join("\0")}`;
        if (!seen.has(key)) {
          seen.add(key);
          out.exports.push(s.passed);
        }
        continue;
      }
      if (s.path.length > MAX_PATH || ++steps > MAX_STEPS) {
        out.maybe = true;
        continue;
      }
      const key = `${idOf(s.binding)}\0${s.path.join("\0")}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const names = mi.exportNames.get(s.binding) ?? [];
      const refs = (mi.uses.get(s.binding) ?? []).filter((ref) => exclude === null || !within(idx, ref, exclude));
      // A binding a reference put the function in, that nothing uses or exports: the reference reaches no call.
      if (s.first !== true && names.length === 0 && refs.length === 0) out.maybe = true;
      for (const name of names) queue.push({ passed: { name, path: s.path } });
      for (const ref of refs) {
        if (ref.type === "JSXIdentifier") rendered(idx, file, ref, s.path, out);
        else referenced(idx, file, ref, s.path, out, queue);
      }
    }
    return out;
  };

  const holderOf = (file: RelPath, at: SourceLocation): Holding => {
    if (!MODULE_FILE.test(file)) return LOAD;
    const idx = resolver.index(file);
    if (idx === null) return LOAD;
    for (const { block, ast } of idx.facts.asts) {
      if (block.origin !== "whole-file") continue;
      const stmt = (ast.program.body as BabelNode[]).find((s) => spans(s, at));
      if (stmt === undefined) continue;
      const held = outermostHeld(idx, pathAt(stmt, at));
      if (held === null) return LOAD;
      const out: Follow = { runs: [], exports: [], maybe: false };
      const seeds: Seed[] = [];
      holdersOf(idx, file, held, [], out, seeds);
      follow(file, idx, seeds.map((s) => ("binding" in s ? { ...s, first: true as const } : s)), held, out);
      const l = held.loc?.start;
      return { kind: "held", key: `${file}\0${l?.line ?? 0}:${l?.column ?? 0}`, ...out };
    }
    return LOAD;
  };

  const importedRuns = (file: RelPath, from: (source: string) => boolean, name: string, path: readonly string[]): Follow | null => {
    const out: Follow = { runs: [], exports: [], maybe: false };
    const idx = resolver.index(file);
    if (idx === null) return null;
    const seeds: Seed[] = [];
    for (const b of moduleIndex(file).imports) {
      if (!from(b.source)) continue;
      if (name === "*") {
        // CommonJS `module.exports = ...`: a namespace or default import is the value itself.
        if (b.imported === "*" || b.imported === "default") seeds.push({ binding: b.node, path });
        else if (path.length > 0 && b.imported === path[0]) seeds.push({ binding: b.node, path: path.slice(1) });
      } else if (b.imported === name) seeds.push({ binding: b.node, path });
      else if (b.imported === "*") seeds.push({ binding: b.node, path: [name, ...path] });
    }
    return seeds.length === 0 ? null : follow(file, idx, seeds, null, out);
  };

  return { holderOf, importedRuns, reexports: (file) => moduleIndex(file).reexports };
}

const LOAD: Holding = { kind: "load" };

function within(idx: FileIndex, n: BabelNode, region: BabelNode): boolean {
  if (idx.astOf(n) !== idx.astOf(region)) return false;
  return (region.start ?? 0) <= (n.start ?? -1) && (n.end ?? Infinity) <= (region.end ?? -1);
}

/** The parent of `n` past value-preserving wrappers (`as`, `!`, parentheses), and the child directly under it. */
function climb(idx: FileIndex, n: BabelNode): [BabelNode | null, BabelNode] {
  let child = n;
  let p = idx.parentOf(n);
  while (p !== null && WRAPPERS.has(p.type)) {
    child = p;
    p = idx.parentOf(p);
  }
  return [p, child];
}

function memberName(m: BabelNode): string | null {
  const n = m as { property: BabelNode; computed?: boolean };
  return keyName(n.property, n.computed === true);
}

/** Whether `fn` is called where it is written: `(() => ...)()`, `(function () {}).call(this)`. */
function invokedInPlace(idx: FileIndex, fn: BabelNode): boolean {
  const [p, c] = climb(idx, fn);
  if (p === null) return false;
  if (CALLS.has(p.type)) return (p as { callee: BabelNode }).callee === c;
  if (MEMBERS.has(p.type) && (p as { object: BabelNode }).object === c) {
    const key = memberName(p);
    if (key !== "call" && key !== "apply") return false;
    const [pp, cc] = climb(idx, p);
    return pp !== null && CALLS.has(pp.type) && (pp as { callee: BabelNode }).callee === cc;
  }
  return false;
}

/**
 * The outermost node on `path` that holds the code at its end in something that does not run as the
 * module loads: a function not invoked in place, or the value of an instance field of a class (it
 * runs when the class is constructed); null when the code runs on load.
 */
function outermostHeld(idx: FileIndex, path: readonly BabelNode[]): BabelNode | null {
  const held = (n: BabelNode): boolean => isFunctionNode(n) && !invokedInPlace(idx, n);
  for (let i = 0; i < path.length; i++) {
    const n = path[i] as BabelNode;
    if (CLASS_FIELDS.has(n.type)) {
      // Code written straight in an instance field's value; a function further in decides instead.
      const value = (n as { value?: BabelNode | null }).value;
      if ((n as { static?: boolean }).static !== true && value != null && path[i + 1] === value && !path.slice(i + 1).some(held)) return n;
      continue;
    }
    if (held(n)) return n;
  }
  return null;
}

/** The nodes from `stmt` down to the innermost node that spans `at`, outermost first. */
function pathAt(stmt: BabelNode, at: SourceLocation): BabelNode[] {
  const out: BabelNode[] = [];
  walk(stmt, (node) => {
    if (!spans(node, at)) return false;
    out.push(node);
    return true;
  });
  return out;
}

/** Seeds for what holds `node` (a function, a class member or a class), the function sitting at `prefix` inside it. */
function holdersOf(idx: FileIndex, file: RelPath, node: BabelNode, prefix: readonly string[], out: Follow, seeds: Seed[]): void {
  switch (node.type) {
    case "FunctionDeclaration":
    case "ClassDeclaration": {
      const id = (node as { id?: BabelNode | null }).id;
      if (id != null && id.type === "Identifier") bindTo(idx, id.name, idx.parentOf(node) ?? node, prefix, out, seeds);
      else passOn(idx, file, node, prefix, out, seeds);
      return;
    }
    case "ObjectMethod": {
      const m = node as unknown as { kind: string; key: BabelNode; computed: boolean };
      const obj = idx.parentOf(node);
      const key = keyName(m.key, m.computed);
      // A getter or a setter runs on a read or a write, which this reader does not follow.
      if (m.kind !== "method" || key === null || obj === null || obj.type !== "ObjectExpression") out.maybe = true;
      else passOn(idx, file, obj, [key, ...prefix], out, seeds);
      return;
    }
    case "ClassMethod":
    case "ClassPrivateMethod":
    case "ClassProperty":
    case "ClassPrivateProperty":
    case "ClassAccessorProperty":
      classMember(idx, file, node, prefix, out, seeds);
      return;
    default: {
      const [p, c] = climb(idx, node);
      if (p !== null && CLASS_FIELDS.has(p.type) && (p as { value?: BabelNode }).value === c) classMember(idx, file, p, prefix, out, seeds);
      else passOn(idx, file, node, prefix, out, seeds);
    }
  }
}

/** A class member holding the function: a static member is a member of the class; the rest run on construction. */
function classMember(idx: FileIndex, file: RelPath, member: BabelNode, prefix: readonly string[], out: Follow, seeds: Seed[]): void {
  const body = idx.parentOf(member);
  const cls = body === null ? null : idx.parentOf(body);
  const m = member as unknown as { kind?: string; key: BabelNode; computed?: boolean; static?: boolean; value?: BabelNode | null };
  if (cls === null || (cls.type !== "ClassDeclaration" && cls.type !== "ClassExpression") || m.kind === "get" || m.kind === "set") {
    out.maybe = true;
    return;
  }
  let step: string[];
  // A class component's render method runs where the component renders: it is the component itself
  // (a page's default export the framework renders, a JSX render of the class), as a function component is.
  if (member.type === "ClassMethod" && m.kind === "method" && m.static !== true && keyName(m.key, m.computed === true) === "render" && isComponentClass(idx, cls)) step = [];
  // The constructor, and an instance field whose value is not a function, run on construction.
  else if (m.kind === "constructor" || (CLASS_FIELDS.has(member.type) && m.static !== true && !(m.value != null && isFunctionNode(unwrap(m.value))))) step = [NEW];
  else {
    const key = member.type === "ClassPrivateMethod" || member.type === "ClassPrivateProperty" ? null : keyName(m.key, m.computed === true);
    if (key === null) {
      out.maybe = true;
      return;
    }
    step = m.static === true ? [key] : [NEW, key];
  }
  holdersOf(idx, file, cls, [...step, ...prefix], out, seeds);
}

/** The packages whose classes a component class extends: React's, Preact's and Next.js's document and app. */
const COMPONENT_BASES: ReadonlySet<string> = new Set(["react", "preact", "preact/compat", "next/document", "next/app"]);

/**
 * A class component: its superclass is an import from a component package (`Component`,
 * `PureComponent`, Next.js's `Document` or `App`, under any local name), or a member of one
 * (`React.Component`).
 */
function isComponentClass(idx: FileIndex, cls: BabelNode): boolean {
  let sup = (cls as { superClass?: BabelNode | null }).superClass ?? null;
  while (sup !== null && MEMBERS.has(sup.type)) sup = (sup as { object: BabelNode }).object;
  if (sup === null || sup.type !== "Identifier") return false;
  const b = idx.lookup(sup.name, cls);
  return b !== null && b.kind === "import" && COMPONENT_BASES.has(b.source);
}

function bindTo(idx: FileIndex, name: string, from: BabelNode, path: readonly string[], out: Follow, seeds: Seed[]): void {
  const b = idx.lookup(name, from);
  if (b === null) out.maybe = true;
  else seeds.push({ binding: b.node, path });
}

/** A reference `ref` to a binding that holds the function at `path`: where it runs, or where it passes the function on. */
function referenced(idx: FileIndex, file: RelPath, ref: BabelNode, path: readonly string[], out: Follow, seeds: Seed[]): void {
  let cur = ref;
  let k = 0;
  for (;;) {
    const [p, c] = climb(idx, cur);
    if (p !== null && MEMBERS.has(p.type) && (p as { object: BabelNode }).object === c) {
      const key = memberName(p);
      if (k < path.length) {
        if (key === null) out.maybe = true;
        // Another member of the holder is not the function.
        if (key !== path[k]) return;
        k++;
        cur = p;
        continue;
      }
      // A member of the function itself: `f.call(...)` runs it, `f.bind(...)` passes it on.
      const [pp, cc] = climb(idx, p);
      const called = pp !== null && CALLS.has(pp.type) && (pp as { callee: BabelNode }).callee === cc;
      if (called && (key === "call" || key === "apply")) out.runs.push(locOf(file, pp));
      else if (called && key === "bind") passOn(idx, file, pp, [], out, seeds);
      else out.maybe = true;
      return;
    }
    const rest = path.slice(k);
    if (p !== null && CALLS.has(p.type) && (p as { callee: BabelNode }).callee === c) {
      // Calling the holder does not run one of its members; constructing a class runs its constructor.
      if (rest.length === 0) out.runs.push(locOf(file, p));
      else if (rest[0] === NEW && p.type === "NewExpression") {
        if (rest.length === 1) out.runs.push(locOf(file, p));
        else passOn(idx, file, p, rest.slice(1), out, seeds);
      }
      return;
    }
    if (p !== null && p.type === "TaggedTemplateExpression" && (p as { tag: BabelNode }).tag === c) {
      if (rest.length === 0) out.runs.push(locOf(file, p));
      return;
    }
    passOn(idx, file, c, rest, out, seeds);
    return;
  }
}

/** A component reference in markup (`<C />`, `<ns.C />`): a render runs a function component and a class's lifecycle. */
function rendered(idx: FileIndex, file: RelPath, ref: BabelNode, path: readonly string[], out: Follow): void {
  let cur = ref;
  let p = idx.parentOf(cur);
  let k = 0;
  while (p !== null && p.type === "JSXMemberExpression" && (p as { object: BabelNode }).object === cur) {
    if (k >= path.length || (p as unknown as { property: { name: string } }).property.name !== path[k]) return;
    k++;
    cur = p;
    p = idx.parentOf(cur);
  }
  if (p === null || p.type !== "JSXOpeningElement") return;
  const rest = path.slice(k);
  if (rest.length === 0 || rest[0] === NEW) out.runs.push(locOf(file, p));
}

/** The value `x` (holding the function at `prefix`) goes into its context: a binding, an export, or somewhere unknown. */
function passOn(idx: FileIndex, file: RelPath, x: BabelNode, prefix: readonly string[], out: Follow, seeds: Seed[]): void {
  let cur = x;
  let pre = [...prefix];
  for (;;) {
    const [p, c] = climb(idx, cur);
    if (p === null) {
      out.maybe = true;
      return;
    }
    const n = p as unknown as Record<string, BabelNode | null | undefined> & { operator?: string; computed?: boolean };
    switch (p.type) {
      case "VariableDeclarator": {
        if (n.init !== c) return;
        const id = n.id as BabelNode;
        if (id.type === "Identifier") bindTo(idx, id.name, id, pre, out, seeds);
        else if (id.type === "ObjectPattern" && pre.length > 0) destructured(idx, id, pre, out, seeds);
        else out.maybe = true;
        return;
      }
      case "AssignmentExpression": {
        if (n.right !== c) return;
        const left = unwrap(n.left as BabelNode);
        if (n.operator === "=" && left.type === "Identifier") bindTo(idx, left.name, left, pre, out, seeds);
        else if (n.operator === "=" && isModuleExports(left)) {
          seeds.push({ passed: { name: "*", path: pre } });
          seeds.push({ passed: { name: "default", path: pre } });
        } else {
          const name = n.operator === "=" ? cjsExportName(left) : null;
          if (name !== null) seeds.push({ passed: { name, path: pre } });
          else out.maybe = true;
        }
        return;
      }
      case "ObjectProperty": {
        if (n.value !== c) {
          out.maybe = true;
          return;
        }
        const obj = idx.parentOf(p);
        const key = keyName(n.key as BabelNode, n.computed === true);
        if (key === null || obj === null || obj.type !== "ObjectExpression") {
          out.maybe = true;
          return;
        }
        pre = [key, ...pre];
        cur = obj;
        continue;
      }
      case "SpreadElement": {
        const host = idx.parentOf(p);
        if (host === null || host.type !== "ObjectExpression") {
          out.maybe = true;
          return;
        }
        cur = host;
        continue;
      }
      case "ConditionalExpression":
        if (n.test === c) {
          out.maybe = true;
          return;
        }
        cur = p;
        continue;
      case "LogicalExpression":
        cur = p;
        continue;
      case "SequenceExpression": {
        const list = (p as unknown as { expressions: BabelNode[] }).expressions;
        if (list[list.length - 1] !== c) {
          out.maybe = true;
          return;
        }
        cur = p;
        continue;
      }
      case "CallExpression":
      case "OptionalCallExpression":
      case "NewExpression":
        if (n.callee === c) {
          // A value made from the function (`f.bind(x)`) called in place.
          if (pre.length === 0) out.runs.push(locOf(file, p));
          return;
        }
        // An argument: the wrapper may call it, and its result may be the function (`once(fn)`).
        out.maybe = true;
        if (pre.length > 0) return;
        cur = p;
        continue;
      case "ExportDefaultDeclaration":
        seeds.push({ passed: { name: "default", path: pre } });
        return;
      default:
        // Read, passed somewhere unknown, or anything else: no call the walk can see.
        out.maybe = true;
        return;
    }
  }
}

/** `const { start } = holder`: the binding that takes the member the function sits in. */
function destructured(idx: FileIndex, pattern: BabelNode, pre: readonly string[], out: Follow, seeds: Seed[]): void {
  for (const prop of (pattern as unknown as { properties: BabelNode[] }).properties) {
    if (prop.type !== "ObjectProperty") {
      out.maybe = true;
      continue;
    }
    const key = keyName(prop.key as BabelNode, prop.computed);
    if (key === null) out.maybe = true;
    if (key !== pre[0]) continue;
    let v = prop.value as BabelNode;
    if (v.type === "AssignmentPattern") v = v.left as BabelNode;
    if (v.type === "Identifier") bindTo(idx, v.name, v, pre.slice(1), out, seeds);
    else out.maybe = true;
  }
}
