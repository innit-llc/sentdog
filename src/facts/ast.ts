// Small AST helpers shared by the fact stages: a child walker (no @babel/traverse, to keep the bundle small),
// locations in the contract's convention, and the source text of a node.

import type { File as BabelFile, Node as BabelNode } from "@babel/types";
import type { RelPath, ScriptBlock, SourceLocation } from "../types.ts";

// Keys that never hold child nodes we want to visit (positions, comments, types of nodes we skip).
const SKIP_KEYS: ReadonlySet<string> = new Set([
  "loc",
  "start",
  "end",
  "extra",
  "comments",
  "leadingComments",
  "trailingComments",
  "innerComments",
  "tokens",
  "range",
]);

/** Type annotations, interfaces and other erased syntax: nothing in them runs. */
function isTypeOnly(node: BabelNode): boolean {
  const t = node.type;
  if (t === "TSAsExpression" || t === "TSSatisfiesExpression" || t === "TSNonNullExpression" || t === "TSTypeAssertion") return false;
  if (t === "TSInstantiationExpression" || t === "TSEnumDeclaration" || t === "TSModuleDeclaration" || t === "TSParameterProperty") return false;
  if (t === "TSExportAssignment" || t === "TSImportEqualsDeclaration" || t === "TSExternalModuleReference") return false;
  if (t.startsWith("TS")) return true;
  return (
    t === "TypeAnnotation" ||
    t === "TypeAlias" ||
    t === "OpaqueType" ||
    t === "InterfaceDeclaration" ||
    t === "DeclareVariable" ||
    t === "DeclareFunction" ||
    t === "DeclareClass" ||
    t === "DeclareModule" ||
    t === "TypeParameterDeclaration" ||
    t === "TypeParameterInstantiation"
  );
}

export function isNode(value: unknown): value is BabelNode {
  return typeof value === "object" && value !== null && typeof (value as { type?: unknown }).type === "string";
}

/**
 * Calls fn for each child node of `node`, in source order of the keys Babel gives. `for...in` gives
 * the own keys in Object.keys order (a Babel node's prototype has no enumerable member) without
 * allocating an array per node.
 */
export function forEachChild(node: BabelNode, fn: (child: BabelNode, key: string) => void): void {
  const record = node as unknown as Record<string, unknown>;
  for (const key in node) {
    if (SKIP_KEYS.has(key)) continue;
    const value = record[key];
    if (typeof value !== "object" || value === null) continue;
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i++) {
        const item: unknown = value[i];
        if (isNode(item) && !isTypeOnly(item)) fn(item, key);
      }
    } else if (isNode(value) && !isTypeOnly(value)) {
      fn(value, key);
    }
  }
}

/**
 * Pushes the children of `node` onto `pending` last child first, so that they pop in the order
 * forEachChild gives, each with its depth. No allocation per node beyond Object.keys.
 */
function pushChildren(node: BabelNode, depth: number, pending: BabelNode[], depths: number[]): void {
  const from = pending.length;
  const record = node as unknown as Record<string, unknown>;
  for (const key in node) {
    if (SKIP_KEYS.has(key)) continue;
    const value = record[key];
    if (typeof value !== "object" || value === null) continue;
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i++) {
        const item: unknown = value[i];
        if (isNode(item) && !isTypeOnly(item)) pending.push(item);
      }
    } else if (isNode(value) && !isTypeOnly(value)) {
      pending.push(value);
    }
  }
  for (let i = from, j = pending.length - 1; i < j; i++, j--) {
    const t = pending[i] as BabelNode;
    pending[i] = pending[j] as BabelNode;
    pending[j] = t;
  }
  for (let i = from; i < pending.length; i++) depths.push(depth);
}

/**
 * Depth-first walk. `enter` gets the node and its ancestors (outermost first, the node excluded);
 * returning false skips the node's children. Iterative, so deep ASTs cannot overflow the stack. A
 * node's children are listed right after `enter` returns for it, in forEachChild's order.
 */
