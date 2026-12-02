// Stage 7: resolve expressions to values.
//
// Contract:
// - Literals; constants in the same file and in imported files, following up to 3 import hops
//   (then { kind: "unknown", reason: "depth-limit" }); object spreads (last write wins, unknown
//   spreads go to `opaque`); ternary and logical operators as "one-of"; process.env.X and
//   import.meta.env.X as "env"; functions as "function"; known calls as "call"; anything else as
//   "unknown" with its text and location.
// - Imported files are loaded through the SourceLoader, so they are read even when the prefilter
//   dropped them. Never evaluates code.
// - resolveImportPath is also used by reachability (group e).
//
// Choices where the specification is silent:
// - A template literal without expressions is a "literal" (its value is a known string).
// - A literal test of `?:`, or a literal left operand of `||` `&&` `??`, is folded (only the branch
//   that runs is kept); anything else gives "one-of".
// - `let`/`var` names assigned again anywhere in the file give "unknown"; objects whose members are
//   assigned anywhere in the file get an `opaque` entry. No certainty is claimed from a value that
//   code may change later.
// - A missing property of a fully known object is "undefined"; of an object with opaque parts it is
//   "unknown".
// - Object.freeze(x) is x. A call is a "call" only when its callee resolves to an import or a
//   global; a call to a local function is "unknown".
// - A call of a `const` arrow or function expression, or of a function
//   declaration never assigned again, whose body is one expression or one `return <expr>` (not async,
//   not a generator) gives the value of that expression, read in the function's own file with its
//   parameters unknown. An imported function (relative, alias or workspace package) costs one import
//   hop; recursion stops at the active set. When the whole result is unknown or an environment value,
//   the call keeps its earlier reading (a call's result never gives a value name).
// - Imported values (not only callees) follow tsconfig/jsconfig aliases and workspace packages.
// - What a call of a function gives once awaited (`const x = await load()`, `load().then((x) => ...)`)
//   is, as a callee, what that function returns: a name, a member chain, `await import("pkg")` or
//   `import("pkg")` with members read off the awaited module, every return giving the same callee
//   (async or not; the function found as for call results). So a module a helper loads lazily
//   (`async function load() { const m = await import("pkg"); return m.default }`) is read where the
//   helper's result is used. A returned value that is `P.then((m) => v)` gives what the callback
//   returns, awaited, and a name declared without a value or assigned again (a module variable that
//   keeps the promise: `loading ??= import("pkg").then((m) => m.default)`) gives what every write
//   gives, awaited; same file only.
// - A spread of alternatives that are all arrays (`...(c ? [x()] : [])`) is one "one-of" element; the
//   calls in each alternative carry the test as a condition, shown and never evaluated.
// - A spread of alternatives that are objects or nothing (`...(c ? { a } : { b })`, `...(c && { a })`)
//   in an object stays in `opaque` as a "one-of", with the keys written after it removed from its
//   alternatives; readPath reads each alternative over what held before it (spreadAlternatives).

import type { Node as BabelNode } from "@babel/types";
import type {
  CalleeRef,
  ConditionFact,
  NodeRef,
  PossibleKey,
  RelPath,
  ResolvedProperty,
  ResolvedValue,
  ResolveOptions,
  Resolver,
  SourceLoader,
  SourceLocation,
  TargetFs,
  ValueOrigin,
} from "../types.ts";
import { envObject, envRead, isFunctionNode, keyName, locOf, staticString, textOf, unwrap, walk } from "../facts/ast.ts";
import { buildFileIndex, type Binding, type FileIndex } from "./scope.ts";
import { enclosingConditions } from "../facts/conditions.ts";

/** Import hops followed before depth-limit (constants of imported files, 3 levels). */
export const MAX_IMPORT_HOPS = 3;
/** Nested resolutions (references, members, spreads) before depth-limit; guards pathological code. */
const MAX_DEPTH = 64;

const EXTENSIONS = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts", ".vue", ".svelte", ".astro"];
const JS_TO_TS: Record<string, string[]> = { ".js": [".ts", ".tsx"], ".jsx": [".tsx"], ".mjs": [".mts"], ".cjs": [".cts"] };

/**
 * Resolves a relative import ("./consts", "../lib/sentry") from `fromFile` to a target file
 * (extensions .ts .tsx .js .jsx .mjs .cjs .mts .cts .vue .svelte .astro, then index files).
 * Package imports and anything outside the target return null.
 */
