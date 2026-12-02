// Per-file index for the resolver: parent links, which AST holds a node, declarations per scope,
// exports, and the names a file reassigns or mutates. Built once per FileFacts.
//
// Scoping is deliberately small: block scopes for let/const/class/function, function scopes for
// parameters and hoisted var, the program scope for imports. Several script blocks of one file
// (HTML, Vue) share their program-level declarations. Nothing is evaluated.

import type { File as BabelFile, Node as BabelNode } from "@babel/types";
import type { FileFacts } from "../types.ts";
import { forEachChild, isFunctionNode, keyName, staticString, unwrap, walk } from "../facts/ast.ts";

export type PatternStep = { key: string } | { index: number };

export type Binding =
  | {
      kind: "var";
      declKind: string;
      name: string;
      /** The declarator's initialiser, or null. */
      init: BabelNode | null;
      /** Destructuring steps from the initialiser to this name. */
      steps: readonly PatternStep[];
      /** A destructuring default (`{ a = 1 } = x`), applied when the stepped value is undefined. */
      defaultValue: BabelNode | null;
      node: BabelNode;
    }
  | { kind: "function"; name: string; node: BabelNode }
  | { kind: "class"; name: string; node: BabelNode }
  /** An ES import, or `require()` / `await import()` assigned to a name. imported: "default", "*" or a name. */
  | { kind: "import"; name: string; source: string; imported: string; node: BabelNode }
  | { kind: "param"; name: string; node: BabelNode }
  /** `declare const x`: a global described for the type checker; its value is set elsewhere. */
  | { kind: "ambient"; name: string; node: BabelNode }
  | { kind: "other"; name: string; node: BabelNode };

export type ExportEntry =
  | { kind: "local"; localName: string; ast: BabelFile; node: BabelNode }
  | { kind: "expr"; ast: BabelFile; node: BabelNode }
  | { kind: "reexport"; source: string; imported: string; node: BabelNode };

export interface MemberWrite {
  kind: "set" | "delete";
  key: string;
  object: BabelNode;
  property: BabelNode;
  node: BabelNode;
}

/** `x.k` or `x["k"]` on a plain name: the name, key and nodes; else null. */
function directMember(node: BabelNode): { name: string; key: string; object: BabelNode; property: BabelNode } | null {
  const n = unwrap(node);
  if (n.type !== "MemberExpression") return null;
  const obj = unwrap(n.object as BabelNode);
  if (obj.type !== "Identifier") return null;
  const key = keyName(n.property as BabelNode, n.computed) ?? (n.computed ? staticString(n.property as BabelNode) : null);
  return key === null ? null : { name: obj.name, key, object: obj, property: n.property as BabelNode };
}

export interface FileIndex {
  facts: FileFacts;
  parentOf(node: BabelNode): BabelNode | null;
  astOf(node: BabelNode): BabelFile | null;
  /** The binding visible at `from` for `name`, or null for an unbound (global) name. */
  lookup(name: string, from: BabelNode): Binding | null;
  exports: ReadonlyMap<string, ExportEntry>;
  starSources: readonly string[];
  /** `module.exports = <expr>`, if any (the last one). */
  cjsWhole: { ast: BabelFile; node: BabelNode } | null;
  /**
   * Names written again after their declaration, file-wide, in every form the language has: plain and compound
   * assignment, update, a destructuring assignment (array and object patterns, defaults, rest), a `for...in` or
   * `for...of` target.
   */
  reassigned: ReadonlySet<string>;
  /**
   * Names whose members are assigned (also as a destructuring or loop target), updated or deleted, or passed first to
   * Object.assign, file-wide.
   */
  mutated: ReadonlySet<string>;
  /**
   * The mutated names whose changed keys cannot be named: passed first to Object.assign or
   * Object.defineProperty(ies), written through a member that is not a direct key (`x[k] = ...`,
   * `x.a.b = ...`), or updated (`x.k++`). Any of their properties may hold another value (run 1 defect: a declared `""`
   * folded as fixed although Object.assign replaced it).
   */
  wholeMutated: ReadonlySet<string>;
  /**
   * Every direct member write `x.k = ...` / `x["k"] = ...` and `delete x.k` of a plain name, by
   * that name, in walk order. `object` is the name's identifier node (for its binding), `property`
   * the key node, `node` the whole assignment or delete expression.
   */
  memberWrites: ReadonlyMap<string, readonly MemberWrite[]>;
  /**
   * The calls (call, optional call, `new`) and JSX elements under one tree's program, in the order
   * walk(ast.program) visits them, or null for a tree not in this file (the init finder reads
   * these, so it need not walk the tree again).
   */
  callsAndElements(ast: BabelFile): readonly BabelNode[] | null;
  /**
   * Whether the value a variable binding holds may be changed where this file does not show it: the binding is
   * exported, or a reference to it is used other than as the object of a member that is only read (a call
   * argument, a method call, a copy to another name, a return, a property value, a loop over it, a write).
   */
  escapes(b: Binding): boolean;
}

