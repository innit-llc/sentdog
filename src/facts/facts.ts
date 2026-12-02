// Stage 5: turn parsed blocks into facts.
//
// Contract:
// - Collects imports (import, require, dynamic import, export-from), environment reads, key-shaped
//   string literals (patterns from KbKey), JSX elements (ElementFact.source "jsx") merged with the
//   markup elements from extract, and vendor snippets inside string literals (listed only).
// - Walks the AST with its own small visitor (no @babel/traverse, to keep the bundle small).
// - All arrays sorted by location (startLine, startColumn).
//
// Choices where the specification is silent:
// - Type-only imports and exports (`import type`, `export type ... from`) are not imports: they do
//   not run.
// - A key pattern whose status is `unverified` is not used, and a pattern that does not compile is
//   skipped. A key that is not public by design is also matched by its prefix with a loose length.
//   Literals longer than KEY_SCAN_LIMIT characters are not scanned for keys.
// - A key whose match ends a literal that is followed by an operand added with `+`, or ends a
//   template literal's part that an expression follows, is marked `continues` (only its start is
//   written).
// - A snippet in a string needs every needle of the knowledge-base snippet shape in one literal.
// - Markup attribute values are scanned for key shapes too (a Loader Script URL carries its key).

import type { Node as BabelNode } from "@babel/types";
import type {
  ElementFact,
  EnvReadFact,
  FileFacts,
  ImportFact,
  KeyStringFact,
  KnowledgeBase,
  ParseOutcome,
  RelPath,
  SourceLocation,
  VendorId,
} from "../types.ts";
import { alwaysClassWords, compareLocations, envObject, envRead, isWrittenConstant, keyName, locOf, registerSource, staticString, unwrap, walk } from "./ast.ts";
import { envDefaultOf, type EnvDefault } from "./env-default.ts";
import { builtScripts, scriptIdsOf, writtenScriptUrl } from "./built-script.ts";
import { isScriptElementName, scriptComponentNames } from "./jsx-script.ts";
import { patternNames, requireSource } from "../resolve/scope.ts";
import { looseSecretKeySource, unanchoredKeySource, usableKeyPattern } from "../kb/lookup.ts";

/** Longest string literal scanned for key shapes (guards regular expressions on huge strings). */
export const KEY_SCAN_LIMIT = 10_000;

export interface KeyPattern {
  vendor: VendorId;
  keyName: string;
  /** Tested on a whole string literal (the pattern's own anchors apply). */
  re: RegExp;
  /** Global and without the pattern's anchors: finds the key inside a line of a deployment file. */
  inLine: RegExp;
}

interface SnippetPattern {
  vendor: VendorId;
  shapeId: string;
  needles: readonly string[];
}

const KEY_CACHE = new WeakMap<KnowledgeBase, KeyPattern[]>();
const SNIPPET_CACHE = new WeakMap<KnowledgeBase, SnippetPattern[]>();

export function keyPatterns(kb: KnowledgeBase): KeyPattern[] {
  let out = KEY_CACHE.get(kb);
  if (!out) {
    out = [];
    for (const v of kb.vendors) {
      for (const k of v.keys) {
        const pattern = usableKeyPattern(k);
        if (pattern === null) continue;
        try {
          // A secret key is also found by its prefix with a loose length (looseSecretKeySource): its
          // length is inferred from examples, and a key of another length is still a secret (SH-003).
          const loose = looseSecretKeySource(k);
          const or = loose === null ? "" : `|(?:${loose.source})`;
          out.push({ vendor: v.vendor, keyName: k.name, re: new RegExp(`(?:${pattern})${or}`), inLine: new RegExp(`(?:${unanchoredKeySource(pattern)})${or}`, "g") });
        } catch {
          // A pattern that does not compile is not used (the KB schema check reports it, group d).
        }
      }
    }
    KEY_CACHE.set(kb, out);
  }
  return out;
}

/** Snippet shapes of the knowledge base, in vendor and shape order. */
export function snippetPatterns(kb: KnowledgeBase): SnippetPattern[] {
  let out = SNIPPET_CACHE.get(kb);
  if (!out) {
    out = [];
    for (const v of kb.vendors) {
      for (const s of v.initShapes) {
        if (s.match?.kind === "snippet" && s.match.needles.length > 0) out.push({ vendor: v.vendor, shapeId: s.id, needles: s.match.needles });
      }
    }
    SNIPPET_CACHE.set(kb, out);
  }
  return out;
}

function byLocation<T extends { location: SourceLocation }>(a: T, b: T): number {
  return compareLocations(a.location, b.location);
}