export function walk(root: BabelNode, enter: (node: BabelNode, ancestors: readonly BabelNode[]) => boolean | void): void {
  const ancestors: BabelNode[] = [];
  if (enter(root, ancestors) === false) return;
  const pending: BabelNode[] = [];
  const depths: number[] = [];
  ancestors.push(root);
  pushChildren(root, 1, pending, depths);
  while (pending.length > 0) {
    const node = pending.pop() as BabelNode;
    const depth = depths.pop() as number;
    ancestors.length = depth;
    if (enter(node, ancestors) === false) continue;
    ancestors.push(node);
    pushChildren(node, depth + 1, pending, depths);
  }
  ancestors.length = 0;
}

/**
 * Empties every type-only subtree of a tree the scan keeps (in TypeScript code they are a third of
 * the nodes or more). The walk never enters one, so no stage sees the difference: the subtree's top
 * node stays where it was, with its type and position, and loses its children. The one exception is
 * read directly: an annotation that names a type (`client: PostHog`, `client: ns.PostHog`,
 * `client: import("pkg").PostHog`, each member of `PostHog | null`, the awaited type of
 * `Promise<PostHog>`), and a type written in `as`, keep
 * that name (typedParameterCallee in call-sites.ts). A stage that comes to read inside a type must
 * keep what it reads here.
 */
export function emptyTypeOnly(root: BabelNode): void {
  const pending: BabelNode[] = [root];
  while (pending.length > 0) {
    const record = pending.pop() as unknown as Record<string, unknown>;
    for (const key in record) {
      if (SKIP_KEYS.has(key)) continue;
      const value = record[key];
      if (typeof value !== "object" || value === null) continue;
      if (Array.isArray(value)) {
        for (let i = 0; i < value.length; i++) {
          const item: unknown = value[i];
          if (!isNode(item)) continue;
          if (isTypeOnly(item)) emptyType(item);
          else pending.push(item);
        }
      } else if (isNode(value)) {
        if (isTypeOnly(value)) emptyType(value);
        else pending.push(value);
      }
    }
  }
}

function emptyType(node: BabelNode): void {
  if (node.type === "TSTypeAnnotation") {
    const inner: unknown = node.typeAnnotation;
    if (isNode(inner)) {
      keepTypeNames(inner);
      emptyChildren(node, ["typeAnnotation"]);
      return;
    }
  }
  // A type written in place of an annotation (`x as PostHog`, `<PostHog>x`, `satisfies`).
  if (node.type === "TSTypeReference" || node.type === "TSImportType" || node.type === "TSUnionType") {
    keepTypeNames(node);
    return;
  }
  emptyChildren(node, []);
}

const PROMISE_TYPES: ReadonlySet<string> = new Set(["Promise", "PromiseLike"]);

/**
 * Keeps a type's name (`PostHog`, `ns.PostHog`, `import("pkg").PostHog`), also of each member of a
 * union (`PostHog | null`) and of the one type argument of `Promise<...>` / `PromiseLike<...>`.
 */
function keepTypeNames(t: BabelNode): void {
  if (t.type === "TSUnionType") {
    for (const m of t.types) keepTypeNames(m as BabelNode);
    emptyChildren(t, ["types"]);
    return;
  }
  // `Promise<PostHog>` / `PromiseLike<PostHog>` (an async getter's return type): the awaited type's name too.
  const args = t as unknown as { typeName?: { type: string; name?: string }; typeArguments?: { params?: BabelNode[] } | null };
  const promise = t.type === "TSTypeReference" && args.typeName?.type === "Identifier" && PROMISE_TYPES.has(args.typeName.name ?? "") && args.typeArguments?.params?.length === 1;
  if (promise) {
    const inner = args.typeArguments?.params?.[0] as BabelNode;
    keepTypeNames(inner);
    emptyChildren(args.typeArguments as unknown as BabelNode, ["params"]);
  }
  emptyChildren(t, t.type === "TSTypeReference" ? (promise ? ["typeName", "typeArguments"] : ["typeName"]) : t.type === "TSImportType" ? ["source", "qualifier"] : []);
}

/** Drops the child nodes of `node` (a list of nodes becomes empty), but for the ones under `keep`. */
function emptyChildren(node: BabelNode, keep: readonly string[]): void {
  const record = node as unknown as Record<string, unknown>;
  for (const key in record) {
    if (keep.includes(key) || SKIP_KEYS.has(key)) continue;
    const value = record[key];
    if (Array.isArray(value)) {
      if (value.some(isNode)) record[key] = [];
    } else if (isNode(value)) {
      record[key] = null;
    }
  }
}