const SCOPE_TYPES: ReadonlySet<string> = new Set([
  "Program",
  "BlockStatement",
  "StaticBlock",
  "ForStatement",
  "ForInStatement",
  "ForOfStatement",
  "CatchClause",
  "SwitchStatement",
  "ClassExpression",
  "FunctionDeclaration",
  "FunctionExpression",
  "ArrowFunctionExpression",
  "ObjectMethod",
  "ClassMethod",
  "ClassPrivateMethod",
]);

/** `require("x")`, `require("x").y`, `await import("x")`: the source and the imported name. */
export function requireSource(init: BabelNode): { source: string; imported: string } | null {
  let n = unwrap(init);
  let imported = "*";
  if ((n.type === "MemberExpression" || n.type === "OptionalMemberExpression") && !n.computed && n.property.type === "Identifier") {
    imported = n.property.name;
    n = unwrap(n.object as BabelNode);
  }
  if (n.type === "AwaitExpression" && n.argument) n = unwrap(n.argument as BabelNode);
  if (n.type === "CallExpression" && n.callee.type === "Identifier" && n.callee.name === "require" && n.arguments.length >= 1) {
    const source = staticString(n.arguments[0] as BabelNode);
    return source === null ? null : { source, imported };
  }
  if (n.type === "ImportExpression") {
    const source = staticString(n.source as BabelNode);
    return source === null ? null : { source, imported };
  }
  return null;
}

/** Calls add for every name bound by a pattern, with the steps from the pattern's root. */
export function patternNames(
  pattern: BabelNode,
  add: (name: string, node: BabelNode, steps: PatternStep[], defaultValue: BabelNode | null, rest: boolean) => void,
  steps: PatternStep[] = [],
  defaultValue: BabelNode | null = null,
): void {
  switch (pattern.type) {
    case "Identifier":
      add(pattern.name, pattern, steps, defaultValue, false);
      return;
    case "AssignmentPattern":
      patternNames(pattern.left as BabelNode, add, steps, pattern.right as BabelNode);
      return;
    case "ObjectPattern":
      for (const prop of pattern.properties) {
        if (prop.type === "RestElement") {
          if (prop.argument.type === "Identifier") add(prop.argument.name, prop.argument, steps, null, true);
          continue;
        }
        const key = keyName(prop.key as BabelNode, prop.computed);
        const value = prop.value as BabelNode;
        if (key === null) {
          patternNames(value, (n, node) => add(n, node, steps, null, true));
          continue;
        }
        patternNames(value, add, [...steps, { key }], null);
      }
      return;
    case "ArrayPattern":
      pattern.elements.forEach((el, index) => {
        if (el === null) return;
        if (el.type === "RestElement") {
          patternNames(el.argument as BabelNode, (n, node) => add(n, node, steps, null, true));
          return;
        }
        patternNames(el as BabelNode, add, [...steps, { index }], null);
      });
      return;
    case "RestElement":
      patternNames(pattern.argument as BabelNode, (n, node) => add(n, node, steps, null, true));
      return;
    case "TSParameterProperty":
      patternNames(pattern.parameter as BabelNode, add, steps, defaultValue);
      return;
    default:
      return;
  }
}