function str(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function jsxName(node: BabelNode): string {
  if (node.type === "JSXIdentifier") return node.name;
  if (node.type === "JSXMemberExpression") return `${jsxName(node.object as BabelNode)}.${node.property.name}`;
  if (node.type === "JSXNamespacedName") return `${node.namespace.name}:${node.name.name}`;
  return "";
}

/**
 * Where a value written at `node` becomes the fallback of a value the code reads at run time: the
 * `||` / `??` whose right side holds it, or a destructuring default (`ancestors[index]`). The value may
 * sit in an arm of `?:` or in the value arm of `&&`, `||`, `??` inside that right side
 * (`env.X ?? (enabled ? "<key>" : null)`); `conditional` says it was. Null when the value is
 * no such fallback (it is the read value itself, a condition, or anything else).
 */
export function fallbackPosition(node: BabelNode, ancestors: readonly BabelNode[]): { parent: BabelNode; index: number; conditional: boolean } | null {
  let child: BabelNode = node;
  let conditional = false;
  for (let i = ancestors.length - 1; i >= 0; i--) {
    const p = ancestors[i] as BabelNode;
    // Wrappers such as `"x" as string`, `("x")`.
    if (unwrap(p) !== p) {
      child = p;
      continue;
    }
    if (p.type === "LogicalExpression") {
      if ((p.operator === "||" || p.operator === "??") && p.right === child) return isWrittenConstant(p.left as BabelNode) ? null : { parent: p, index: i, conditional };
      if (p.operator === "&&" && p.right === child) conditional = true;
      else if (p.left !== child || p.operator === "&&") return null;
      child = p;
      continue;
    }
    if (p.type === "ConditionalExpression" && p.test !== child) {
      conditional = true;
      child = p;
      continue;
    }
    if (p.type === "AssignmentPattern" && p.right === child) return { parent: p, index: i, conditional };
    return null;
  }
  return null;
}

/**
 * True when the literal is the fallback of a value the code reads at run time: `X || "..."` or
 * `X ?? "..."` for any X not written in place (an environment read, a helper that reads one, any other
 * expression: the literal is used whenever X gives nothing), also from an arm of `?:` or `&&` inside
 * that right side (fallbackPosition), or a destructuring default from the environment.
 */
function isEnvFallback(node: BabelNode, ancestors: readonly BabelNode[]): boolean {
  const pos = fallbackPosition(node, ancestors);
  if (pos === null) return false;
  if (pos.parent.type === "LogicalExpression") return true;
  // const { X = "..." } = process.env
  const i = pos.index;
  const prop = ancestors[i - 1];
  const pattern = ancestors[i - 2];
  const decl = ancestors[i - 3];
  return (
    prop?.type === "ObjectProperty" &&
    pattern?.type === "ObjectPattern" &&
    decl?.type === "VariableDeclarator" &&
    decl.init != null &&
    envObject(decl.init as BabelNode) !== null
  );
}

/**
 * The module-level `const NAME = "<literal>"` of a file whose literal has a key's shape, by name; a
 * name declared more than once at the top is left out.
 */
function moduleKeyConsts(program: BabelNode, isKey: (value: string) => boolean): Map<string, BabelNode> {
  const out = new Map<string, BabelNode>();
  const twice = new Set<string>();
  if (program.type !== "Program") return out;
  for (const st of program.body) {
    const decl = st.type === "ExportNamedDeclaration" ? st.declaration : st;
    if (decl?.type !== "VariableDeclaration") continue;
    for (const d of decl.declarations) {
      if (d.id.type !== "Identifier") continue;
      const name = d.id.name;
      if (out.has(name)) twice.add(name);
      const init = d.init == null ? null : unwrap(d.init as BabelNode);
      if (decl.kind === "const" && init?.type === "StringLiteral" && isKey(init.value)) out.set(name, init);
      else twice.add(name);
    }
  }
  for (const n of twice) out.delete(n);
  return out;
}

const FUNCTION_TYPES: ReadonlySet<string> = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression", "ObjectMethod", "ClassMethod", "ClassPrivateMethod"]);

/** Whether a function around the use declares a parameter of that name (the use is not the module's const). */
function shadowedByParameter(name: string, ancestors: readonly BabelNode[]): boolean {
  for (const a of ancestors) {
    if (!FUNCTION_TYPES.has(a.type)) continue;
    const params = (a as { params?: BabelNode[] }).params ?? [];
    let found = false;
    for (const q of params) patternNames(q, (local) => {
      if (local === name) found = true;
    });
    if (found) return true;
  }
  return false;
}

function importName(sp: { type: string; imported?: { type: string; name?: string; value?: string } }): string {
  if (sp.type === "ImportDefaultSpecifier") return "default";
  if (sp.type === "ImportNamespaceSpecifier") return "*";
  const imp = sp.imported;
  return (imp?.type === "Identifier" ? imp.name : imp?.value) ?? "";
}

const CONDITIONAL_PARENTS: ReadonlySet<string> = new Set(["IfStatement", "ConditionalExpression", "LogicalExpression", "SwitchCase", "TryStatement", "CatchClause"]);

/**
 * Whether a value is added to after this literal: the literal is the last operand written before a
 * `+` (`"sk-…" + id`, also inside a longer sum `a + "sk-…" + id`).
 */
function addedTo(node: BabelNode, ancestors: readonly BabelNode[]): boolean {
  let cur = node;
  for (let i = ancestors.length - 1; i >= 0; i--) {
    const a = ancestors[i] as BabelNode;
    if (a.type !== "BinaryExpression" || a.operator !== "+") return false;
    if (a.left === cur) return true;
    cur = a;
  }
  return false;
}

/** Whether a match of the key's shape ends where the text ends (what follows the text then continues it). */
export function matchEndsText(k: Pick<KeyPattern, "inLine">, text: string): boolean {
  for (const m of text.matchAll(k.inLine)) if (m[0].length > 0 && m.index + m[0].length === text.length) return true;
  return false;
}

/** A `require()` inside a function or under a condition runs only when that code does (reach: conditional). */
function isLazyPosition(ancestors: readonly BabelNode[]): boolean {
  return ancestors.some((a) => CONDITIONAL_PARENTS.has(a.type) || a.type.includes("Function") || a.type === "ObjectMethod" || a.type === "ClassMethod");
}

export function collectFacts(
  file: RelPath,
  parsed: readonly Extract<ParseOutcome, { ok: true }>[],
  markupElements: readonly ElementFact[],
  kb: KnowledgeBase,
  /** Literals whose text was read as a script block of its own (jsx-script.ts): not read again as strings. */
  readAsScript: ReadonlySet<object> = new Set(),
): FileFacts {
  const imports: ImportFact[] = [];
  const envReads: EnvReadFact[] = [];
  const keyStrings: KeyStringFact[] = [];
  const jsxElements: ElementFact[] = [];
  const snippets: { vendor: VendorId; shapeId: string; location: SourceLocation }[] = [];
  const keys = keyPatterns(kb);
  const snippetShapes = snippetPatterns(kb);

  // `defaultOf` is read only for a value that has a key's shape (it may read the whole file once).
  // `followed`: the value goes on after this text (KeyStringFact.continues when the key's match ends it).
  const scanKeys = (value: string, location: SourceLocation, fallback: boolean, defaultOf?: () => EnvDefault | null, followed = false): void => {
    if (value.length === 0 || value.length > KEY_SCAN_LIMIT) return;
    let d: EnvDefault | null | undefined;
    for (const k of keys) {
      if (!k.re.test(value)) continue;
      if (d === undefined) d = fallback || defaultOf === undefined ? null : defaultOf();
      const continues = followed && matchEndsText(k, value);
      keyStrings.push({ vendor: k.vendor, keyName: k.keyName, location, isEnvFallback: fallback || d !== null, ...(d === null ? {} : { defaultOf: { ...d } }), ...(continues ? { continues: true as const } : {}) });
    }
  };
  const scanSnippets = (value: string, location: SourceLocation): void => {
    const seen = new Set<VendorId>();
    for (const s of snippetShapes) {
      if (seen.has(s.vendor) || !s.needles.every((n) => value.includes(n))) continue;
      seen.add(s.vendor);
      snippets.push({ vendor: s.vendor, shapeId: s.shapeId, location });
    }
  };

  // Uses of a module-level key const as a fallback (`env.X ?? FALLBACK_KEY`), by the literal's start.
  const constUses = new Map<string, SourceLocation[]>();
  const isKey = (value: string): boolean => value.length > 0 && value.length <= KEY_SCAN_LIMIT && keys.some((k) => k.re.test(value));

  for (const outcome of parsed) {
    const { ast } = outcome;
    registerSource(ast, outcome.block);
    const keyConsts = moduleKeyConsts(ast.program as unknown as BabelNode, isKey);
    const components = scriptComponentNames(ast.program as unknown as BabelNode);
    walk(ast.program, (node, ancestors) => {
      const parent = ancestors[ancestors.length - 1];
      switch (node.type) {
        case "Identifier": {
          if (keyConsts.size === 0) return;
          const literal = keyConsts.get(node.name);
          if (literal === undefined || !isEnvFallback(node, ancestors) || shadowedByParameter(node.name, ancestors)) return;
          const at = locOf(file, literal);
          const k = `${at.startLine}:${at.startColumn}`;
          constUses.set(k, [...(constUses.get(k) ?? []), locOf(file, node)]);
          return;
        }
        case "ImportDeclaration": {
          if (node.importKind === "type" || node.importKind === "typeof") return false;
          const bindings = node.specifiers.flatMap((sp) => {
            if (sp.type === "ImportSpecifier" && (sp.importKind === "type" || sp.importKind === "typeof")) return [];
            return [{ local: sp.local.name, imported: importName(sp as never) }];
          });
          // Every specifier type-only (`import { type A } from "./x"`): the compiler drops the import.
          const typeOnly = node.specifiers.length > 0 && bindings.length === 0;
          imports.push({ source: node.source.value, bindings, kind: "import", location: locOf(file, node), ...(typeOnly ? { typeOnly: true as const } : {}) });
          return false;
        }
        case "ExportNamedDeclaration":
        case "ExportAllDeclaration": {
          if (node.exportKind === "type") return false;
          if (node.source) {
            const bindings =
              node.type === "ExportAllDeclaration"
                ? [{ local: "*", imported: "*" }]
                : node.specifiers.flatMap((sp) => {
                    if (sp.type === "ExportSpecifier" && sp.exportKind === "type") return [];
                    const exported = sp.exported.type === "Identifier" ? sp.exported.name : sp.exported.value;
                    if (sp.type === "ExportNamespaceSpecifier") return [{ local: exported, imported: "*" }];
                    if (sp.type === "ExportDefaultSpecifier") return [{ local: exported, imported: "default" }];
                    return [{ local: exported, imported: sp.local.type === "Identifier" ? sp.local.name : sp.local.value }];
                  });
            imports.push({ source: node.source.value, bindings, kind: "export-from", location: locOf(file, node) });
          }
          return;
        }
        case "ImportExpression": {
          const source = staticString(node.source as BabelNode);
          if (source !== null) imports.push({ source, bindings: [], kind: "dynamic-import", location: locOf(file, node), lazy: true });
          return;
        }
        case "CallExpression": {
          const callee = node.callee as BabelNode;
          if (callee.type === "Import" && node.arguments[0]) {
            const source = staticString(node.arguments[0] as BabelNode);
            if (source !== null) imports.push({ source, bindings: [], kind: "dynamic-import", location: locOf(file, node), lazy: true });
            return;
          }
          if (callee.type === "Identifier" && callee.name === "require") {
            const req = requireSource(node);
            if (req === null) return;
            const bindings: { local: string; imported: string }[] = [];
            const grand = ancestors[ancestors.length - 2];
            if (parent?.type === "VariableDeclarator" && parent.init === node) {
              patternNames(parent.id as BabelNode, (local, _n, steps, _d, rest) => {
                const first = steps[0];
                if (rest) return;
                if (first === undefined) bindings.push({ local, imported: "*" });
                else if (steps.length === 1 && "key" in first) bindings.push({ local, imported: first.key });
              });
            } else if (
              parent?.type === "MemberExpression" &&
              parent.object === node &&
              !parent.computed &&
              parent.property.type === "Identifier" &&
              grand?.type === "VariableDeclarator" &&
              grand.init === parent &&
              grand.id.type === "Identifier"
            ) {
              bindings.push({ local: grand.id.name, imported: parent.property.name });
            }
            imports.push({ source: req.source, bindings, kind: "require", location: locOf(file, node), ...(isLazyPosition(ancestors) ? { lazy: true as const } : {}) });
          }
          return;
        }
        case "MemberExpression":
        case "OptionalMemberExpression": {
          const env = envRead(node);
          if (env) envReads.push({ name: env.name, source: env.source, location: locOf(file, node) });
          return;
        }
        case "VariableDeclarator": {
          const src = node.init ? envObject(node.init as BabelNode) : null;
          if (src !== null && node.id.type === "ObjectPattern") {
            for (const p of node.id.properties) {
              if (p.type !== "ObjectProperty") continue;
              const name = keyName(p.key as BabelNode, p.computed);
              if (name !== null) envReads.push({ name, source: src, location: locOf(file, p.key as BabelNode) });
            }
          }
          return;
        }
        case "StringLiteral": {
          if (readAsScript.has(node)) return;
          const loc = locOf(file, node);
          scanKeys(node.value, loc, isEnvFallback(node, ancestors), () => envDefaultOf(node, ancestors), addedTo(node, ancestors));
          scanSnippets(node.value, loc);
          return;
        }
        case "TemplateLiteral": {
          if (readAsScript.has(node)) return;
          // Every part but the last is followed by an expression.
          node.quasis.forEach((q, i) => scanKeys(q.value.cooked ?? q.value.raw, locOf(file, q), false, undefined, i < node.quasis.length - 1));
          scanSnippets(node.quasis.map((q) => q.value.cooked ?? q.value.raw).join(""), locOf(file, node));
          return;
        }
        case "JSXElement": {
          const opening = node.openingElement;
          const tag = jsxName(opening.name as BabelNode);
          const attributes: ElementFact["attributes"] = [];
          for (const a of opening.attributes) {
            if (a.type !== "JSXAttribute") continue;
            let value: string | null = null;
            let words: string[] = [];
            const name = jsxName(a.name as BabelNode);
            const v = a.value as BabelNode | null;
            if (v?.type === "StringLiteral") value = v.value;
            else if (v?.type === "JSXExpressionContainer" && v.expression.type !== "JSXEmptyExpression") {
              value = staticString(v.expression as BabelNode);
              // A class written as an expression: the words it always holds (markers, SR-021).
              if (value === null && (name === "class" || name === "className")) words = alwaysClassWords(v.expression as BabelNode);
            }
            attributes.push({ name, value, location: locOf(file, a), ...(words.length > 0 ? { words } : {}) });
          }
          // A framework's script component (`<Script>` of next/script) renders a script element with
          // the props it is given, as the other readers of elements take it (tag compared without case).
          // A src written as an expression is read as a URL written in code is, by any route
          // (built-script.ts): a template's or a `+`'s written text, or a `const` bound once in the file.
          // One it cannot read leaves a script whose source is an expression (ElementFact.srcExpression).
          const isScript = isScriptElementName(tag, components);
          const srcAttr = isScript ? opening.attributes.find((a) => a.type === "JSXAttribute" && jsxName(a.name as BabelNode) === "src") : undefined;
          let src = srcAttr === undefined ? null : (attributes.find((a) => a.name === "src")?.value ?? null);
          const srcValue = srcAttr?.type === "JSXAttribute" ? (srcAttr.value as BabelNode | null) : null;
          const written = src === null && srcValue?.type === "JSXExpressionContainer";
          if (written && srcValue.expression.type !== "JSXEmptyExpression") src = writtenScriptUrl(srcValue.expression as BabelNode, ast.program as unknown as BabelNode);
          const srcExpression = written && src === null;
          const srcNode = srcExpression && srcValue.expression.type !== "JSXEmptyExpression" ? (srcValue.expression as BabelNode) : undefined;
          // A script component imported under another name is a script element (jsx-script.ts).
          jsxElements.push({ tag: isScript && tag.toLowerCase() !== "script" ? "script" : tag, attributes, location: locOf(file, node), scriptSrc: src, ...(srcExpression ? { srcExpression: true as const } : {}), ...(srcNode !== undefined ? { srcNode } : {}), source: "jsx" });
          return;
        }
        default:
          return;
      }
    });
  }

  // Script elements given a src in code (built, or found by the id of a script element this file
  // writes) are read as `<script src>` elements are (built-script.ts).
  const scriptIds = scriptIdsOf([...markupElements, ...jsxElements]);
  for (const outcome of parsed) jsxElements.push(...builtScripts(file, outcome.ast, outcome.block.code, outcome.block.enclosing ?? [], scriptIds));

  for (const el of markupElements) {
    for (const a of el.attributes) if (a.value !== null) scanKeys(a.value, a.location, false);
  }
  for (const k of keyStrings) {
    const uses = constUses.get(`${k.location.startLine}:${k.location.startColumn}`);
    if (uses !== undefined) k.fallbackUses = [...uses].sort(compareLocations);
  }

  return {
    file,
    imports: imports.sort((a, b) => byLocation(a, b) || str(a.source, b.source)),
    envReads: envReads.sort((a, b) => byLocation(a, b) || str(a.name, b.name)),
    keyStrings: keyStrings.sort((a, b) => byLocation(a, b) || str(a.vendor, b.vendor) || str(a.keyName, b.keyName)),
    elements: [...markupElements, ...jsxElements].sort((a, b) => byLocation(a, b) || str(a.tag, b.tag)),
    snippetsInStrings: snippets.sort((a, b) => byLocation(a, b) || str(a.vendor, b.vendor)),
    asts: parsed.map((p) => ({ block: p.block, ast: p.ast })),
  };
}