/** The ancestors of `target` inside `root`, outermost first (root included), or null when not inside. */
export function pathTo(root: BabelNode, target: BabelNode): BabelNode[] | null {
  let found: BabelNode[] | null = null;
  walk(root, (node, ancestors) => {
    if (found !== null) return false;
    if (node === target) {
      found = [...ancestors];
      return false;
    }
    const n = node as { start?: number | null; end?: number | null };
    const t = target as { start?: number | null; end?: number | null };
    // Prune subtrees that cannot contain the target.
    if (n.start != null && n.end != null && t.start != null && t.end != null && (t.start < n.start || t.end > n.end)) return false;
    return true;
  });
  return found;
}

export function isFunctionNode(node: BabelNode): boolean {
  const t = node.type;
  return (
    t === "FunctionDeclaration" ||
    t === "FunctionExpression" ||
    t === "ArrowFunctionExpression" ||
    t === "ObjectMethod" ||
    t === "ClassMethod" ||
    t === "ClassPrivateMethod"
  );
}

/** Contract location: 1-based lines and columns, exclusive end column. */
export function locOf(file: RelPath, node: BabelNode): SourceLocation {
  const loc = node.loc;
  if (!loc) return { file, startLine: 1, startColumn: 1, endLine: 1, endColumn: 1 };
  return { file, startLine: loc.start.line, startColumn: loc.start.column + 1, endLine: loc.end.line, endColumn: loc.end.column + 1 };
}

export function compareLocations(a: SourceLocation, b: SourceLocation): number {
  if (a.file !== b.file) return a.file < b.file ? -1 : 1;
  return a.startLine - b.startLine || a.startColumn - b.startColumn || a.endLine - b.endLine || a.endColumn - b.endColumn;
}

// The code of each parsed block, so that a node's source text can be shown (conditions, unknown
// values). Registered by collectFacts; keyed by the AST object, so nothing outlives the run's ASTs.
const SOURCES = new WeakMap<BabelFile, string>();

export function registerSource(ast: BabelFile, block: ScriptBlock): void {
  SOURCES.set(ast, block.code);
}

export const TEXT_LIMIT = 120;

/** Collapses white space and truncates to TEXT_LIMIT characters. */
export function clip(text: string): string {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length <= TEXT_LIMIT ? one : `${one.slice(0, TEXT_LIMIT - 3)}...`;
}

/** The node's source text (one line, at most 120 characters). */
export function textOf(ast: BabelFile | null, node: BabelNode): string {
  const code = ast ? SOURCES.get(ast) : undefined;
  const base = ast?.start ?? 0;
  if (code !== undefined && node.start != null && node.end != null) {
    return clip(code.slice(node.start - base, node.end - base));
  }
  return clip(printExpression(node));
}

/** A fallback printer for when the code is not registered: enough for names, members and tests. */
function printExpression(node: BabelNode): string {
  switch (node.type) {
    case "Identifier":
      return node.name;
    case "ThisExpression":
      return "this";
    case "StringLiteral":
      return JSON.stringify(node.value);
    case "NumericLiteral":
      return String(node.value);
    case "BooleanLiteral":
      return String(node.value);
    case "NullLiteral":
      return "null";
    case "MemberExpression":
    case "OptionalMemberExpression": {
      const obj = printExpression(node.object as BabelNode);
      const dot = node.type === "OptionalMemberExpression" && node.optional ? "?." : ".";
      return node.computed ? `${obj}[${printExpression(node.property as BabelNode)}]` : `${obj}${dot}${printExpression(node.property as BabelNode)}`;
    }
    case "MetaProperty":
      return `${node.meta.name}.${node.property.name}`;
    case "CallExpression":
    case "OptionalCallExpression":
      return `${printExpression(node.callee as BabelNode)}(...)`;
    case "UnaryExpression":
      return `${node.operator}${printExpression(node.argument as BabelNode)}`;
    case "BinaryExpression":
    case "LogicalExpression":
      return `${printExpression(node.left as BabelNode)} ${node.operator} ${printExpression(node.right as BabelNode)}`;
    case "JSXIdentifier":
      return node.name;
    case "JSXMemberExpression":
      return `${printExpression(node.object as BabelNode)}.${node.property.name}`;
    default:
      return node.type;
  }
}