function addDeclaration(stmt: BabelNode, into: Map<string, Binding>, kinds: "block" | "hoisted"): void {
  let s = stmt;
  if ((s.type === "ExportNamedDeclaration" || s.type === "ExportDefaultDeclaration") && s.declaration) s = s.declaration as BabelNode;
  if (s.type === "VariableDeclaration") {
    const isVar = s.kind === "var";
    if ((kinds === "hoisted") !== isVar) return;
    if (s.declare) {
      // `declare const x`: the value is set somewhere this file does not show.
      for (const d of s.declarations) patternNames(d.id as BabelNode, (name, node) => into.set(name, { kind: "ambient", name, node }));
      return;
    }
    for (const d of s.declarations) {
      const init = (d.init as BabelNode | null | undefined) ?? null;
      const req = init ? requireSource(init) : null;
      patternNames(d.id as BabelNode, (name, node, steps, defaultValue, rest) => {
        if (rest) into.set(name, { kind: "other", name, node });
        else if (req && steps.length <= 1 && defaultValue === null) {
          const first = steps[0];
          if (first === undefined) into.set(name, { kind: "import", name, source: req.source, imported: req.imported, node });
          else if ("key" in first && req.imported === "*") into.set(name, { kind: "import", name, source: req.source, imported: first.key, node });
          else into.set(name, { kind: "var", declKind: s.kind, name, init, steps, defaultValue, node });
        } else into.set(name, { kind: "var", declKind: s.kind, name, init, steps, defaultValue, node });
      });
    }
    return;
  }
  if (kinds === "hoisted") return;
  if (s.type === "FunctionDeclaration" && s.id) into.set(s.id.name, { kind: "function", name: s.id.name, node: s });
  else if (s.type === "ClassDeclaration" && s.id) into.set(s.id.name, { kind: "class", name: s.id.name, node: s });
  else if (s.type === "ImportDeclaration" && s.importKind !== "type" && s.importKind !== "typeof") {
    const source = s.source.value;
    for (const sp of s.specifiers) {
      if (sp.type === "ImportSpecifier" && (sp.importKind === "type" || sp.importKind === "typeof")) continue;
      const imported =
        sp.type === "ImportDefaultSpecifier"
          ? "default"
          : sp.type === "ImportNamespaceSpecifier"
            ? "*"
            : sp.imported.type === "Identifier"
              ? sp.imported.name
              : sp.imported.value;
      into.set(sp.local.name, { kind: "import", name: sp.local.name, source, imported, node: sp });
    }
  } else if (s.type === "TSEnumDeclaration") into.set(s.id.name, { kind: "other", name: s.id.name, node: s });
}

/** var declarations anywhere in a function body or program, not entering nested functions or classes. */
function collectHoisted(body: BabelNode, into: Map<string, Binding>): void {
  const visit = (node: BabelNode): void => {
    if (node.type === "VariableDeclaration") {
      addDeclaration(node, into, "hoisted");
      return;
    }
    if (isFunctionNode(node) || node.type === "ClassDeclaration" || node.type === "ClassExpression") return;
    if (node.type.endsWith("Expression") && node.type !== "SequenceExpression") return;
    forEachChild(node, visit);
  };
  forEachChild(body, visit);
}

function statementsOf(node: BabelNode): readonly BabelNode[] {
  if (node.type === "Program" || node.type === "BlockStatement" || node.type === "StaticBlock") return node.body as BabelNode[];
  if (node.type === "SwitchStatement") return node.cases.flatMap((c) => c.consequent as BabelNode[]);
  return [];
}

function scopeDeclarations(scope: BabelNode): Map<string, Binding> {
  const out = new Map<string, Binding>();
  const t = scope.type;
  if (t === "Program") {
    collectHoisted(scope, out);
    for (const s of statementsOf(scope)) addDeclaration(s, out, "block");
  } else if (t === "BlockStatement" || t === "StaticBlock" || t === "SwitchStatement") {
    for (const s of statementsOf(scope)) addDeclaration(s, out, "block");
  } else if (t === "ForStatement" || t === "ForInStatement" || t === "ForOfStatement") {
    const decl = (t === "ForStatement" ? scope.init : scope.left) as BabelNode | null;
    if (decl && decl.type === "VariableDeclaration" && decl.kind !== "var") {
      for (const d of decl.declarations) patternNames(d.id as BabelNode, (name, node) => out.set(name, { kind: "other", name, node }));
    }
  } else if (t === "CatchClause") {
    if (scope.param) patternNames(scope.param as BabelNode, (name, node) => out.set(name, { kind: "other", name, node }));
  } else if (t === "ClassExpression") {
    if (scope.id) out.set(scope.id.name, { kind: "class", name: scope.id.name, node: scope });
  } else if (isFunctionNode(scope)) {
    const fn = scope as BabelNode & { params: BabelNode[]; body: BabelNode; id?: { name: string } | null };
    if (scope.type === "FunctionExpression" && fn.id) out.set(fn.id.name, { kind: "function", name: fn.id.name, node: scope });
    if (fn.body.type === "BlockStatement") collectHoisted(fn.body, out);
    for (const p of fn.params) patternNames(p, (name, node) => out.set(name, { kind: "param", name, node }));
  }
  return out;
}