export function resolveImportPath(fs: TargetFs, fromFile: RelPath, source: string): RelPath | null {
  if (!source.startsWith("./") && !source.startsWith("../") && source !== "." && source !== "..") return null;
  const clean = source.split(/[?#]/)[0] ?? source;
  const dir = fromFile.includes("/") ? fromFile.slice(0, fromFile.lastIndexOf("/")) : "";
  const parts = dir === "" ? [] : dir.split("/");
  for (const seg of clean.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      if (parts.length === 0) return null;
      parts.pop();
    } else parts.push(seg);
  }
  const base = parts.join("/");
  const candidates: string[] = [];
  const last = parts[parts.length - 1] ?? "";
  const dot = last.lastIndexOf(".");
  if (base !== "" && dot > 0) {
    candidates.push(base);
    const ext = last.slice(dot);
    for (const alt of JS_TO_TS[ext] ?? []) candidates.push(base.slice(0, base.length - ext.length) + alt);
  }
  if (base !== "") for (const ext of EXTENSIONS) candidates.push(base + ext);
  for (const ext of EXTENSIONS) candidates.push(base === "" ? `index${ext}` : `${base}/index${ext}`);
  for (const c of candidates) if (fs.exists(c)) return c;
  return null;
}

interface Ctx {
  via: readonly SourceLocation[];
  hops: number;
  depth: number;
  active: ReadonlySet<BabelNode>;
  /**
   * Fold only what nothing may change (ResolveOptions.strict): a variable whose value may be an object or an array
   * is read only when its file shows every use of it (FileIndex.escapes).
   */
  strict?: true;
}

const ROOT_CTX: Ctx = { via: [], hops: 0, depth: 0, active: new Set() };

/** Whether a resolved value may be (or hold) an object or an array: anything but literals, `undefined` and env reads. */
function mayHoldObject(v: ResolvedValue): boolean {
  if (v.kind === "literal" || v.kind === "undefined" || v.kind === "env") return false;
  if (v.kind === "one-of") return v.options.some(mayHoldObject);
  return true;
}
const GLOBAL_OBJECTS: ReadonlySet<string> = new Set(["window", "globalThis", "self"]);

type UnknownReason = Extract<ResolvedValue, { kind: "unknown" }>["reason"];
type OneOf = Extract<ResolvedValue, { kind: "one-of" }>;

/** Every alternative is an array (alternatives of alternatives too): a spread of it is a list. */
function arrayAlternatives(v: OneOf): boolean {
  return v.options.length > 0 && v.options.every((o) => o.kind === "array" || (o.kind === "one-of" && arrayAlternatives(o)));
}

/** A value whose spread adds nothing (`...undefined`, `...null`, `...false`). */
function spreadsNothing(v: ResolvedValue): boolean {
  return v.kind === "undefined" || (v.kind === "literal" && (v.value === null || typeof v.value === "boolean"));
}

/**
 * The alternatives a spread in an object may add (as for arrays): `...(c ? { a } : { b })`, `...(c && { a
 * })`, alternatives of
 * alternatives too, each an object or nothing (null: nothing added). Null when the spread is not such
 * a choice (an unknown, a call, `a || b`): then it may set anything, as before.
 */
export function spreadAlternatives(v: ResolvedValue): (ResolvedValue | null)[] | null {
  if (v.kind !== "one-of") return null;
  const fits = (o: ResolvedValue): boolean => o.kind === "object" || spreadsNothing(o) || spreadAlternatives(o) !== null;
  if (v.operator === "?:") return v.options.every(fits) ? v.options.map((o) => (spreadsNothing(o) ? null : o)) : null;
  if (v.operator === "&&") {
    // The left operand is spread only when it is falsy, and a falsy value adds nothing.
    const right = v.options[1];
    return v.options.length === 2 && right !== undefined && fits(right) ? [null, spreadsNothing(right) ? null : right] : null;
  }
  return null;
}

/**
 * A conditional spread in an object with the keys written after it removed from its alternatives
 * (they are overwritten whichever alternative is spread).
 */
function withoutKeys(v: ResolvedValue, keys: ReadonlySet<string>): ResolvedValue {
  if (v.kind === "one-of") return { ...v, options: v.options.map((o) => withoutKeys(o, keys)) };
  if (v.kind === "object") {
    // The keys written after the spread win over everything in it, its unknown entries included.
    const blocking = v.opaque.some((o) => spreadAlternatives(o) === null);
    const overrides = blocking ? [...new Set([...(v.overrides ?? []), ...keys])].sort() : undefined;
    return {
      ...v,
      properties: v.properties.filter((p) => !keys.has(p.key)),
      opaque: v.opaque.map((o) => (spreadAlternatives(o) === null ? o : withoutKeys(o, keys))),
      ...(overrides !== undefined && overrides.length > 0 ? { overrides } : {}),
    };
  }
  return v;
}

/** The calls of a list (elements, alternatives) with `c` put first in their conditions; arguments untouched. */
function underCondition(v: ResolvedValue, c: ConditionFact): ResolvedValue {
  switch (v.kind) {
    case "call":
      return { ...v, conditions: [c, ...(v.conditions ?? [])] };
    case "array":
      return { ...v, elements: v.elements.map((e) => underCondition(e, c)) };
    case "one-of":
      return { ...v, options: v.options.map((o) => underCondition(o, c)) };
    default:
      return v;
  }
}

/**
 * A spread of alternatives of arrays, kept as one "one-of" element. A ternary's first alternative
 * is taken when the test holds, the second when it does not; the right operand of `&&` when the
 * left holds, of `||` when it does not, of `??` when it is null or undefined.
 */
function conditionalSpread(v: OneOf): ResolvedValue {
  const at = v.origin.at;
  const cond = (kind: ConditionFact["kind"]): ConditionFact => ({ kind, text: v.testText, location: at });
  const kinds: (ConditionFact["kind"] | null)[] =
    v.operator === "?:" ? ["ternary", "else"] : v.operator === "&&" ? [null, "logical-and"] : v.operator === "||" ? [null, "else"] : [null, "nullish"];
  return {
    ...v,
    options: v.options.map((o, i) => {
      const kind = kinds[i] ?? null;
      return kind === null ? o : underCondition(o, cond(kind));
    }),
  };
}

type FunctionNode = BabelNode & { params: BabelNode[]; body: BabelNode; async?: boolean; generator?: boolean };

/** The one expression a function gives back: an expression body, or a body of exactly `return <expr>`. */
function returnedExpression(fn: FunctionNode): BabelNode | null {
  if (fn.async === true || fn.generator === true) return null;
  const body = fn.body;
  if (body.type !== "BlockStatement") return body;
  if (body.body.length !== 1) return null;
  const only = body.body[0] as BabelNode;
  return only.type === "ReturnStatement" && only.argument ? (only.argument as BabelNode) : null;
}

/** The resolver, with the internals the init finder uses. */
/** File indexes depend on the file's facts only, so every resolver of a run shares them (the per-file reading too). */
const INDEXES = new WeakMap<object, FileIndex>();

/**
 * Resolves a bare specifier to a file of the target when it is not a package from the registry: a
 * tsconfig/jsconfig path alias (`@/lib/obs`) or a workspace package (`@acme/obs`). A named
 * import through such a module that re-exports the SDK is followed.
 */
export type LocalModuleResolver = (fromFile: RelPath, source: string) => RelPath | null;

export interface ResolverOptions {
  /** Only for the cross-file reading; the per-file reading (the floor) follows no import. */
  localModule?: LocalModuleResolver;
  /** A constant a vendor package exports (KbVendor.packageConstants), or undefined. */
  packageConstant?: (source: string, exportName: string, member: string) => string | number | boolean | undefined;
  /**
   * The global a function's first parameter stands for when the function is handed to a vendor's
   * queued command (KbCommand.callbackGlobal: `LOQ.push(['ready', LO => ...])`), or null. `callee` is
   * the call's callee as resolved, `args` its written arguments, `fn` the function.
   */
  callbackGlobal?: (callee: CalleeRef | null, args: readonly unknown[], fn: object) => string | null;
  /**
   * The instance a function written in an init's config is called with (InitShapeMatch
   * `instanceCallbacks`: PostHog's `loaded: (ph) => ...` gets the instance as parameter 0), or null:
   * `callee` is the init call's callee as resolved, `argIndex` the argument that holds the config,
   * `property` the function's property path in it, `paramIndex` the parameter's index.
   */
  initCallbackInstance?: (callee: CalleeRef, argIndex: number, property: readonly string[], paramIndex: number, file: RelPath) => CalleeRef | null;
}

/** Assignments whose value, once they have run, is what their left side holds (a receiver read through them). */
const ASSIGNED_RECEIVER: ReadonlySet<string> = new Set(["=", "||=", "??="]);

/** The values an expression may evaluate to, by its arms (`?:`, `||`, `??`, the right of `&&`, assignments). */
function valueArms(raw: BabelNode): BabelNode[] {
  const n = unwrap(raw);
  if (n.type === "ConditionalExpression") return [...valueArms(n.consequent as BabelNode), ...valueArms(n.alternate as BabelNode)];
  if (n.type === "LogicalExpression") return n.operator === "&&" ? valueArms(n.right as BabelNode) : [...valueArms(n.left as BabelNode), ...valueArms(n.right as BabelNode)];
  if (n.type === "AssignmentExpression") {
    if (n.operator === "=") return valueArms(n.right as BabelNode);
    if (n.operator === "??=" || n.operator === "||=") return [...valueArms(n.left as BabelNode), ...valueArms(n.right as BabelNode)];
    return [n];
  }
  if (n.type === "SequenceExpression") {
    const last = n.expressions[n.expressions.length - 1];
    return last === undefined ? [n] : valueArms(last as BabelNode);
  }
  return [n];
}

/** `undefined`, `null`, `void x`, `false`: a value no method is called on. */
function isNullish(n: BabelNode): boolean {
  return (n.type === "Identifier" && n.name === "undefined") || n.type === "NullLiteral" || (n.type === "UnaryExpression" && n.operator === "void") || (n.type === "BooleanLiteral" && !n.value);
}

/** `{}` or `[]` (through type assertions and parentheses). */
function isEmptyLiteral(raw: BabelNode): boolean {
  const n = unwrap(raw);
  return (n.type === "ObjectExpression" && n.properties.length === 0) || (n.type === "ArrayExpression" && n.elements.length === 0);
}

/** A name, a member chain without calls, or a `new` of one: what a receiver may be read from. */
/** `import("pkg")` of a static string: the source, else null. */
function importedSource(n: BabelNode): string | null {
  if (n.type === "ImportExpression") return staticString(n.source as BabelNode);
  if (n.type === "CallExpression" && (n.callee as BabelNode).type === "Import" && n.arguments[0] !== undefined) return staticString(n.arguments[0] as BabelNode);
  return null;
}

function receiverShape(raw: BabelNode): boolean {
  let n = unwrap(raw);
  if (n.type === "NewExpression") n = unwrap(n.callee as BabelNode);
  while (n.type === "MemberExpression" || n.type === "OptionalMemberExpression") n = unwrap(n.object as BabelNode);
  return n.type === "Identifier";
}

/** The names a destructuring pattern binds or assigns. */
function patternNames(p: BabelNode): string[] {
  const n = unwrap(p);
  if (n.type === "Identifier") return [n.name];
  if (n.type === "ObjectPattern") return n.properties.flatMap((x) => patternNames((x.type === "RestElement" ? x.argument : x.value) as BabelNode));
  if (n.type === "ArrayPattern") return n.elements.flatMap((x) => (x === null ? [] : patternNames(x as BabelNode)));
  if (n.type === "AssignmentPattern") return patternNames(n.left as BabelNode);
  if (n.type === "RestElement") return patternNames(n.argument as BabelNode);
  return [];
}

/** The one callee of a list (null when empty or when two differ). */
function oneRef(refs: readonly CalleeRef[] | null): CalleeRef | null {
  const first = refs?.[0];
  if (refs === null || first === undefined) return null;
  const same = (a: CalleeRef) => a.module === first.module && a.path.length === first.path.length && a.path.every((x, i) => x === first.path[i]);
  return refs.every(same) ? first : null;
}

export class StaticResolver implements Resolver {
  readonly fs: TargetFs;
  readonly loader: SourceLoader;
  private readonly indexes = INDEXES;
  private readonly localModule: LocalModuleResolver | null;
  private readonly options: ResolverOptions;

  constructor(fs: TargetFs, loader: SourceLoader, options: ResolverOptions = {}) {
    this.fs = fs;
    this.loader = loader;
    this.localModule = options.localModule ?? null;
    this.options = options;
  }

  /** The project file an import source names (a relative path, a path alias, a workspace package), or null. */
  projectModule(file: RelPath, source: string): RelPath | null {
    return this.importTarget(file, source);
  }

  /** A relative import, or a bare one that names a local module (alias, workspace package). */
  private importTarget(file: RelPath, source: string): RelPath | null {
    if (source.startsWith(".")) return resolveImportPath(this.fs, file, source);
    return this.localModule?.(file, source) ?? null;
  }

  index(file: RelPath): FileIndex | null {
    const facts = this.loader.facts(file);
    if (facts === null) return null;
    let idx = this.indexes.get(facts);
    if (!idx) {
      idx = buildFileIndex(facts);
      this.indexes.set(facts, idx);
    }
    return idx;
  }

  resolve(ref: NodeRef, options?: ResolveOptions): ResolvedValue {
    return this.value(ref.file, ref.node, options?.strict === true ? { ...ROOT_CTX, strict: true } : ROOT_CTX);
  }

  resolveCallee(ref: NodeRef): CalleeRef | null {
    return this.callee(ref.file, ref.node, ROOT_CTX);
  }

  /** The binding of an identifier (or JSX identifier) node, or null when unbound or unknown. */
  bindingOf(file: RelPath, node: BabelNode): Binding | null {
    const idx = this.index(file);
    if (!idx) return null;
    const name = node.type === "Identifier" || node.type === "JSXIdentifier" ? node.name : null;
    return name === null ? null : idx.lookup(name, node);
  }

  // ------------------------------------------------------------------------------------------
  // Values

  private origin(file: RelPath, node: BabelNode, ctx: Ctx): ValueOrigin {
    return { at: locOf(file, node), via: ctx.via };
  }

  private text(file: RelPath, node: BabelNode): string {
    return textOf(this.index(file)?.astOf(node) ?? null, node);
  }

  private unknown(file: RelPath, node: BabelNode, ctx: Ctx, reason: UnknownReason, text?: string): ResolvedValue {
    return { kind: "unknown", reason, text: text ?? this.text(file, node), origin: this.origin(file, node, ctx) };
  }

  private enter(node: BabelNode, ctx: Ctx): Ctx | null {
    if (ctx.depth >= MAX_DEPTH || ctx.active.has(node)) return null;
    const active = new Set(ctx.active);
    active.add(node);
    return { ...ctx, depth: ctx.depth + 1, active };
  }

  value(file: RelPath, raw: BabelNode, outer: Ctx): ResolvedValue {
    const node = unwrap(raw);
    const ctx = this.enter(node, outer);
    if (ctx === null) return this.unknown(file, node, outer, "depth-limit");
    const origin = this.origin(file, node, outer);
    switch (node.type) {
      case "StringLiteral":
      case "NumericLiteral":
      case "BooleanLiteral":
        return { kind: "literal", value: node.value, origin };
      case "NullLiteral":
        return { kind: "literal", value: null, origin };
      case "RegExpLiteral":
        return { kind: "regex", pattern: node.pattern, flags: node.flags, origin };
      case "TemplateLiteral": {
        if (node.expressions.length === 0) return { kind: "literal", value: node.quasis[0]?.value.cooked ?? "", origin };
        return {
          kind: "template",
          quasis: node.quasis.map((q) => q.value.cooked ?? q.value.raw),
          expressions: node.expressions.map((e) => this.value(file, e as BabelNode, ctx)),
          origin,
        };
      }
      case "Identifier":
        return this.identifier(file, node, outer, ctx);
      case "UnaryExpression": {
        if (node.operator === "void") return { kind: "undefined", origin };
        if (node.operator === "-" || node.operator === "+" || node.operator === "!") {
          const arg = this.value(file, node.argument as BabelNode, ctx);
          if (arg.kind === "literal" || arg.kind === "undefined") {
            const v = arg.kind === "literal" ? arg.value : undefined;
            if (node.operator === "!") return { kind: "literal", value: !v, origin };
            if (typeof v === "number") return { kind: "literal", value: node.operator === "-" ? -v : v, origin };
          }
        }
        return this.unknown(file, node, outer, "expression");
      }
      case "ObjectExpression":
        return this.object(file, node, outer, ctx);
      case "ArrayExpression": {
        const elements: ResolvedValue[] = [];
        for (const el of node.elements) {
          if (el === null) elements.push({ kind: "undefined", origin });
          else if (el.type === "SpreadElement") {
            const v = this.value(file, el.argument as BabelNode, ctx);
            if (v.kind === "array") elements.push(...v.elements);
            else if (v.kind === "one-of" && arrayAlternatives(v)) elements.push(conditionalSpread(v));
            // A call's result spread in (`[...getWebInstrumentations({ ... })]`): the call is kept as
            // an element, so a list read for the integrations it holds sees it, and what it returns
            // stays an unknown element beside it.
            else if (v.kind === "call") elements.push(v, this.unknown(file, el, ctx, "expression"));
            else elements.push(this.unknown(file, el, ctx, "expression"));
          } else elements.push(this.value(file, el as BabelNode, ctx));
        }
        return { kind: "array", elements, origin };
      }
      case "ConditionalExpression": {
        const test = this.value(file, node.test as BabelNode, ctx);
        if (test.kind === "literal" || test.kind === "undefined") {
          const truthy = test.kind === "literal" && Boolean(test.value);
          return this.value(file, (truthy ? node.consequent : node.alternate) as BabelNode, ctx);
        }
        return {
          kind: "one-of",
          operator: "?:",
          options: [this.value(file, node.consequent as BabelNode, ctx), this.value(file, node.alternate as BabelNode, ctx)],
          testText: this.text(file, node.test as BabelNode),
          origin,
        };
      }
      case "LogicalExpression": {
        const left = this.value(file, node.left as BabelNode, ctx);
        if (left.kind === "literal" || left.kind === "undefined") {
          const v = left.kind === "literal" ? left.value : undefined;
          const takeLeft = node.operator === "||" ? Boolean(v) : node.operator === "&&" ? !v : v !== null && v !== undefined;
          return takeLeft ? left : this.value(file, node.right as BabelNode, ctx);
        }
        return {
          kind: "one-of",
          operator: node.operator,
          options: [left, this.value(file, node.right as BabelNode, ctx)],
          testText: this.text(file, node.left as BabelNode),
          origin,
        };
      }
      case "MemberExpression":
      case "OptionalMemberExpression":
        return this.member(file, node, outer, ctx);
      case "CallExpression":
      case "OptionalCallExpression":
      case "NewExpression": {
        const c = unwrap(node.callee as BabelNode);
        const first = node.arguments[0];
        if (
          node.type === "CallExpression" &&
          c.type === "MemberExpression" &&
          c.object.type === "Identifier" &&
          c.object.name === "Object" &&
          keyName(c.property as BabelNode, c.computed) === "freeze" &&
          node.arguments.length === 1 &&
          first !== undefined &&
          first.type !== "SpreadElement" &&
          first.type !== "ArgumentPlaceholder"
        ) {
          return this.value(file, first as BabelNode, ctx);
        }
        if (node.type !== "NewExpression") {
          const result = this.callResult(file, node, outer, ctx);
          if (result !== null) return result;
        }
        const callee = this.callee(file, node, ctx);
        if (callee === null) return this.unknown(file, node, outer, "expression");
        const args = node.arguments.map((a) =>
          a.type === "SpreadElement" || a.type === "ArgumentPlaceholder" ? this.unknown(file, a as BabelNode, ctx, "expression") : this.value(file, a as BabelNode, ctx),
        );
        return { kind: "call", callee, isNew: node.type === "NewExpression", args, origin };
      }
      case "FunctionExpression":
      case "ArrowFunctionExpression":
      case "FunctionDeclaration":
      case "ObjectMethod":
      case "ClassMethod":
        return { kind: "function", origin };
      case "SequenceExpression": {
        const last = node.expressions[node.expressions.length - 1];
        return last ? this.value(file, last as BabelNode, ctx) : this.unknown(file, node, outer, "expression");
      }
      default:
        return this.unknown(file, node, outer, "expression");
    }
  }

  private object(file: RelPath, node: Extract<BabelNode, { type: "ObjectExpression" }>, outer: Ctx, ctx: Ctx): ResolvedValue {
    const props = new Map<string, ResolvedProperty>();
    const opaque: ResolvedValue[] = [];
    const possible: PossibleKey[] = [];
    // Keys written after each spread: a conditional spread's alternatives lose them (last write wins).
    const writtenAfter = new Map<ResolvedValue, Set<string>>();
    // Keys written after every entry that may set any key (an unknown spread, a computed key): those
    // entries cannot change them (last write wins). `blocked`: such an entry was seen.
    let fixed = new Set<string>();
    let blocked = false;
    const set = (p: ResolvedProperty): void => {
      props.delete(p.key);
      props.set(p.key, p);
      for (const keys of writtenAfter.values()) keys.add(p.key);
    };
    for (const p of node.properties) {
      if (p.type === "SpreadElement") {
        const v = this.value(file, p.argument as BabelNode, ctx);
        if (v.kind === "object") {
          for (const q of v.properties) set(q);
          // The spread object's own unknown entries may change what it holds, except its fixed keys,
          // and anything written before it here.
          if (v.opaque.some((o) => spreadAlternatives(o) === null)) {
            fixed = new Set(v.overrides ?? []);
            blocked = true;
          } else for (const q of v.properties) fixed.add(q.key);
          opaque.push(...v.opaque);
          possible.push(...(v.possibleKeys ?? []));
        } else if (v.kind !== "undefined" && !(v.kind === "literal" && v.value === null)) {
          opaque.push(v);
          if (spreadAlternatives(v) !== null) writtenAfter.set(v, new Set());
          else {
            fixed = new Set();
            blocked = true;
          }
        }
        continue;
      }
      let k = keyName(p.key as BabelNode, p.computed);
      if (k === null && p.computed) {
        const kv = this.value(file, p.key as BabelNode, ctx);
        if (kv.kind === "literal" && kv.value !== null) k = String(kv.value);
      }
      if (k === null) {
        opaque.push(this.unknown(file, p.key as BabelNode, ctx, "expression"));
        fixed = new Set();
        blocked = true;
        continue;
      }
      fixed.add(k);
      const keyAt = locOf(file, p.key as BabelNode);
      if (p.type === "ObjectMethod") set({ key: k, value: { kind: "function", origin: this.origin(file, p, ctx) }, keyAt });
      else set({ key: k, value: this.value(file, p.value as BabelNode, ctx), keyAt });
    }
    const kept = opaque.map((o) => {
      const keys = writtenAfter.get(o);
      return keys === undefined || keys.size === 0 ? o : withoutKeys(o, keys);
    });
    const overrides = blocked ? [...props.keys()].filter((key) => fixed.has(key)) : [];
    return {
      kind: "object",
      properties: [...props.values()],
      opaque: kept,
      ...(overrides.length > 0 ? { overrides } : {}),
      origin: this.origin(file, node, outer),
      ...(possible.length > 0 ? { possibleKeys: possible } : {}),
    };
  }

  /** A declared value that a later write may replace: the declared value or the unknown change. */
  private replaceable(declared: ResolvedValue, text: string, changed: ResolvedValue): ResolvedValue {
    return { kind: "one-of", operator: "||", options: [declared, changed], testText: text, origin: declared.origin };
  }

  /** Property `key` of a resolved value (objects, arrays, one-of), or null when it cannot be read. */
  private property(v: ResolvedValue, key: string | number, at: ValueOrigin): ResolvedValue | null {
    if (v.kind === "object") {
      const p = v.properties.find((q) => q.key === String(key));
      if (p) return p.value;
      return v.opaque.length === 0 ? { kind: "undefined", origin: at } : null;
    }
    if (v.kind === "array") {
      if (typeof key === "number" || /^\d+$/.test(key)) return v.elements[Number(key)] ?? { kind: "undefined", origin: at };
      return null;
    }
    if (v.kind === "one-of") {
      const options: ResolvedValue[] = [];
      for (const o of v.options) {
        const p = this.property(o, key, at);
        if (p === null) return null;
        options.push(p);
      }
      return { ...v, options, origin: at };
    }
    return null;
  }

  private member(file: RelPath, node: Extract<BabelNode, { type: "MemberExpression" | "OptionalMemberExpression" }>, outer: Ctx, ctx: Ctx): ResolvedValue {
    const env = envRead(node);
    if (env) return { kind: "env", name: env.name, source: env.source, origin: this.origin(file, node, outer) };
    let key: string | null = keyName(node.property as BabelNode, node.computed);
    if (key === null && node.computed) {
      const kv = this.value(file, node.property as BabelNode, ctx);
      if (kv.kind === "literal" && kv.value !== null) key = String(kv.value);
    }
    if (key === null) return this.unknown(file, node, outer, "expression");
    const obj = unwrap(node.object as BabelNode);
    if (obj.type === "Identifier") {
      const b = this.index(file)?.lookup(obj.name, obj) ?? null;
      // A namespace import of a local module: read the export.
      if (b && b.kind === "import" && b.imported === "*") {
        const target = this.importTarget(file, b.source);
        if (target === null) return this.unknown(file, node, outer, "unresolved-import");
        if (ctx.hops >= MAX_IMPORT_HOPS) return this.unknown(file, node, outer, "depth-limit");
        return this.exportValue(target, key, { ...ctx, hops: ctx.hops + 1, via: [...ctx.via, locOf(file, node)] }, file, node, outer);
      }
      // A named constant of a vendor package (`ImagePrivacyLevel.MASK_NONE`), from the knowledge base.
      if (b && b.kind === "import" && b.imported !== "*" && !b.source.startsWith(".") && !b.source.startsWith("/")) {
        const c = this.options.packageConstant?.(b.source, b.imported, key);
        if (c !== undefined) return { kind: "literal", value: c, origin: this.origin(file, node, outer) };
      }
      // An alias of the environment: const env = process.env; env.X.
      if (b && b.kind === "var" && b.init && b.steps.length === 0 && envObject(b.init)) {
        return { kind: "env", name: key, source: envObject(b.init) as "process.env" | "import.meta.env", origin: this.origin(file, node, outer) };
      }
    }
    const base = this.value(file, obj, ctx);
    return this.property(base, key, this.origin(file, node, outer)) ?? this.armsMember(file, obj, key, node, outer, ctx) ?? this.unknown(file, node, outer, "expression");
  }

  /**
   * A member read on an expression with arms (`(window.x || {}).email`, `(a ?? {}).k`, `(t ? a : b).k`,
   * `(a && b).k`), read as it is when that expression is bound to a name first (`var m = window.x ||
   * {}; m.email`): the member of each arm. An arm that holds the key gives its value; an arm whose value
   * the scan cannot read gives the member written on that arm (`window.x.email`), so its name is read
   * as the named form's is. A literal test or left operand folds as value() folds it; the left of `&&`
   * gives undefined (its member when it is falsy). Null for any other object, so the whole member stays
   * one unknown as before.
   */
  private armsMember(file: RelPath, obj: BabelNode, key: string, node: BabelNode, outer: Ctx, ctx: Ctx): ResolvedValue | null {
    if (obj.type !== "LogicalExpression" && obj.type !== "ConditionalExpression") return null;
    const origin = this.origin(file, node, outer);
    const arm = (raw: BabelNode): ResolvedValue => {
      const a = unwrap(raw);
      const nested = this.armsMember(file, a, key, node, outer, ctx);
      if (nested !== null) return nested;
      return this.property(this.value(file, a, ctx), key, origin) ?? this.unknown(file, node, outer, "expression", `${this.text(file, a)}${/^[A-Za-z_$][\w$]*$/.test(key) ? `.${key}` : `[${JSON.stringify(key)}]`}`);
    };
    if (obj.type === "ConditionalExpression") {
      const test = this.value(file, obj.test as BabelNode, ctx);
      if (test.kind === "literal" || test.kind === "undefined") return arm((test.kind === "literal" && Boolean(test.value) ? obj.consequent : obj.alternate) as BabelNode);
      return { kind: "one-of", operator: "?:", options: [arm(obj.consequent as BabelNode), arm(obj.alternate as BabelNode)], testText: this.text(file, obj.test as BabelNode), origin };
    }
    const left = this.value(file, obj.left as BabelNode, ctx);
    if (left.kind === "literal" || left.kind === "undefined") {
      const v = left.kind === "literal" ? left.value : undefined;
      const takeLeft = obj.operator === "||" ? Boolean(v) : obj.operator === "&&" ? !v : v !== null && v !== undefined;
      return takeLeft ? this.property(left, key, origin) : arm(obj.right as BabelNode);
    }
    const first: ResolvedValue = obj.operator === "&&" ? { kind: "undefined", origin } : arm(obj.left as BabelNode);
    return { kind: "one-of", operator: obj.operator, options: [first, arm(obj.right as BabelNode)], testText: this.text(file, obj.left as BabelNode), origin };
  }

  private identifier(file: RelPath, node: Extract<BabelNode, { type: "Identifier" }>, outer: Ctx, ctx: Ctx): ResolvedValue {
    const b = this.index(file)?.lookup(node.name, node) ?? null;
    if (b === null) {
      if (node.name === "undefined") return { kind: "undefined", origin: this.origin(file, node, outer) };
      return this.unknown(file, node, outer, "unresolved-identifier");
    }
    return this.bindingValue(file, b, node, outer, { ...ctx, via: [...ctx.via, locOf(file, node)] });
  }

  private bindingValue(file: RelPath, b: Binding, use: BabelNode, outer: Ctx, next: Ctx): ResolvedValue {
    const idx = this.index(file);
    switch (b.kind) {
      case "var": {
        if (b.declKind !== "const" && idx?.reassigned.has(b.name)) return this.unknown(file, use, outer, "expression");
        const at = locOf(file, b.node);
        // Destructured from the environment: const { X } = process.env.
        const envSource = b.init ? envObject(b.init) : null;
        const firstStep = b.steps[0];
        if (envSource !== null && b.steps.length === 1 && firstStep !== undefined && "key" in firstStep) {
          const env: ResolvedValue = { kind: "env", name: firstStep.key, source: envSource, origin: { at, via: next.via } };
          if (!b.defaultValue) return env;
          return { kind: "one-of", operator: "??", options: [env, this.value(file, b.defaultValue, next)], testText: `${envSource}.${firstStep.key}`, origin: { at, via: next.via } };
        }
        let v: ResolvedValue = b.init ? this.value(file, b.init, next) : { kind: "undefined", origin: { at, via: next.via } };
        for (const step of b.steps) {
          const p = this.property(v, "key" in step ? step.key : step.index, { at, via: next.via });
          if (p === null) return this.unknown(file, use, outer, "expression");
          v = p;
        }
        if (v.kind === "undefined" && b.defaultValue) v = this.value(file, b.defaultValue, next);
        if (v.kind === "object" && idx?.mutated.has(b.name)) {
          const changed: ResolvedValue = { kind: "unknown", reason: "expression", text: `${b.name} is changed after it is declared`, origin: { at, via: next.via } };
          const possible = b.steps.length === 0 ? this.possibleKeys(file, b, use) : [];
          const merged = [...(v.possibleKeys ?? []).filter((p) => !possible.some((q) => q.key === p.key)), ...possible];
          // A declared property that a later write may replace is no fixed value: it is the declared
          // value or another one (never folded as fixed, so never an "SDK appears off" reason).
          const whole = idx.wholeMutated.has(b.name);
          const writes = idx.memberWrites.get(b.name) ?? [];
          const written = new Set(writes.map((w) => w.key));
          const properties = b.steps.length > 0 ? v.properties : v.properties.map((p) => (whole || written.has(p.key) ? { ...p, value: this.replaceable(p.value, `${b.name}.${p.key}`, changed) } : p));
          // U2-MUTATION reads named keys one by one: when every change writes a named key that is
          // declared (its value is now replaceable) or one the readers see as possibly added
          // (possibleKeys), the other keys keep their values. Otherwise (a whole change: Object.assign,
          // a computed key, a nested member, an update; or a key added where the use cannot see it) the
          // change may set any key after the declaration: no key is fixed any more.
          const named = b.steps.length === 0 && !whole && writes.every((w) => v.kind === "object" && (v.properties.some((p) => p.key === w.key) || possible.some((q) => q.key === w.key)));
          if (named) v = { ...v, properties, ...(merged.length > 0 ? { possibleKeys: merged } : {}) };
          else {
            const { overrides: _fixed, ...rest } = v;
            v = { ...rest, properties, opaque: [...v.opaque, changed], ...(merged.length > 0 ? { possibleKeys: merged } : {}) };
          }
        }
        // An element written, updated or deleted anywhere in the file: no element keeps its declared value.
        if (v.kind === "array" && idx?.mutated.has(b.name)) return this.unknown(file, use, outer, "expression");
        // Strict: a value that may be an object or an array, used where the file does not show what happens to it.
        if (next.strict === true && mayHoldObject(v) && idx?.escapes(b) !== false) return this.unknown(file, use, outer, "expression");
        return v;
      }
      case "function":
        return { kind: "function", origin: { at: locOf(file, b.node), via: next.via } };
      case "import": {
        if (b.imported === "*") return this.unknown(file, use, outer, "expression");
        const target = this.importTarget(file, b.source);
        if (target === null) return this.unknown(file, use, outer, "unresolved-import");
        if (next.hops >= MAX_IMPORT_HOPS) return this.unknown(file, use, outer, "depth-limit");
        return this.exportValue(target, b.imported, { ...next, hops: next.hops + 1 }, file, use, outer);
      }
      case "param":
        return this.unknown(file, use, outer, "parameter");
      default:
        return this.unknown(file, use, outer, "expression");
    }
  }

  /**
   * Keys `x.<key> = ...` may add to the object bound to `b`: writes on the same binding, in the same
   * function as `use` and in the same script block, before it; a `delete` before the use cancels the
   * key. Conditions are those around the write that do not also enclose the use.
   */
  private possibleKeys(file: RelPath, b: Extract<Binding, { kind: "var" }>, use: BabelNode): PossibleKey[] {
    const idx = this.index(file);
    const writes = idx?.memberWrites.get(b.name);
    if (idx === null || idx === undefined || writes === undefined || use.start == null) return [];
    const ast = idx.astOf(use);
    if (ast === null) return [];
    const fnOf = (n: BabelNode): BabelNode | null => {
      let p = idx.parentOf(n);
      while (p !== null && !isFunctionNode(p)) p = idx.parentOf(p);
      return p;
    };
    const useFn = fnOf(use);
    const condKey = (c: ConditionFact): string => `${c.kind}\0${c.location.startLine}\0${c.location.startColumn}\0${c.text}`;
    let useConds: Set<string> | null = null;
    const keys = new Map<string, PossibleKey>();
    const ordered = [...writes].sort((x, y) => (x.node.start ?? 0) - (y.node.start ?? 0));
    for (const w of ordered) {
      if (w.node.end == null || w.node.end > use.start || idx.astOf(w.node) !== ast || fnOf(w.node) !== useFn) continue;
      if (idx.lookup(b.name, w.object) !== b) continue;
      if (w.kind === "delete") {
        keys.delete(w.key);
        continue;
      }
      useConds ??= new Set(enclosingConditions(ast, { file, node: use }).map(condKey));
      const seen = useConds;
      const conditions = enclosingConditions(ast, { file, node: w.node }).filter((c) => !seen.has(condKey(c)));
      keys.delete(w.key);
      keys.set(w.key, { key: w.key, keyAt: locOf(file, w.property), conditions });
    }
    return [...keys.values()];
  }

  /** Export `name` of `file`; an unknown result is located at `use` in `fromFile` (the reference). */
  private exportValue(
    file: RelPath,
    name: string,
    ctx: Ctx,
    fromFile: RelPath,
    use: BabelNode,
    useCtx: Ctx,
    seen: ReadonlySet<string> = new Set(),
  ): ResolvedValue {
    const idx = this.index(file);
    const fail = (reason: UnknownReason): ResolvedValue => this.unknown(fromFile, use, useCtx, reason);
    if (idx === null) return fail("unresolved-import");
    const key = `${file}\0${name}`;
    if (seen.has(key)) return fail("depth-limit");
    const seen2 = new Set(seen).add(key);
    const entry = idx.exports.get(name);
    if (entry) {
      if (entry.kind === "expr") return this.value(file, entry.node, ctx);
      if (entry.kind === "local") {
        const b = idx.lookup(entry.localName, entry.ast.program);
        if (b === null) return fail("unresolved-import");
        return this.bindingValue(file, b, entry.node, ctx, ctx);
      }
      if (entry.imported === "*") return fail("unresolved-import");
      const target = this.importTarget(file, entry.source);
      if (target === null) return fail("unresolved-import");
      if (ctx.hops >= MAX_IMPORT_HOPS) return fail("depth-limit");
      return this.exportValue(target, entry.imported, { ...ctx, hops: ctx.hops + 1 }, fromFile, use, useCtx, seen2);
    }
    let limited = false;
    for (const source of idx.starSources) {
      const target = this.importTarget(file, source);
      if (target === null) continue;
      if (ctx.hops >= MAX_IMPORT_HOPS) {
        limited = true;
        continue;
      }
      const v = this.exportValue(target, name, { ...ctx, hops: ctx.hops + 1 }, fromFile, use, useCtx, seen2);
      if (!(v.kind === "unknown" && v.reason === "unresolved-import")) return v;
    }
    const whole = idx.cjsWhole;
    if (whole) {
      const v = this.value(file, whole.node, ctx);
      if (name === "default") return v;
      return this.property(v, name, v.origin) ?? fail("unresolved-import");
    }
    return fail(limited ? "depth-limit" : "unresolved-import");
  }

  // ------------------------------------------------------------------------------------------ Call
  // results

  /**
   * The value a call of a local function gives back (see the header), or null when the callee is
   * not such a function or the whole result is unknown: the caller then reads the call as before.
   */
  private callResult(file: RelPath, node: Extract<BabelNode, { type: "CallExpression" | "OptionalCallExpression" }>, outer: Ctx, ctx: Ctx): ResolvedValue | null {
    const found = this.calledFunction(file, node, ctx);
    if (found === null) return null;
    const expr = returnedExpression(found.fn);
    if (expr === null) return null;
    const inner = this.enter(found.fn, ctx);
    if (inner === null) return this.unknown(file, node, outer, "depth-limit");
    const v = this.value(found.file, expr, { ...inner, hops: found.hops, via: [...ctx.via, locOf(file, node)] });
    if (v.kind === "unknown" || v.kind === "env") return null;
    return v;
  }

  /** The function a binding names (functionOf), with the file it is written in: for a written return type (typedParameterCallee). */
  functionOfBinding(file: RelPath, b: Binding): { file: RelPath; fn: BabelNode } | null {
    const f = this.functionOf(file, b, 0, new Set());
    return f === null ? null : { file: f.file, fn: f.fn as unknown as BabelNode };
  }

  /** The function a binding names: a function declaration never assigned again, a `const` function, or an imported one. */
  private functionOf(file: RelPath, b: Binding, hops: number, seen: ReadonlySet<string>): { file: RelPath; fn: FunctionNode; hops: number } | null {
    const idx = this.index(file);
    if (idx === null) return null;
    if (b.kind === "function") {
      if (idx.reassigned.has(b.name) || (b.node.type !== "FunctionDeclaration" && b.node.type !== "FunctionExpression")) return null;
      return { file, fn: b.node as FunctionNode, hops };
    }
    if (b.kind === "var") {
      if (b.declKind !== "const" || b.init === null || b.steps.length > 0) return null;
      const init = unwrap(b.init);
      if (init.type !== "ArrowFunctionExpression" && init.type !== "FunctionExpression") return null;
      return { file, fn: init as FunctionNode, hops };
    }
    if (b.kind === "import" && b.imported !== "*") {
      const target = this.importTarget(file, b.source);
      if (target === null || hops >= MAX_IMPORT_HOPS) return null;
      return this.exportFunction(target, b.imported, hops + 1, seen);
    }
    return null;
  }

  /** The function export `name` of `file` is, following re-exports (each one an import hop). */
  private exportFunction(file: RelPath, name: string, hops: number, seen: ReadonlySet<string>): { file: RelPath; fn: FunctionNode; hops: number } | null {
    const idx = this.index(file);
    if (idx === null) return null;
    const key = `${file}\0${name}`;
    if (seen.has(key)) return null;
    const seen2 = new Set(seen).add(key);
    const entry = idx.exports.get(name);
    if (entry) {
      if (entry.kind === "local") {
        const b = idx.lookup(entry.localName, entry.ast.program);
        return b === null ? null : this.functionOf(file, b, hops, seen2);
      }
      if (entry.kind === "expr") {
        const n = unwrap(entry.node);
        // `export default () => ...`, `export default function () { ... }` (no name, never assigned).
        if (n.type === "ArrowFunctionExpression" || n.type === "FunctionExpression" || n.type === "FunctionDeclaration") return { file, fn: n as FunctionNode, hops };
        return null;
      }
      if (entry.imported === "*") return null;
      const target = this.importTarget(file, entry.source);
      if (target === null || hops >= MAX_IMPORT_HOPS) return null;
      return this.exportFunction(target, entry.imported, hops + 1, seen2);
    }
    for (const source of idx.starSources) {
      const target = this.importTarget(file, source);
      if (target === null || hops >= MAX_IMPORT_HOPS) continue;
      const r = this.exportFunction(target, name, hops + 1, seen2);
      if (r !== null) return r;
    }
    return null;
  }

  // ------------------------------------------------------------------------------------------
  // Callees

  /**
   * Flattens `a.b().c` to root `a` and path ["b", "c"] (call results are not marked). A receiver that
   * is an assignment to a path (`=`, `||=`, `??=`) is that path, which holds the value once it has run:
   * `(window.q = window.q || []).push(...)` and `(window.q ||= []).push(...)` push on the queue `q`.
   */
  private flatten(raw: BabelNode): { root: BabelNode; path: string[] } | null {
    const path: string[] = [];
    let n = unwrap(raw);
    for (;;) {
      if (n.type === "AssignmentExpression" && path.length > 0 && ASSIGNED_RECEIVER.has(n.operator)) {
        n = unwrap(n.left as BabelNode);
        continue;
      }
      if (n.type === "Identifier" || n.type === "JSXIdentifier") return { root: n, path: path.reverse() };
      if (n.type === "MemberExpression" || n.type === "OptionalMemberExpression") {
        let key = keyName(n.property as BabelNode, n.computed);
        if (key === null && n.computed) key = staticString(n.property as BabelNode);
        if (key === null) return null;
        path.push(key);
        n = unwrap(n.object as BabelNode);
      } else if (n.type === "JSXMemberExpression") {
        path.push(n.property.name);
        n = n.object as BabelNode;
      } else if (n.type === "CallExpression" || n.type === "OptionalCallExpression" || n.type === "NewExpression") {
        n = unwrap(n.callee as BabelNode);
      } else return null;
    }
  }

  callee(file: RelPath, node: BabelNode, ctx: Ctx): CalleeRef | null {
    const n = unwrap(node);
    const target = n.type === "CallExpression" || n.type === "OptionalCallExpression" || n.type === "NewExpression" ? (n.callee as BabelNode) : n;
    if (target.type === "JSXIdentifier" && /^[a-z]/.test(target.name)) return null;
    const flat = this.flatten(target);
    if (flat === null) return null;
    return this.rootRef(file, flat.root, flat.path, ctx);
  }

  private rootRef(file: RelPath, root: BabelNode, path: readonly string[], outer: Ctx): CalleeRef | null {
    const ctx = this.enter(root, outer);
    if (ctx === null) return null;
    const name = root.type === "Identifier" || root.type === "JSXIdentifier" ? root.name : null;
    if (name === null) return null;
    const b = this.index(file)?.lookup(name, root) ?? null;
    if (b === null || b.kind === "ambient") {
      if (GLOBAL_OBJECTS.has(name)) return path.length > 0 ? { module: null, path } : null;
      return { module: null, path: [name, ...path] };
    }
    return this.bindingRef(file, b, path, ctx);
  }

  private bindingRef(file: RelPath, b: Binding, path: readonly string[], ctx: Ctx): CalleeRef | null {
    if (b.kind === "import") {
      const own: CalleeRef = { module: b.source, path: b.imported === "*" ? path : [b.imported, ...path] };
      const target = this.importTarget(file, b.source);
      if (target === null || ctx.hops >= MAX_IMPORT_HOPS) return own;
      const next = { ...ctx, hops: ctx.hops + 1 };
      let followed: CalleeRef | null = null;
      if (b.imported !== "*") followed = this.exportRef(target, b.imported, path, next, new Set());
      else if (path.length > 0) followed = this.exportRef(target, path[0] as string, path.slice(1), next, new Set());
      return followed ?? own;
    }
    if (b.kind === "var") {
      const idx = this.index(file);
      const keys: string[] = [];
      for (const s of b.steps) {
        if (!("key" in s)) return null;
        keys.push(s.key);
      }
      // A name assigned again (a module `let` set lazily), or declared without a value: a holder.
      if (b.init === null || (b.declKind !== "const" && idx?.reassigned.has(b.name))) return keys.length === 0 ? this.holderRef(file, b, path, ctx) : null;
      const init = unwrap(b.init);
      if (init.type === "ObjectExpression" || init.type === "ArrayExpression") return null;
      if (isFunctionNode(init)) {
        // A command stub bound to a name (`const twq = (...args) => { ... queue.push(args) }`): a
        // call of it is a call of the global of that name, as for a declared stub; the site says it
        // is a local stub (isLocalQueueStub), so what it sets up is at most "unresolved".
        if (keys.length === 0 && queueStubBody(init, b.name)) return { module: null, path: [b.name, ...path] };
        return keys.length === 0 ? this.returnsRef(file, init, path, ctx) : null;
      }
      if (init.type === "AssignmentExpression") {
        const global = keys.length === 0 ? this.globalAlias(file, init, b.node) : null;
        return global === null ? null : { module: null, path: [global, ...path] };
      }
      if (init.type === "LogicalExpression" && keys.length === 0) {
        // A snippet's queue or namespace (`var Countly = Countly || {}`, `var q = window.q || []`):
        // the global of that name, or an empty object or array where there is none yet.
        const global = this.globalOrEmpty(file, init, b);
        if (global !== null) return { module: null, path: [global, ...path] };
      }
      if (init.type === "ConditionalExpression" || init.type === "LogicalExpression") return oneRef(this.armRefs(file, init, [...keys, ...path], ctx, null));
      // `const x = await load()`, `const { default: x } = await load()`: what load returns, awaited.
      if (init.type === "AwaitExpression" && init.argument != null) {
        const awaited = unwrap(init.argument as BabelNode);
        if (awaited.type === "CallExpression" || awaited.type === "OptionalCallExpression") return this.awaitedCallRef(file, awaited, [...keys, ...path], ctx);
        return null;
      }
      // A direct call of a name a call's result is bound to (`const answer = track(fn); answer()`)
      // calls that result, never the callee's export again; a member of it (`client.init()`) keeps
      // the path, and `require(...)` gives the module, whose export a direct call calls.
      if (keys.length === 0 && path.length === 0 && (init.type === "CallExpression" || init.type === "OptionalCallExpression") && !isRequireCall(init)) return null;
      const flat = this.flatten(init);
      if (flat === null) return null;
      return this.rootRef(file, flat.root, [...flat.path, ...keys, ...path], ctx);
    }
    if (b.kind === "function") {
      // A command stub: a declared function whose whole body queues its own arguments
      // (`function gtag(){dataLayer.push(arguments);}`, a tag snippet's). The script the snippet loads
      // reads that queue, so a call of the stub is a call of the global of that name.
      const stub = queueStubName(b.node);
      if (stub !== null) return { module: null, path: [stub, ...path] };
      return this.returnsRef(file, b.node, path, ctx);
    }
    if (b.kind === "param") return this.lazyLoadedRef(file, b, path, ctx) ?? this.callbackParamRef(file, b, path, ctx) ?? this.initCallbackParamRef(file, b, path, ctx) ?? this.thenParamRef(file, b, path, ctx);
    return null;
  }

  /**
   * The one callee the non-nullish arms of a value give (receiver fallback T): `c ? new X() :
   * undefined`, `a ?? b`, `x ??= new X()`, each arm a name, a member chain without calls, or a `new`.
   * Null when an arm is anything else (a call's result is not followed: `return Sdk.init(...)` is no
   * receiver); an empty list when every arm is nullish. `self` is a holder whose own name in an arm
   * (`instance ?? new X()`) adds nothing.
   */
  private armRefs(file: RelPath, raw: BabelNode, path: readonly string[], ctx: Ctx, self: Binding | null): CalleeRef[] | null {
    const out: CalleeRef[] = [];
    for (const arm of valueArms(raw)) {
      // An empty object or array is a stand-in where the value is missing (`typeof window !==
      // "undefined" ? window : {}`): a member read off it is undefined, so it gives no callee either.
      if (isNullish(arm) || (path.length > 0 && isEmptyLiteral(arm))) continue;
      if (arm.type === "Identifier" && self !== null && this.index(file)?.lookup(arm.name, arm)?.node === self.node) continue;
      if (!receiverShape(arm)) return null;
      const flat = this.flatten(arm);
      if (flat === null) return null;
      const r = this.rootRef(file, flat.root, [...flat.path, ...path], ctx);
      if (r === null) return null;
      out.push(r);
    }
    return out;
  }

  /** What a function returns, as a callee: every return gives one callee or nothing. */
  private returnsRef(file: RelPath, fn: BabelNode, path: readonly string[], ctx: Ctx): CalleeRef | null {
    const f = fn as unknown as { async?: boolean; generator?: boolean; body?: BabelNode | null };
    if (f.async === true || f.generator === true || f.body == null) return null;
    const body = f.body;
    if (body.type !== "BlockStatement") return oneRef(this.armRefs(file, body, path, ctx, null));
    const returned: (BabelNode | null)[] = [];
    walk(body, (node) => {
      if (node !== body && (isFunctionNode(node) || node.type === "ClassBody")) return false;
      if (node.type === "ReturnStatement") returned.push((node.argument as BabelNode | null) ?? null);
    });
    const refs: CalleeRef[] = [];
    for (const r of returned) {
      if (r === null) continue;
      const got = this.armRefs(file, r, path, ctx, null);
      if (got === null) return null;
      refs.push(...got);
    }
    return oneRef(refs);
  }

  /**
   * A name declared without a value or assigned again: the one callee its
   * declaration and every assignment in the file give, nullish values aside. Null when it is also
   * written another way (`x++`, destructuring, a loop variable).
   */
  private holderRef(file: RelPath, b: Extract<Binding, { kind: "var" }>, path: readonly string[], ctx: Ctx): CalleeRef | null {
    const writes = this.holderWrites(file, b);
    if (writes === null) return null;
    const refs: CalleeRef[] = [];
    for (const w of b.init === null ? writes : [b.init, ...writes]) {
      const got = this.armRefs(file, w, path, ctx, b);
      if (got === null) return null;
      refs.push(...got);
    }
    return oneRef(refs);
  }

  private readonly holders = new WeakMap<BabelNode, BabelNode[] | null>();

  private holderWrites(file: RelPath, b: Extract<Binding, { kind: "var" }>): BabelNode[] | null {
    const cached = this.holders.get(b.node);
    if (cached !== undefined) return cached;
    const idx = this.index(file);
    let out: BabelNode[] | null = idx === null ? null : [];
    const same = (n: BabelNode): boolean => n.type === "Identifier" && n.name === b.name && idx?.lookup(b.name, n)?.node === b.node;
    for (const { ast } of idx?.facts.asts ?? []) {
      walk(ast.program, (node) => {
        if (out === null) return false;
        if (node.type === "AssignmentExpression") {
          const left = unwrap(node.left as BabelNode);
          if (same(left)) out.push(node);
          else if ((left.type === "ObjectPattern" || left.type === "ArrayPattern") && patternNames(left).includes(b.name)) out = null;
        } else if (node.type === "UpdateExpression" && same(unwrap(node.argument as BabelNode))) out = null;
        else if ((node.type === "ForOfStatement" || node.type === "ForInStatement") && same(unwrap(node.left as BabelNode))) out = null;
      });
    }
    this.holders.set(b.node, out);
    return out;
  }

  /**
   * `var X = X || {}` (the declared name itself) or `var q = window.X || []` (a property of an unbound
   * `window`, `globalThis` or `self`), with `||` or `??` and an empty object or array literal on the
   * right: a page snippet's queue or namespace, so the local is the global X. Structural only.
   */
  private globalOrEmpty(file: RelPath, init: Extract<BabelNode, { type: "LogicalExpression" }>, b: Extract<Binding, { kind: "var" }>): string | null {
    if (init.operator !== "||" && init.operator !== "??") return null;
    const right = unwrap(init.right as BabelNode);
    const empty = (right.type === "ObjectExpression" && right.properties.length === 0) || (right.type === "ArrayExpression" && right.elements.length === 0);
    if (!empty) return null;
    const left = unwrap(init.left as BabelNode);
    if (left.type === "Identifier") return left.name === b.name ? b.name : null;
    if (left.type !== "MemberExpression" || left.computed) return null;
    const object = unwrap(left.object as BabelNode);
    if (object.type !== "Identifier" || !GLOBAL_OBJECTS.has(object.name)) return null;
    const owner = this.index(file)?.lookup(object.name, b.node) ?? null;
    if (owner !== null && owner.kind !== "ambient") return null;
    return keyName(left.property as BabelNode, false);
  }

  /**
   * `var q = window.q = window.q || []` or `const q = (window.q ||= [])` (and `window[k]` with
   * `var k = "q"` never assigned again): the local name is the global it is assigned to, as a page's
   * loader stub writes it, so a call on the local is a call on the global. Only `=`, `||=` or `??=` to
   * a property of an unbound `window`, `globalThis` or `self`.
   */
  private globalAlias(file: RelPath, init: Extract<BabelNode, { type: "AssignmentExpression" }>, at: BabelNode): string | null {
    const idx = this.index(file);
    if (!ASSIGNED_RECEIVER.has(init.operator) || idx === null) return null;
    const left = unwrap(init.left as BabelNode);
    if (left.type !== "MemberExpression") return null;
    const object = unwrap(left.object as BabelNode);
    if (object.type !== "Identifier" || !GLOBAL_OBJECTS.has(object.name)) return null;
    const owner = idx.lookup(object.name, at);
    if (owner !== null && owner.kind !== "ambient") return null;
    const prop = left.property as BabelNode;
    const direct = keyName(prop, left.computed) ?? (left.computed ? staticString(prop) : null);
    if (direct !== null || !left.computed || prop.type !== "Identifier") return direct;
    const k = idx.lookup(prop.name, at);
    if (k === null || k.kind !== "var" || k.steps.length > 0 || k.init === null) return null;
    if (k.declKind !== "const" && idx.reassigned.has(k.name)) return null;
    return staticString(k.init);
  }

  /**
   * `lazyLoadIntegration("replayIntegration").then((r) => ... r({...}))`: the first parameter of a
   * `.then` callback on a call of a `lazyLoadIntegration` export is that export's sibling named by the
   * string argument (the knowledge base's lazy-load shape), so the integration's written values are read.
   */
  private lazyLoadedRef(file: RelPath, b: Extract<Binding, { kind: "param" }>, path: readonly string[], ctx: Ctx): CalleeRef | null {
    const idx = this.index(file);
    if (idx === null) return null;
    const fn = idx.parentOf(b.node);
    if (fn === null || !isFunctionNode(fn) || (fn as unknown as { params: BabelNode[] }).params[0] !== b.node) return null;
    const call = idx.parentOf(fn);
    if (call === null || (call.type !== "CallExpression" && call.type !== "OptionalCallExpression") || call.arguments[0] !== fn) return null;
    const then = unwrap(call.callee as BabelNode);
    if ((then.type !== "MemberExpression" && then.type !== "OptionalMemberExpression") || keyName(then.property as BabelNode, then.computed) !== "then") return null;
    const loader = unwrap(then.object as BabelNode);
    if (loader.type !== "CallExpression" && loader.type !== "OptionalCallExpression") return null;
    const name = loader.arguments[0] ? staticString(loader.arguments[0] as BabelNode) : null;
    if (name === null) return null;
    const ref = this.callee(file, loader, ctx);
    if (ref === null || ref.path[ref.path.length - 1] !== "lazyLoadIntegration") return null;
    return { module: ref.module, path: [...ref.path.slice(0, -1), name, ...path] };
  }

  /**
   * The first parameter of a function handed to a vendor's queued command whose script calls it with
   * its global object (ResolverOptions.callbackGlobal): `LOQ.push(['ready', LO => LO.visitor.identify()])`
   * or `q.push('ready', function (lo) { ... })`. The function is an element of the one array pushed, or
   * an argument of the call itself; which argument, and which global, the knowledge base says.
   */
  private callbackParamRef(file: RelPath, b: Extract<Binding, { kind: "param" }>, path: readonly string[], ctx: Ctx): CalleeRef | null {
    const lookup = this.options.callbackGlobal;
    const idx = this.index(file);
    if (lookup === undefined || idx === null) return null;
    const fn = idx.parentOf(b.node);
    if (fn === null || !isFunctionNode(fn) || (fn as unknown as { params: BabelNode[] }).params[0] !== b.node) return null;
    let holder = idx.parentOf(fn);
    while (holder !== null && (holder.type === "ParenthesizedExpression" || holder.type === "TSAsExpression" || holder.type === "TSSatisfiesExpression")) holder = idx.parentOf(holder);
    let array: BabelNode | null = null;
    if (holder?.type === "ArrayExpression") {
      array = holder;
      holder = idx.parentOf(holder);
      while (holder !== null && (holder.type === "ParenthesizedExpression" || holder.type === "TSAsExpression" || holder.type === "TSSatisfiesExpression")) holder = idx.parentOf(holder);
    }
    if (holder === null || (holder.type !== "CallExpression" && holder.type !== "OptionalCallExpression")) return null;
    const args = holder.arguments as BabelNode[];
    if (array !== null ? !args.some((a) => unwrap(a) === array) : !args.some((a) => unwrap(a) === fn)) return null;
    const global = lookup(this.callee(file, holder, ctx), args, fn);
    return global === null ? null : { module: null, path: [global, ...path] };
  }

  /**
   * A parameter of a function written in an init's config that the SDK calls with its instance
   * (ResolverOptions.initCallbackInstance: `posthog.init(key, { loaded: (ph) => ph.identify(...) })`):
   * the instance the init's callee is called on, so a call on the parameter is read as a call on it.
   * The function is the value of a property (or a method) of an object literal, nested properties
   * giving the path, and that object is the init call's argument, or the `const` it is bound to in the
   * same file when every call that passes that name gives the same instance.
   */
  private initCallbackParamRef(file: RelPath, b: Extract<Binding, { kind: "param" }>, path: readonly string[], ctx: Ctx): CalleeRef | null {
    const lookup = this.options.initCallbackInstance;
    const idx = this.index(file);
    if (lookup === undefined || idx === null) return null;
    const up = (n: BabelNode): BabelNode | null => {
      let p = idx.parentOf(n);
      while (p !== null && (p.type === "ParenthesizedExpression" || p.type === "TSAsExpression" || p.type === "TSSatisfiesExpression")) p = idx.parentOf(p);
      return p;
    };
    const fn = idx.parentOf(b.node);
    if (fn === null || !isFunctionNode(fn)) return null;
    const paramIndex = (fn as unknown as { params: BabelNode[] }).params.indexOf(b.node);
    if (paramIndex < 0) return null;
    const keys: string[] = [];
    let obj: BabelNode | null;
    if (fn.type === "ObjectMethod") {
      if (fn.kind !== "method") return null;
      const key = keyName(fn.key as BabelNode, fn.computed);
      if (key === null) return null;
      keys.push(key);
      obj = idx.parentOf(fn);
    } else {
      const prop = up(fn);
      if (prop === null || prop.type !== "ObjectProperty" || unwrap(prop.value as BabelNode) !== fn) return null;
      const key = keyName(prop.key as BabelNode, prop.computed);
      if (key === null) return null;
      keys.push(key);
      obj = idx.parentOf(prop);
    }
    if (obj === null || obj.type !== "ObjectExpression") return null;
    for (;;) {
      const p = up(obj);
      if (p === null || p.type !== "ObjectProperty" || unwrap(p.value as BabelNode) !== obj) break;
      const key = keyName(p.key as BabelNode, p.computed);
      const outer = idx.parentOf(p);
      if (key === null || outer === null || outer.type !== "ObjectExpression") return null;
      keys.unshift(key);
      obj = outer;
    }
    const config = obj;
    const holder = up(config);
    if (holder === null) return null;
    const calls: { call: Extract<BabelNode, { type: "CallExpression" | "OptionalCallExpression" }>; argIndex: number }[] = [];
    if (holder.type === "CallExpression" || holder.type === "OptionalCallExpression") {
      const argIndex = (holder.arguments as BabelNode[]).findIndex((a) => unwrap(a) === config);
      if (argIndex < 0) return null;
      calls.push({ call: holder, argIndex });
    } else if (holder.type === "VariableDeclarator") {
      // `const options = { loaded: ... }; posthog.init(key, options)`: every call passing the name.
      const id = holder.id as BabelNode;
      if (id.type !== "Identifier") return null;
      const named = idx.lookup(id.name, id);
      if (named === null || named.kind !== "var" || named.declKind !== "const" || named.steps.length > 0) return null;
      for (const { ast } of idx.facts.asts) {
        walk(ast.program, (node) => {
          if (node.type !== "CallExpression" && node.type !== "OptionalCallExpression") return;
          (node.arguments as BabelNode[]).forEach((a, i) => {
            const arg = unwrap(a);
            if (arg.type === "Identifier" && arg.name === id.name && idx.lookup(arg.name, arg)?.node === named.node) calls.push({ call: node, argIndex: i });
          });
        });
      }
    } else return null;
    const refs: CalleeRef[] = [];
    for (const { call, argIndex } of calls) {
      const callee = this.callee(file, call, ctx);
      const inst = callee === null ? null : lookup(callee, argIndex, keys, paramIndex, file);
      if (inst === null) continue;
      refs.push({ module: inst.module, path: [...inst.path, ...path] });
    }
    return oneRef(refs);
  }

  /**
   * The first parameter of a `.then` callback on a call of a function (`load().then((x) => x.init())`):
   * what that call gives once awaited (awaitedCallRef).
   */
  private thenParamRef(file: RelPath, b: Extract<Binding, { kind: "param" }>, path: readonly string[], ctx: Ctx): CalleeRef | null {
    const idx = this.index(file);
    if (idx === null) return null;
    const fn = idx.parentOf(b.node);
    if (fn === null || !isFunctionNode(fn) || (fn as unknown as { params: BabelNode[] }).params[0] !== b.node) return null;
    const call = idx.parentOf(fn);
    if (call === null || (call.type !== "CallExpression" && call.type !== "OptionalCallExpression") || call.arguments[0] !== fn) return null;
    const then = unwrap(call.callee as BabelNode);
    if ((then.type !== "MemberExpression" && then.type !== "OptionalMemberExpression") || keyName(then.property as BabelNode, then.computed) !== "then") return null;
    const target = unwrap(then.object as BabelNode);
    if (target.type !== "CallExpression" && target.type !== "OptionalCallExpression") return null;
    return this.awaitedCallRef(file, target, path, ctx);
  }

  /**
   * What a call of a function gives once awaited, as a callee (see the header): the function is found
   * as for call results (a local function, an imported one, `ns.f` on a namespace import of a local
   * module); each of its returns, awaited, is a name or a member chain read in the function's own
   * file, or `import("pkg")` (with members only when awaited in the return). Null when the callee is
   * not such a function, or when a return gives anything else or another callee.
   */
  private awaitedCallRef(file: RelPath, call: Extract<BabelNode, { type: "CallExpression" | "OptionalCallExpression" }>, path: readonly string[], ctx: Ctx): CalleeRef | null {
    const found = this.calledFunction(file, call, ctx);
    if (found === null || found.fn.generator === true) return null;
    const inner = this.enter(found.fn as unknown as BabelNode, ctx);
    if (inner === null) return null;
    const next = { ...inner, hops: found.hops };
    const body = found.fn.body as BabelNode;
    const returned: BabelNode[] = [];
    if (body.type !== "BlockStatement") returned.push(body);
    else
      walk(body, (node) => {
        if (node !== body && (isFunctionNode(node) || node.type === "ClassBody")) return false;
        if (node.type === "ReturnStatement" && node.argument != null) returned.push(node.argument as BabelNode);
      });
    const refs: CalleeRef[] = [];
    for (const r of returned) {
      for (const arm of valueArms(r)) {
        if (isNullish(arm)) continue;
        const got = this.awaitedArmRef(found.file, arm, path, next);
        if (got === null) return null;
        refs.push(got);
      }
    }
    return oneRef(refs);
  }

  /** One returned value, awaited, as a callee: `await import("pkg")` / `import("pkg")` (and members of the awaited module), or a name or member chain. */
  private awaitedArmRef(file: RelPath, raw: BabelNode, path: readonly string[], ctx: Ctx): CalleeRef | null {
    let n = unwrap(raw);
    if (n.type === "AwaitExpression" && n.argument != null) n = unwrap(n.argument as BabelNode);
    const keys: string[] = [];
    while (n.type === "MemberExpression" || n.type === "OptionalMemberExpression") {
      const key = keyName(n.property as BabelNode, n.computed) ?? (n.computed ? staticString(n.property as BabelNode) : null);
      if (key === null) return null;
      keys.unshift(key);
      n = unwrap(n.object as BabelNode);
      if (n.type === "AwaitExpression" && n.argument != null) {
        // `(await import("pkg")).default`: a member read off the awaited module.
        const moduleOf = importedSource(unwrap(n.argument as BabelNode));
        return moduleOf === null ? null : { module: moduleOf, path: [...keys, ...path] };
      }
    }
    const source = importedSource(n);
    if (source !== null) return keys.length === 0 ? { module: source, path: [...path] } : null;
    if (n.type === "CallExpression" || n.type === "OptionalCallExpression") return keys.length === 0 ? this.awaitedThenRef(file, n, path, ctx) : null;
    if (n.type !== "Identifier") return null;
    return this.awaitedHolderRef(file, n, [...keys, ...path], ctx) ?? this.rootRef(file, n, [...keys, ...path], ctx);
  }

  /**
   * `P.then((m) => v)`, awaited: what the callback returns, awaited (`m.default`, `(client = m.default)`),
   * every return giving the same callee; `m` is read as the parameter of any `.then` callback is
   * (`import("pkg").then((m) => ...)` binds it to the package).
   */
  private awaitedThenRef(file: RelPath, call: Extract<BabelNode, { type: "CallExpression" | "OptionalCallExpression" }>, path: readonly string[], outer: Ctx): CalleeRef | null {
    const ctx = this.enter(call, outer);
    if (ctx === null) return null;
    const then = unwrap(call.callee as BabelNode);
    if ((then.type !== "MemberExpression" && then.type !== "OptionalMemberExpression") || keyName(then.property as BabelNode, then.computed) !== "then") return null;
    const cb = call.arguments[0] === undefined ? null : unwrap(call.arguments[0] as BabelNode);
    if (cb === null || !isFunctionNode(cb)) return null;
    const f = cb as unknown as { generator?: boolean; body: BabelNode };
    if (f.generator === true) return null;
    const returned: BabelNode[] = [];
    if (f.body.type !== "BlockStatement") returned.push(f.body);
    else
      walk(f.body, (node) => {
        if (node !== f.body && (isFunctionNode(node) || node.type === "ClassBody")) return false;
        if (node.type === "ReturnStatement" && node.argument != null) returned.push(node.argument as BabelNode);
      });
    const refs: CalleeRef[] = [];
    for (const r of returned) {
      for (const arm of valueArms(r)) {
        if (isNullish(arm)) continue;
        const got = this.awaitedArmRef(file, arm, path, ctx);
        if (got === null) return null;
        refs.push(got);
      }
    }
    return oneRef(refs);
  }

  /**
   * A holder (a name declared without a value or assigned again, as holderRef reads it), awaited: the
   * one callee its value and every write give once awaited, so a promise kept in a module variable
   * (`loading ??= import("pkg").then((m) => m.default)`) gives what it resolves to. Null when a value
   * gives none (the caller then reads the name as it is).
   */
  private awaitedHolderRef(file: RelPath, id: Extract<BabelNode, { type: "Identifier" }>, path: readonly string[], outer: Ctx): CalleeRef | null {
    const idx = this.index(file);
    const b = idx?.lookup(id.name, id) ?? null;
    if (idx === null || b === null || b.kind !== "var" || b.steps.length > 0) return null;
    if (!(b.init === null || (b.declKind !== "const" && idx.reassigned.has(b.name)))) return null;
    const ctx = this.enter(b.node, outer);
    if (ctx === null) return null;
    const writes = this.holderWrites(file, b);
    if (writes === null) return null;
    const refs: CalleeRef[] = [];
    for (const w of b.init === null ? writes : [b.init, ...writes]) {
      for (const arm of valueArms(w)) {
        if (isNullish(arm)) continue;
        if (arm.type === "Identifier" && idx.lookup(arm.name, arm)?.node === b.node) continue;
        const got = this.awaitedArmRef(file, arm, path, ctx);
        if (got === null) return null;
        refs.push(got);
      }
    }
    return oneRef(refs);
  }

  /** The function a call calls (a local function, an imported one, `ns.f` on a namespace import of a local module), with its file. */
  private calledFunction(file: RelPath, node: Extract<BabelNode, { type: "CallExpression" | "OptionalCallExpression" }>, ctx: Ctx): { file: RelPath; fn: FunctionNode; hops: number } | null {
    const c = unwrap(node.callee as BabelNode);
    if (c.type === "Identifier") {
      const b = this.index(file)?.lookup(c.name, c) ?? null;
      return b === null ? null : this.functionOf(file, b, ctx.hops, new Set());
    }
    if ((c.type === "MemberExpression" || c.type === "OptionalMemberExpression") && unwrap(c.object as BabelNode).type === "Identifier") {
      // `ns.f()` on a namespace import of a local module.
      const obj = unwrap(c.object as BabelNode) as Extract<BabelNode, { type: "Identifier" }>;
      const key = keyName(c.property as BabelNode, c.computed);
      const b = this.index(file)?.lookup(obj.name, obj) ?? null;
      if (key !== null && b !== null && b.kind === "import" && b.imported === "*") {
        const target = this.importTarget(file, b.source);
        if (target !== null && ctx.hops < MAX_IMPORT_HOPS) return this.exportFunction(target, key, ctx.hops + 1, new Set());
      }
    }
    return null;
  }

  /** What export `name` of `file` refers to, as a callee, with `path` appended. */
  private exportRef(file: RelPath, name: string, path: readonly string[], ctx: Ctx, seen: ReadonlySet<string>): CalleeRef | null {
    const idx = this.index(file);
    if (idx === null) return null;
    const key = `${file}\0${name}`;
    if (seen.has(key)) return null;
    const seen2 = new Set(seen).add(key);
    const entry = idx.exports.get(name);
    if (entry) {
      if (entry.kind === "reexport") {
        const local = entry.source.startsWith(".") ? null : this.importTarget(file, entry.source);
        if (!entry.source.startsWith(".") && local === null) return { module: entry.source, path: entry.imported === "*" ? path : [entry.imported, ...path] };
        const target = local ?? resolveImportPath(this.fs, file, entry.source);
        if (target === null || ctx.hops >= MAX_IMPORT_HOPS) return null;
        const next = { ...ctx, hops: ctx.hops + 1 };
        if (entry.imported === "*") return path.length > 0 ? this.exportRef(target, path[0] as string, path.slice(1), next, seen2) : null;
        return this.exportRef(target, entry.imported, path, next, seen2);
      }
      if (entry.kind === "local") {
        const b = idx.lookup(entry.localName, entry.ast.program);
        return b ? this.bindingRef(file, b, path, ctx) : null;
      }
      const flat = this.flatten(entry.node);
      return flat ? this.rootRef(file, flat.root, [...flat.path, ...path], ctx) : null;
    }
    const locals = new Set<string>();
    for (const source of idx.starSources) {
      const target = this.importTarget(file, source);
      if (!source.startsWith(".") && target !== null) locals.add(source);
      if (target === null || ctx.hops >= MAX_IMPORT_HOPS) continue;
      const r = this.exportRef(target, name, path, { ...ctx, hops: ctx.hops + 1 }, seen2);
      if (r) return r;
    }
    // `export * from "<package>"` in a local shim: the name comes from that package when it is the
    // only package re-exported wholesale (with two, the name's origin is not known).
    const packages = idx.starSources.filter((s) => !s.startsWith(".") && !locals.has(s));
    if (packages.length === 1) return { module: packages[0] as string, path: [name, ...path] };
    return null;
  }
}

export function createResolver(fs: TargetFs, loader: SourceLoader, options: ResolverOptions = {}): Resolver {
  return new StaticResolver(fs, loader, options);
}

/**
 * The name of a declared function that is a tag snippet's command stub (queueStubBody), or null.
 * Structural only: no vendor or global name is listed here.
 */
function queueStubName(node: BabelNode): string | null {
  if (node.type !== "FunctionDeclaration" || node.id === null || node.id === undefined) return null;
  return queueStubBody(node, node.id.name) ? node.id.name : null;
}

/**
 * Whether a function is a tag snippet's command stub, named `self`: its body only queues its own
 * arguments (`<queue>.push(arguments)`), or hands them to the loaded script's handler when there is
 * one and queues them otherwise (`if (self.exe) self.exe(...args); else self.queue.push(args);`,
 * `self.callMethod ? self.callMethod.apply(self, arguments) : self.queue.push(arguments)`). The
 * arguments are `arguments` or the function's one rest parameter. Structural only.
 */
export function queueStubBody(node: BabelNode, self: string): boolean {
  if (!isFunctionNode(node)) return false;
  const fn = node as Extract<BabelNode, { params: unknown[] }> & { params: BabelNode[]; body: BabelNode };
  const rest = fn.params.length === 1 && fn.params[0]?.type === "RestElement" && (fn.params[0].argument as BabelNode).type === "Identifier" ? ((fn.params[0].argument as BabelNode & { name: string }).name) : null;
  if (fn.params.length > 0 && rest === null) return false;
  const isArgs = (n: BabelNode | undefined): boolean => n !== undefined && n.type === "Identifier" && (n.name === "arguments" || n.name === rest);
  const strip = (n: BabelNode): BabelNode => (n.type === "ExpressionStatement" ? strip(n.expression as BabelNode) : n.type === "BlockStatement" && n.body.length === 1 ? strip(n.body[0] as BabelNode) : n);
  // `<queue>.push(args)`: a member call named push with the arguments as its one argument.
  const pushes = (n: BabelNode): boolean => {
    if (n.type !== "CallExpression" || n.arguments.length !== 1 || !isArgs(n.arguments[0] as BabelNode)) return false;
    const c = n.callee as BabelNode;
    return c.type === "MemberExpression" && !c.computed && (c.property as BabelNode).type === "Identifier" && (c.property as BabelNode & { name: string }).name === "push";
  };
  // `self.<m>`: a property of the stub itself.
  const own = (n: BabelNode): string | null =>
    n.type === "MemberExpression" && !n.computed && (n.object as BabelNode).type === "Identifier" && (n.object as BabelNode & { name: string }).name === self && (n.property as BabelNode).type === "Identifier" ? (n.property as BabelNode & { name: string }).name : null;
  // A call of the handler `self.<m>`: `self.<m>(...args)`, `self.<m>.apply(x, arguments)`, `self.<m>.call(...)`.
  const hands = (n: BabelNode, m: string): boolean => {
    if (n.type !== "CallExpression") return false;
    const c = n.callee as BabelNode;
    if (own(c) === m) return true;
    return c.type === "MemberExpression" && !c.computed && own(c.object as BabelNode) === m && (c.property as BabelNode).type === "Identifier" && ["apply", "call"].includes((c.property as BabelNode & { name: string }).name);
  };
  const body = fn.body.type === "BlockStatement" ? fn.body.body : [fn.body];
  if (body.length !== 1) return false;
  const st = strip(body[0] as BabelNode);
  if (pushes(st)) return true;
  const [test, yes, no] = st.type === "IfStatement" && st.alternate !== null && st.alternate !== undefined ? [st.test, st.consequent, st.alternate] : st.type === "ConditionalExpression" ? [st.test, st.consequent, st.alternate] : [null, null, null];
  if (test === null || yes === null || no === null) return false;
  const m = own(test as BabelNode);
  return m !== null && hands(strip(yes as BabelNode), m) && pushes(strip(no as BabelNode));
}

/** Whether a binding is a command stub bound to a name (`const twq = (...args) => {...}`), not a declared one. */
export function isLocalQueueStub(b: { kind: string; name?: string; init?: BabelNode | null; steps?: readonly unknown[] } | null): boolean {
  return b !== null && b.kind === "var" && b.init !== null && b.init !== undefined && (b.steps?.length ?? 0) === 0 && typeof b.name === "string" && queueStubBody(unwrap(b.init), b.name);
}

/** `require("x")` (the module itself), as written. */
function isRequireCall(node: BabelNode): boolean {
  if (node.type !== "CallExpression") return false;
  const c = unwrap(node.callee as BabelNode);
  return c.type === "Identifier" && c.name === "require";
}