/** The string value of a key node (Identifier or literal), or null for anything computed. */
export function keyName(key: BabelNode, computed: boolean): string | null {
  if (!computed && key.type === "Identifier") return key.name;
  if (key.type === "StringLiteral") return key.value;
  if (key.type === "NumericLiteral") return String(key.value);
  if (key.type === "PrivateName") return null;
  return null;
}

/** Unwraps TypeScript and Flow wrappers and parentheses that do not change the value. */
export function unwrap(node: BabelNode): BabelNode {
  let n = node;
  for (;;) {
    switch (n.type) {
      case "TSAsExpression":
      case "TSSatisfiesExpression":
      case "TSNonNullExpression":
      case "TSTypeAssertion":
      case "TSInstantiationExpression":
      case "TypeCastExpression":
      case "ParenthesizedExpression":
        n = n.expression as BabelNode;
        break;
      default:
        return n;
    }
  }
}

/** For `process.env.X`, `process.env["X"]`, `import.meta.env.X`: the variable's name and source. */
export function envRead(node: BabelNode): { name: string; source: "process.env" | "import.meta.env" } | null {
  const n = unwrap(node);
  if (n.type !== "MemberExpression" && n.type !== "OptionalMemberExpression") return null;
  const name = keyName(n.property as BabelNode, n.computed);
  if (name === null) return null;
  const source = envObject(n.object as BabelNode);
  return source === null ? null : { name, source };
}

/**
 * Whether the node is a value written in place (a literal, an expression-free template, `undefined`,
 * `void 0`), which an `||` or `??` after it never falls back from in a way the code decides at run time.
 */
export function isWrittenConstant(node: BabelNode): boolean {
  const n = unwrap(node);
  switch (n.type) {
    case "StringLiteral":
    case "NumericLiteral":
    case "BooleanLiteral":
    case "NullLiteral":
    case "BigIntLiteral":
    case "RegExpLiteral":
      return true;
    case "TemplateLiteral":
      return n.expressions.length === 0;
    case "Identifier":
      return n.name === "undefined";
    case "UnaryExpression":
      return n.operator === "void" && isWrittenConstant(n.argument as BabelNode);
    default:
      return false;
  }
}

/** Whether the node is `process.env` or `import.meta.env`. */
export function envObject(node: BabelNode): "process.env" | "import.meta.env" | null {
  const n = unwrap(node);
  if (n.type !== "MemberExpression" && n.type !== "OptionalMemberExpression") return null;
  if (keyName(n.property as BabelNode, n.computed) !== "env") return null;
  const obj = unwrap(n.object as BabelNode);
  if (obj.type === "Identifier" && obj.name === "process") return "process.env";
  if (obj.type === "MetaProperty" && obj.meta.name === "import" && obj.property.name === "meta") return "import.meta.env";
  return null;
}

/**
 * Names under which class-name joiners are imported or defined (clsx, classnames, tailwind-merge and
 * the `cn` / `cx` helpers built on them): each string argument, string in an array argument and key
 * of an object argument whose value is `true` is always in the class they return.
 */
const CLASS_JOINERS: ReadonlySet<string> = new Set(["clsx", "classnames", "classNames", "cx", "cn", "twMerge", "twJoin"]);

/**
 * The class words an expression written as a class always yields (ElementAttribute.words): the words
 * of a string, of a template literal or a `+` concatenation that spaces or the ends set apart from
 * the parts not written in place, those of both branches of a `?:`, and a joiner's arguments as
 * above. A word that holds only under a condition is not one.
 */