/**
 * `import("pkg").then((ns) => ...)` or `.then(({ init }) => ...)`: the module source when `fn` is the
 * first argument of a `.then` called on a dynamic import of a static string, else null.
 */
function importThenSource(fn: BabelNode, parents: ReadonlyMap<BabelNode, BabelNode>): string | null {
  const call = parents.get(fn);
  if (call === undefined || (call.type !== "CallExpression" && call.type !== "OptionalCallExpression") || call.arguments[0] !== fn) return null;
  const callee = unwrap(call.callee as BabelNode);
  if ((callee.type !== "MemberExpression" && callee.type !== "OptionalMemberExpression") || keyName(callee.property as BabelNode, callee.computed) !== "then") return null;
  const target = unwrap(callee.object as BabelNode);
  if (target.type === "ImportExpression") return staticString(target.source as BabelNode);
  if (target.type === "CallExpression" && (target.callee as BabelNode).type === "Import" && target.arguments[0]) return staticString(target.arguments[0] as BabelNode);
  return null;
}

/** The first parameter of a `.then` callback on a dynamic import binds the module namespace (or its named exports). */
function bindImportParam(fn: BabelNode, source: string, into: Map<string, Binding>): void {
  const param = (fn as unknown as { params: BabelNode[] }).params[0];
  if (param === undefined) return;
  if (param.type === "Identifier") {
    into.set(param.name, { kind: "import", name: param.name, source, imported: "*", node: param });
    return;
  }
  if (param.type !== "ObjectPattern") return;
  for (const prop of param.properties) {
    if (prop.type !== "ObjectProperty" || prop.computed) continue;
    const key = keyName(prop.key as BabelNode, false);
    const value = prop.value as BabelNode;
    if (key === null || value.type !== "Identifier") continue;
    into.set(value.name, { kind: "import", name: value.name, source, imported: key, node: value });
  }
}

function rootName(node: BabelNode): string | null {
  let n = unwrap(node);
  while (n.type === "MemberExpression" || n.type === "OptionalMemberExpression") n = unwrap(n.object as BabelNode);
  return n.type === "Identifier" ? n.name : null;
}

/** Calls `visit` for every target a destructuring or loop pattern writes: a name or a member. */
function patternTargets(pattern: BabelNode, visit: (target: BabelNode) => void): void {
  const n = unwrap(pattern);
  switch (n.type) {
    case "Identifier":
    case "MemberExpression":
    case "OptionalMemberExpression":
      visit(n);
      return;
    case "AssignmentPattern":
      patternTargets(n.left as BabelNode, visit);
      return;
    case "RestElement":
      patternTargets(n.argument as BabelNode, visit);
      return;
    case "ObjectPattern":
      for (const prop of n.properties) patternTargets((prop.type === "RestElement" ? prop.argument : prop.value) as BabelNode, visit);
      return;
    case "ArrayPattern":
      for (const el of n.elements) if (el !== null) patternTargets(el as BabelNode, visit);
      return;
    default:
      return;
  }
}

/** Expression wrappers a value passes through unchanged (parentheses and TypeScript's). */
const WRAPPERS: ReadonlySet<string> = new Set(["ParenthesizedExpression", "TSAsExpression", "TSSatisfiesExpression", "TSNonNullExpression", "TSTypeAssertion"]);
/** Type-only syntax: a name written there is no reference at run time. */
const TYPE_ONLY: ReadonlySet<string> = new Set(["TSTypeAnnotation", "TSTypeQuery", "TSTypeReference", "TSTypeAliasDeclaration", "TSInterfaceDeclaration", "TSTypeParameterInstantiation", "TSQualifiedName"]);

