// SH-001's written forms beyond `X ?? "<key>"` / `X || "<key>"` (U-ENVHELPER): a literal that is
// the default of an environment value written another way (U2-ZODDEFAULT). Both forms mean "the
// environment, else this literal":
//
// - schema: the `.default(<literal>)` of a field in a schema object (zod and the like:
//   `z.object({ KEY: z.string().default("<key>") })`, a wrapper call or chained calls around the
//   field allowed). The environment is shown when the schema is visibly parsed from it: a
//   `.parse(process.env)` / `.safeParse(...)` on the schema chain or on the variable that holds it in
//   the same file, or a `runtimeEnv: process.env` beside the schema's object (an env-creation call).
//   A schema visibly parsed only from something else is no environment default at all.
// - helper: argument 1 of a call whose argument 0 is an environment variable name
//   (`getEnvVariable("KEY", "<key>")`), or of a same-file function whose body reads the environment.
//   The environment is shown when the helper's body reads it: in this file, or in the module an
//   import names (settled by the pipeline, which can read that module; `settleHelperDefaults`).
//
// Not shown means SH-001 reports at "unresolved", never nothing (a gate lowers, it never hides).

import type { Node as BabelNode } from "@babel/types";
import type { FileFacts, KeyStringFact, RelPath } from "../types.ts";
import { envObject, envRead, keyName, staticString, unwrap, walk } from "./ast.ts";

export type EnvDefault = NonNullable<KeyStringFact["defaultOf"]>;

const PARSE_METHODS: ReadonlySet<string> = new Set(["parse", "safeParse", "parseAsync", "safeParseAsync", "spa", "validateSync", "validate", "cast"]);
const RUNTIME_ENV_KEYS: ReadonlySet<string> = new Set(["runtimeEnv", "experimental__runtimeEnv", "runtimeEnvStrict"]);
/** An environment variable name as code writes it: `NEXT_PUBLIC_KEY`, `DSN`. */
const ENV_NAME = /^[A-Z][A-Z0-9_]{2,}$/;
const MAX_CLIMB = 12;
const MAX_HOPS = 4;

type Fn = BabelNode & { body: BabelNode };

interface ProgramIndex {
  /** Per variable name, how each visible parse of it reads: from the environment or from something else. */
  parses: Map<string, ("env" | "other")[]>;
  /** Functions declared at any depth under a name (declaration, or a variable holding a function). */
  functions: Map<string, Fn>;
  /** Import bindings: local name to the module and the imported name. */
  imports: Map<string, { source: string; imported: string }>;
  /** Exported names to the local name they export (`export function f`, `export { f as g }`, `export default f`). */
  exports: Map<string, string>;
  /** Re-exports: `export { a as b } from "m"` (b -> m, a) and `export * from "m"` (under "*"). */
  reexports: { name: string; source: string; imported: string }[];
}

const INDEX = new WeakMap<BabelNode, ProgramIndex>();

const isFunction = (n: BabelNode | null | undefined): n is Fn =>
  n != null && (n.type === "FunctionDeclaration" || n.type === "FunctionExpression" || n.type === "ArrowFunctionExpression");

function memberName(n: BabelNode): string | null {
  if (n.type !== "MemberExpression" && n.type !== "OptionalMemberExpression") return null;
  return keyName(n.property as BabelNode, n.computed);
}

/** How a parse argument reads: the environment object or one of its variables, else something else. */
function parseSource(arg: BabelNode | undefined): "env" | "other" {
  if (arg === undefined) return "other";
  const a = unwrap(arg);
  if (envObject(a) !== null || envRead(a) !== null) return "env";
  // `{ ...process.env, X: ... }`
  if (a.type === "ObjectExpression" && a.properties.some((p) => p.type === "SpreadElement" && envObject(p.argument as BabelNode) !== null)) return "env";
  return "other";
}