export function alwaysClassWords(node: BabelNode): string[] {
  const n = unwrap(node);
  switch (n.type) {
    case "StringLiteral":
    case "TemplateLiteral":
    case "BinaryExpression":
      return boundedWords(stringPieces(n));
    case "ConditionalExpression": {
      const other = new Set(alwaysClassWords(n.alternate as BabelNode));
      return alwaysClassWords(n.consequent as BabelNode).filter((w) => other.has(w));
    }
    case "CallExpression": {
      const callee = unwrap(n.callee as BabelNode);
      if (callee.type !== "Identifier" || !CLASS_JOINERS.has(callee.name)) return [];
      return n.arguments.flatMap((a) => joinerArgumentWords(a as BabelNode));
    }
    default:
      return [];
  }
}

function joinerArgumentWords(node: BabelNode): string[] {
  const n = unwrap(node);
  if (n.type === "ArrayExpression") return n.elements.flatMap((e) => (e === null || e.type === "SpreadElement" ? [] : joinerArgumentWords(e as BabelNode)));
  if (n.type === "ObjectExpression") {
    const out: string[] = [];
    for (const p of n.properties) {
      if (p.type !== "ObjectProperty" || p.computed) continue;
      const key = p.key.type === "StringLiteral" ? p.key.value : p.key.type === "Identifier" ? p.key.name : null;
      const value = unwrap(p.value as BabelNode);
      if (key !== null && value.type === "BooleanLiteral" && value.value) out.push(...key.split(/\s+/).filter((w) => w !== ""));
    }
    return out;
  }
  return alwaysClassWords(n);
}

/** A string expression as pieces: text written in place, or null for a part that is not. */
function stringPieces(node: BabelNode): (string | null)[] {
  const n = unwrap(node);
  if (n.type === "StringLiteral") return [n.value];
  if (n.type === "TemplateLiteral") {
    const out: (string | null)[] = [];
    n.quasis.forEach((q, i) => {
      out.push(q.value.cooked ?? null);
      if (i < n.expressions.length) out.push(...stringPieces(n.expressions[i] as BabelNode));
    });
    return out;
  }
  if (n.type === "BinaryExpression" && n.operator === "+") return [...stringPieces(n.left as BabelNode), ...stringPieces(n.right as BabelNode)];
  return [null];
}

/** The words of the text pieces that whitespace or the ends keep apart from the unknown pieces. */
function boundedWords(pieces: readonly (string | null)[]): string[] {
  const out: string[] = [];
  let text = "";
  let unknownBefore = false;
  const flush = (unknownAfter: boolean): void => {
    const parts = text.split(/\s+/);
    parts.forEach((w, i) => {
      if (w === "" || (i === 0 && unknownBefore) || (i === parts.length - 1 && unknownAfter)) return;
      out.push(w);
    });
    text = "";
  };
  for (const p of pieces) {
    if (p === null) {
      flush(true);
      unknownBefore = true;
    } else text += p;
  }
  flush(false);
  return out;
}

/** Whether a function is called where it is written: `(function () {})()`, `(() => {})()`, `(function () {}).call(this)`. */
export function invokedInPlace(ancestors: readonly BabelNode[], fn: BabelNode): boolean {
  let child = fn;
  let i = ancestors.length - 1;
  while (i >= 0 && unwrap(ancestors[i] as BabelNode) !== ancestors[i]) child = ancestors[i--] as BabelNode;
  const parent = ancestors[i] as BabelNode | undefined;
  if (parent === undefined) return false;
  if ((parent.type === "CallExpression" || parent.type === "OptionalCallExpression" || parent.type === "NewExpression") && unwrap(parent.callee as BabelNode) === fn) return true;
  if ((parent.type === "MemberExpression" || parent.type === "OptionalMemberExpression") && unwrap(parent.object as BabelNode) === fn) {
    const name = keyName(parent.property as BabelNode, parent.computed);
    const call = ancestors[i - 1] as BabelNode | undefined;
    return (name === "call" || name === "apply") && call !== undefined && (call.type === "CallExpression" || call.type === "OptionalCallExpression") && call.callee === parent;
  }
  void child;
  return false;
}

/** The string value of a literal or an expression-free template, else null. */
export function staticString(node: BabelNode): string | null {
  const n = unwrap(node);
  if (n.type === "StringLiteral") return n.value;
  if (n.type === "TemplateLiteral" && n.expressions.length === 0) return n.quasis[0]?.value.cooked ?? null;
  return null;
}