/**
 * Whether the value of `node` (read at its position under `parentOf`) is only consumed there: a test, an operand
 * of a unary (not `delete`) or binary operator, a part of a template, a discarded statement, or an operand of a
 * logical, conditional or sequence expression whose own value is only consumed.
 */
function onlyConsumed(node: BabelNode, parentOf: (n: BabelNode) => BabelNode | null): boolean {
  let n = node;
  let p = parentOf(n);
  while (p !== null && WRAPPERS.has(p.type)) {
    n = p;
    p = parentOf(n);
  }
  if (p === null) return false;
  switch (p.type) {
    case "IfStatement":
    case "WhileStatement":
    case "DoWhileStatement":
    case "ForStatement":
      return (p as { test?: BabelNode | null }).test === n;
    case "SwitchStatement":
      return p.discriminant === n;
    case "SwitchCase":
      return p.test === n;
    case "UnaryExpression":
      return p.operator !== "delete";
    case "BinaryExpression":
    case "TemplateLiteral":
    case "ExpressionStatement":
      return true;
    case "ConditionalExpression":
      return p.test === n || onlyConsumed(p, parentOf);
    case "LogicalExpression":
      return onlyConsumed(p, parentOf);
    case "SequenceExpression":
      return p.expressions[p.expressions.length - 1] !== n || onlyConsumed(p, parentOf);
    default:
      return false;
  }
}