function programIndex(program: BabelNode): ProgramIndex {
  const hit = INDEX.get(program);
  if (hit !== undefined) return hit;
  const idx: ProgramIndex = { parses: new Map(), functions: new Map(), imports: new Map(), exports: new Map(), reexports: [] };
  walk(program, (node, ancestors) => {
    const parent = ancestors[ancestors.length - 1];
    if (node.type === "CallExpression" || node.type === "OptionalCallExpression") {
      const callee = unwrap(node.callee as BabelNode);
      const method = memberName(callee);
      if (method !== null && PARSE_METHODS.has(method)) {
        const object = unwrap((callee as BabelNode & { object: BabelNode }).object);
        if (object.type === "Identifier") {
          const list = idx.parses.get(object.name) ?? [];
          list.push(parseSource(node.arguments[0] as BabelNode | undefined));
          idx.parses.set(object.name, list);
        }
      }
      if (callee.type === "Identifier" && callee.name === "require" && parent?.type === "VariableDeclarator" && parent.id.type === "ObjectPattern") {
        const source = staticString(node.arguments[0] as BabelNode);
        if (source !== null) {
          for (const p of parent.id.properties) {
            if (p.type !== "ObjectProperty" || p.value.type !== "Identifier") continue;
            const imported = keyName(p.key as BabelNode, p.computed);
            if (imported !== null) idx.imports.set(p.value.name, { source, imported });
          }
        }
      }
    } else if (node.type === "FunctionDeclaration" && node.id) {
      if (!idx.functions.has(node.id.name)) idx.functions.set(node.id.name, node as Fn);
    } else if (node.type === "VariableDeclarator" && node.id.type === "Identifier" && isFunction(node.init ? unwrap(node.init as BabelNode) : null)) {
      if (!idx.functions.has(node.id.name)) idx.functions.set(node.id.name, unwrap(node.init as BabelNode) as Fn);
    } else if (node.type === "ImportDeclaration") {
      if (node.importKind === "type" || node.importKind === "typeof") return false;
      for (const sp of node.specifiers) {
        const imported =
          sp.type === "ImportDefaultSpecifier" ? "default" : sp.type === "ImportNamespaceSpecifier" ? "*" : sp.imported.type === "Identifier" ? sp.imported.name : sp.imported.value;
        idx.imports.set(sp.local.name, { source: node.source.value, imported });
      }
      return false;
    } else if (node.type === "ExportNamedDeclaration") {
      if (node.exportKind === "type") return false;
      const d = node.declaration as BabelNode | null | undefined;
      if (d?.type === "FunctionDeclaration" && d.id) idx.exports.set(d.id.name, d.id.name);
      if (d?.type === "VariableDeclaration") for (const v of d.declarations) if (v.id.type === "Identifier") idx.exports.set(v.id.name, v.id.name);
      for (const sp of node.specifiers) {
        if (sp.type !== "ExportSpecifier") continue;
        const exported = sp.exported.type === "Identifier" ? sp.exported.name : sp.exported.value;
        const local = sp.local.type === "Identifier" ? sp.local.name : sp.local.value;
        if (node.source) idx.reexports.push({ name: exported, source: node.source.value, imported: local });
        else idx.exports.set(exported, local);
      }
    } else if (node.type === "ExportAllDeclaration") {
      if (node.exportKind !== "type") idx.reexports.push({ name: "*", source: node.source.value, imported: "*" });
      return false;
    } else if (node.type === "ExportDefaultDeclaration") {
      const d = node.declaration as BabelNode;
      if (d.type === "FunctionDeclaration") {
        if (d.id) idx.exports.set("default", d.id.name);
        else idx.functions.set("\0default", d as Fn);
        if (!d.id) idx.exports.set("default", "\0default");
      } else if (d.type === "Identifier") idx.exports.set("default", d.name);
      else if (isFunction(unwrap(d))) {
        idx.functions.set("\0default", unwrap(d) as Fn);
        idx.exports.set("default", "\0default");
      }
    }
    return undefined;
  });
  INDEX.set(program, idx);
  return idx;
}

/**
 * Whether a function's body reads the environment (`process.env`, `import.meta.env` in any form),
 * directly or through functions of the same file it calls.
 */
function readsEnv(fn: Fn, idx: ProgramIndex, seen: Set<BabelNode> = new Set()): boolean {
  if (seen.has(fn)) return false;
  seen.add(fn);
  let found = false;
  const calls: string[] = [];
  walk(fn.body, (node) => {
    if (found) return false;
    if (envObject(node) !== null) {
      found = true;
      return false;
    }
    if (node.type === "CallExpression" || node.type === "OptionalCallExpression") {
      const callee = unwrap(node.callee as BabelNode);
      if (callee.type === "Identifier") calls.push(callee.name);
    }
    return undefined;
  });
  if (found) return true;
  for (const name of calls) {
    const next = idx.functions.get(name);
    if (next !== undefined && readsEnv(next, idx, seen)) return true;
  }
  return false;
}