export function buildFileIndex(facts: FileFacts): FileIndex {
  // Every node of the file is a key here, and the file's syntax trees keep every node alive for as
  // long as the index lives, so plain maps hold nothing a weak map would let go; they cost the
  // collector far less. A file of one syntax tree needs no node-to-tree map: a node is in that tree
  // exactly when the walk gave it a parent or it is the tree itself.
  const parents = new Map<BabelNode, BabelNode>();
  const single = facts.asts.length === 1 ? (facts.asts[0] as { ast: BabelFile }).ast : null;
  const astOfNode = new Map<BabelNode, BabelFile>();
  const astOf = (node: BabelNode): BabelFile | null => {
    if (single !== null) return node === single || parents.has(node) ? single : null;
    return astOfNode.get(node) ?? null;
  };
  const scopes = new WeakMap<BabelNode, Map<string, Binding>>();
  const calls = new Map<BabelFile, BabelNode[]>();
  const exports = new Map<string, ExportEntry>();
  const starSources: string[] = [];
  let cjsWhole: FileIndex["cjsWhole"] = null;
  const reassigned = new Set<string>();
  const mutated = new Set<string>();
  const wholeMutated = new Set<string>();
  const memberWrites = new Map<string, MemberWrite[]>();
  const addWrite = (kind: MemberWrite["kind"], target: BabelNode, node: BabelNode): void => {
    const m = directMember(target);
    if (m === null) return;
    const list = memberWrites.get(m.name) ?? [];
    list.push({ kind, key: m.key, object: m.object, property: m.property, node });
    memberWrites.set(m.name, list);
  };
  // A destructuring or loop target: a name is written again, a member is set.
  const patternWrite = (pattern: BabelNode, node: BabelNode): void =>
    patternTargets(pattern, (t) => {
      if (t.type === "Identifier") {
        reassigned.add(t.name);
        return;
      }
      const r = rootName(t);
      if (r === null) return;
      mutated.add(r);
      if (directMember(t) === null) wholeMutated.add(r);
      addWrite("set", t, node);
    });

  for (const { ast } of facts.asts) {
    const listed: BabelNode[] = [];
    calls.set(ast, listed);
    walk(ast, (node, ancestors) => {
      if (single === null) astOfNode.set(node, ast);
      const parent = ancestors[ancestors.length - 1];
      if (parent) parents.set(node, parent);
      // Under the program, this walk visits in walk(ast.program)'s order (the program is a child of the tree).
      const t = node.type;
      if ((t === "CallExpression" || t === "OptionalCallExpression" || t === "NewExpression" || t === "JSXElement") && ancestors[1] === ast.program) listed.push(node);
      if (node.type === "AssignmentExpression") {
        const left = unwrap(node.left as BabelNode);
        if (left.type === "Identifier") reassigned.add(left.name);
        else if (left.type === "ArrayPattern" || left.type === "ObjectPattern") patternWrite(left, node);
        else {
          const r = rootName(left);
          if (r !== null) mutated.add(r);
          if (r !== null && directMember(left) === null) wholeMutated.add(r);
          if (node.operator === "=") addWrite("set", left, node);
          if (isModuleExports(left)) cjsWhole = { ast, node: node.right as BabelNode };
          const cjsName = cjsExportName(left);
          if (cjsName !== null) exports.set(cjsName, { kind: "expr", ast, node: node.right as BabelNode });
        }
      } else if ((node.type === "ForInStatement" || node.type === "ForOfStatement") && node.left.type !== "VariableDeclaration") {
        patternWrite(node.left as BabelNode, node);
      } else if (node.type === "UpdateExpression") {
        const arg = unwrap(node.argument as BabelNode);
        if (arg.type === "Identifier") reassigned.add(arg.name);
        else {
          // `x.k++` writes no value the resolver reads: a whole change (any key may differ).
          const r = rootName(arg);
          if (r !== null) mutated.add(r);
          if (r !== null) wholeMutated.add(r);
        }
      } else if (node.type === "UnaryExpression" && node.operator === "delete") {
        const r = rootName(node.argument as BabelNode);
        if (r !== null) mutated.add(r);
        addWrite("delete", node.argument as BabelNode, node);
      } else if (node.type === "CallExpression") {
        const c = unwrap(node.callee as BabelNode);
        if (
          c.type === "MemberExpression" &&
          c.object.type === "Identifier" &&
          c.object.name === "Object" &&
          c.property.type === "Identifier" &&
          (c.property.name === "assign" || c.property.name === "defineProperty" || c.property.name === "defineProperties")
        ) {
          const first = node.arguments[0];
          if (first && first.type !== "SpreadElement" && first.type !== "ArgumentPlaceholder") {
            const r = rootName(first as BabelNode);
            if (r !== null) mutated.add(r);
            if (r !== null) wholeMutated.add(r);
          }
        }
      }
    });
    for (const stmt of ast.program.body as BabelNode[]) {
      if (stmt.type === "ExportNamedDeclaration") {
        const source = stmt.source?.value ?? null;
        if (stmt.declaration) {
          const d = stmt.declaration as BabelNode;
          if (d.type === "VariableDeclaration") {
            for (const decl of d.declarations) {
              patternNames(decl.id as BabelNode, (name, node) => exports.set(name, { kind: "local", localName: name, ast, node }));
            }
          } else if ((d.type === "FunctionDeclaration" || d.type === "ClassDeclaration") && d.id) {
            exports.set(d.id.name, { kind: "local", localName: d.id.name, ast, node: d });
          }
        }
        for (const sp of stmt.specifiers) {
          const exported = sp.exported.type === "Identifier" ? sp.exported.name : sp.exported.value;
          if (sp.type === "ExportNamespaceSpecifier") {
            if (source !== null) exports.set(exported, { kind: "reexport", source, imported: "*", node: sp });
          } else if (sp.type === "ExportDefaultSpecifier") {
            if (source !== null) exports.set(exported, { kind: "reexport", source, imported: "default", node: sp });
          } else {
            const local = sp.local.type === "Identifier" ? sp.local.name : sp.local.value;
            if (source !== null) exports.set(exported, { kind: "reexport", source, imported: local, node: sp });
            else exports.set(exported, { kind: "local", localName: local, ast, node: sp });
          }
        }
      } else if (stmt.type === "ExportAllDeclaration") {
        starSources.push(stmt.source.value);
      } else if (stmt.type === "ExportDefaultDeclaration") {
        const d = stmt.declaration as BabelNode;
        if ((d.type === "FunctionDeclaration" || d.type === "ClassDeclaration") && d.id) {
          exports.set("default", { kind: "local", localName: d.id.name, ast, node: d });
        } else exports.set("default", { kind: "expr", ast, node: d });
      } else if (stmt.type === "TSExportAssignment") {
        cjsWhole = { ast, node: stmt.expression as BabelNode };
      }
    }
  }

  const declsOf = (scope: BabelNode): Map<string, Binding> => {
    let m = scopes.get(scope);
    if (!m) {
      m = scopeDeclarations(scope);
      const source = isFunctionNode(scope) ? importThenSource(scope, parents) : null;
      if (source !== null) bindImportParam(scope, source, m);
      scopes.set(scope, m);
    }
    return m;
  };

  const parentOf = (node: BabelNode): BabelNode | null => parents.get(node) ?? null;
  let references: Map<string, BabelNode[]> | null = null;
  const escaping = new Map<BabelNode, boolean>();
  const lookup = (name: string, from: BabelNode): Binding | null => {
    let n: BabelNode | undefined = from;
    const own = astOf(from);
    while (n) {
      if (SCOPE_TYPES.has(n.type)) {
        const b = declsOf(n).get(name);
        if (b) return b;
      }
      n = parents.get(n);
    }
    // Other script blocks of the same file share program-level names (HTML scripts, Vue).
    for (const { ast } of facts.asts) {
      if (ast === own) continue;
      const b = declsOf(ast.program).get(name);
      if (b) return b;
    }
    return null;
  };
  const escapes = (b: Binding): boolean => {
    const known = escaping.get(b.node);
    if (known !== undefined) return known;
    let out = false;
    // Exported where it is declared (`export const x = ...`): another module may write its members.
    for (let p = parentOf(b.node); p !== null && !out; p = parentOf(p)) if (p.type === "ExportNamedDeclaration" || p.type === "ExportDefaultDeclaration") out = true;
    if (!out) {
      if (references === null) {
        const found = new Map<string, BabelNode[]>();
        for (const { ast } of facts.asts) {
          walk(ast, (node, ancestors) => {
            if (node.type !== "Identifier") return;
            if (ancestors.some((a) => TYPE_ONLY.has(a.type))) return;
            const parent = ancestors[ancestors.length - 1];
            if (parent !== undefined) {
              const t = parent.type;
              if ((t === "MemberExpression" || t === "OptionalMemberExpression") && parent.property === node && !parent.computed) return;
              if ((t === "ObjectProperty" || t === "ObjectMethod" || t === "ClassProperty" || t === "ClassMethod" || t === "ClassPrivateProperty") && (parent as { key?: BabelNode }).key === node && !(parent as { computed?: boolean }).computed) return;
              if (t === "LabeledStatement" || t === "BreakStatement" || t === "ContinueStatement") return;
              if (t === "ExportSpecifier" && parent.exported === node && parent.local !== node) return;
            }
            const list = found.get(node.name) ?? [];
            list.push(node);
            found.set(node.name, list);
          });
        }
        references = found;
      }
      for (const id of references.get(b.name) ?? []) {
        if (id === b.node || lookup(b.name, id) !== b) continue;
        // The member chain the reference starts: `x.a.b` is read only where its outermost member is only consumed.
        let top = id;
        for (let p = parentOf(top); p !== null && (p.type === "MemberExpression" || p.type === "OptionalMemberExpression") && p.object === top; p = parentOf(top)) top = p;
        if (top === id ? !onlyConsumed(id, parentOf) : !onlyConsumed(top, parentOf)) {
          out = true;
          break;
        }
      }
    }
    escaping.set(b.node, out);
    return out;
  };

  return {
    facts,
    parentOf,
    astOf,
    lookup,
    exports,
    starSources,
    get cjsWhole() {
      return cjsWhole;
    },
    reassigned,
    mutated,
    wholeMutated,
    memberWrites,
    callsAndElements: (ast) => calls.get(ast) ?? null,
    escapes,
  };
}

export function isModuleExports(node: BabelNode): boolean {
  return (
    node.type === "MemberExpression" &&
    node.object.type === "Identifier" &&
    node.object.name === "module" &&
    keyName(node.property as BabelNode, node.computed) === "exports"
  );
}

/** `exports.X` or `module.exports.X`: X. */
export function cjsExportName(node: BabelNode): string | null {
  if (node.type !== "MemberExpression") return null;
  const name = keyName(node.property as BabelNode, node.computed);
  if (name === null) return null;
  const obj = node.object as BabelNode;
  if (obj.type === "Identifier" && obj.name === "exports") return name;
  if (isModuleExports(obj)) return name;
  return null;
}