/** The schema field around a `.default(<literal>)` call: its name and the object that holds it. */
function fieldOf(start: number, ancestors: readonly BabelNode[]): { name: string | null; object: number } | null {
  let cur = ancestors[start] as BabelNode;
  let j = start;
  for (let step = 0; step < MAX_CLIMB && j > 0; step++) {
    const p = ancestors[j - 1] as BabelNode;
    if (unwrap(p) !== p && (p as BabelNode & { expression?: BabelNode }).expression === cur) {
      cur = p;
      j -= 1;
      continue;
    }
    // A chained call after the default: `.default("x").optional()`.
    const g = ancestors[j - 2];
    if ((p.type === "MemberExpression" || p.type === "OptionalMemberExpression") && p.object === cur && g && (g.type === "CallExpression" || g.type === "OptionalCallExpression") && g.callee === p) {
      cur = g;
      j -= 2;
      continue;
    }
    // A wrapper call around the field's schema: `wrap(z.string().default("x"))`.
    if ((p.type === "CallExpression" || p.type === "OptionalCallExpression") && (p.arguments as BabelNode[]).includes(cur)) {
      cur = p;
      j -= 1;
      continue;
    }
    if (p.type === "ObjectProperty" && p.value === cur && ancestors[j - 2]?.type === "ObjectExpression") {
      return { name: keyName(p.key as BabelNode, p.computed), object: j - 2 };
    }
    return null;
  }
  return null;
}

/** How the schema built around the object at `at` is parsed: "env", "other", or null when no parse is visible. */
function schemaParse(at: number, fieldName: string | null, ancestors: readonly BabelNode[], idx: ProgramIndex): "env" | "other" | null {
  const object = ancestors[at] as BabelNode;
  const p = ancestors[at - 1];
  // An env-creation call: `createEnv({ server: { ... }, runtimeEnv: process.env })`.
  const outer = ancestors[at - 2];
  if (p?.type === "ObjectProperty" && p.value === object && outer?.type === "ObjectExpression") {
    for (const q of outer.properties) {
      if (q.type !== "ObjectProperty") continue;
      const k = keyName(q.key as BabelNode, q.computed);
      if (k === null || !RUNTIME_ENV_KEYS.has(k)) continue;
      const v = unwrap(q.value as BabelNode);
      if (parseSource(v) === "env") return "env";
      if (v.type === "ObjectExpression" && fieldName !== null) {
        const own = v.properties.find((r) => r.type === "ObjectProperty" && keyName(r.key as BabelNode, r.computed) === fieldName);
        if (own?.type === "ObjectProperty" && envRead(own.value as BabelNode) !== null) return "env";
      }
      return null;
    }
    return null;
  }
  if (!p || (p.type !== "CallExpression" && p.type !== "OptionalCallExpression") || !(p.arguments as BabelNode[]).includes(object)) return null;
  // Climb the schema's chain: `z.object({...}).refine(...).transform(...)`, a parse on it decides.
  let cur: BabelNode = p;
  let j = at - 1;
  for (let step = 0; step < MAX_CLIMB; step++) {
    const m = ancestors[j - 1];
    const g = ancestors[j - 2];
    if (m && unwrap(m) !== m && (m as BabelNode & { expression?: BabelNode }).expression === cur) {
      cur = m;
      j -= 1;
      continue;
    }
    if (m && (m.type === "MemberExpression" || m.type === "OptionalMemberExpression") && m.object === cur && g && (g.type === "CallExpression" || g.type === "OptionalCallExpression") && g.callee === m) {
      const method = memberName(m);
      if (method !== null && PARSE_METHODS.has(method)) return parseSource(g.arguments[0] as BabelNode | undefined);
      cur = g;
      j -= 2;
      continue;
    }
    break;
  }
  const decl = ancestors[j - 1];
  if (decl?.type === "VariableDeclarator" && decl.init === cur && decl.id.type === "Identifier") {
    const uses = idx.parses.get(decl.id.name) ?? [];
    if (uses.includes("env")) return "env";
    if (uses.length > 0) return "other";
  }
  return null;
}

/**
 * The environment default a key-shaped string literal is, or null. `ancestors` as the walk gives them
 * (the program first); the literal's own wrappers (`"x" as string`) are skipped by the caller's index.
 */
export function envDefaultOf(node: BabelNode, ancestors: readonly BabelNode[]): EnvDefault | null {
  let child: BabelNode = node;
  let i = ancestors.length - 1;
  while (i >= 0 && unwrap(ancestors[i] as BabelNode) !== ancestors[i]) {
    child = ancestors[i] as BabelNode;
    i--;
  }
  const call = ancestors[i];
  const program = ancestors[0];
  if (!call || !program || (call.type !== "CallExpression" && call.type !== "OptionalCallExpression")) return null;
  const args = call.arguments as BabelNode[];
  const callee = unwrap(call.callee as BabelNode);
  // schema: `<schema>.default(<literal>)`
  if (args[0] === child && memberName(callee) === "default") {
    const field = fieldOf(i, ancestors);
    if (field === null) return null;
    const parse = schemaParse(field.object, field.name, ancestors, programIndex(program));
    if (parse === "other") return null;
    return { kind: "schema", name: field.name, envShown: parse === "env" };
  }
  // helper: `<helper>("<NAME>", <literal>)`
  if (args[1] !== child) return null;
  const first = args[0] === undefined ? null : staticString(args[0]);
  const name = first !== null && ENV_NAME.test(first) ? first : null;
  const idx = programIndex(program);
  if (callee.type === "Identifier") {
    const fn = idx.functions.get(callee.name);
    if (fn !== undefined) {
      if (readsEnv(fn, idx)) return { kind: "helper", name, envShown: true };
      return name === null ? null : { kind: "helper", name, envShown: false };
    }
    const imp = idx.imports.get(callee.name);
    if (imp !== undefined && name !== null) return { kind: "helper", name, envShown: false, helperImport: { source: imp.source, imported: imp.imported } };
  }
  return name === null ? null : { kind: "helper", name, envShown: false };
}

/**
 * Whether the module exports, under `name`, a function whose body reads the environment; follows
 * re-exports up to a few modules. `open` gives a module's facts (null when it cannot be read) and
 * `resolve` the file an import names.
 */
function exportReadsEnv(file: RelPath, name: string, open: (file: RelPath) => FileFacts | null, resolve: (from: RelPath, source: string) => RelPath | null, hops: number): boolean {
  if (hops > MAX_HOPS) return false;
  const facts = open(file);
  if (facts === null) return false;
  for (const { ast } of facts.asts) {
    const idx = programIndex(ast.program as unknown as BabelNode);
    const local = idx.exports.get(name);
    if (local !== undefined) {
      const fn = idx.functions.get(local);
      if (fn !== undefined) return readsEnv(fn, idx);
      const imp = idx.imports.get(local);
      if (imp !== undefined) {
        const next = resolve(file, imp.source);
        return next !== null && exportReadsEnv(next, imp.imported, open, resolve, hops + 1);
      }
      return false;
    }
    for (const r of idx.reexports) {
      if (r.name !== name && r.name !== "*") continue;
      const next = resolve(file, r.source);
      if (next !== null && exportReadsEnv(next, r.name === "*" ? name : r.imported, open, resolve, hops + 1)) return true;
    }
  }
  return false;
}

/**
 * Settles the helper defaults whose helper is imported: the default shows the environment when the
 * imported module's export reads it. Runs once, after the facts are read and before the rules.
 */
export function settleHelperDefaults(facts: readonly FileFacts[], open: (file: RelPath) => FileFacts | null, resolve: (from: RelPath, source: string) => RelPath | null): void {
  for (const f of facts) {
    for (const k of f.keyStrings) {
      const d = k.defaultOf;
      if (d?.helperImport === undefined) continue;
      const target = resolve(f.file, d.helperImport.source);
      const shown = target !== null && exportReadsEnv(target, d.helperImport.imported, open, resolve, 0);
      k.defaultOf = { kind: d.kind, name: d.name, envShown: shown };
    }
  }
}
