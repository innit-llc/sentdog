// Script elements written in JSX: which elements render a script, and the code written inline in them.
//
// - A script element is `<script>` (any case, as `<Script>` of a framework's script component is read
//   since WV7g), or the element a framework's script component is imported as under any name
//   (`import NextScript from "next/script"`): the element is known by its import, not only by its tag.
// - Its inline code is read as the HTML reader reads a `<script>` element's content (extract.ts): one
//   "script-tag" block per piece of inline text, at its place in the file, for an element with no
//   `src` (a script with a source runs that source, not its content) whose `type`, when written, is a
//   JavaScript type (or a consent manager's `text/plain` with a `data-*` or `class` attribute). The
//   text is a string or a template written as the element's child (`<Script id="x">{`...`}</Script>`),
//   JSX text, or the `__html` of `dangerouslySetInnerHTML` (a string, a template, or a name bound once
//   in the file by `const` to one).
// - A template's `${...}` parts are values the scan cannot read: in code position a placeholder name of
//   the same length (`_`), inside a string of the inline code a `+` of that name (`'a'+_+'b'`), inside a
//   template of the inline code a `${_}`, so the code parses with its positions intact. A part
//   written inside one string with fewer than five characters stays a placeholder character of the
//   string (`'${a}'`). Where the template's own escapes (`\``, `\\`) change its text, the text is
//   the one the browser runs and columns on those lines may be off by the escapes' lengths.
// - A component renders the element, so every block carries a "component-instance" context (as a
//   Svelte or Astro component's script does) with the conditions the element is rendered under in its
//   file (`renderedUnder`): later calls in the same block share the context, and the block follows the
//   element's on-load rule — it runs at page load only where its one condition is the component and the
//   framework renders that component on load (InitSite.renderedOnLoad, read in the pipeline).
//
// No vendor name is written here.

import type { File as BabelFile, Node as BabelNode } from "@babel/types";
import type { EnclosingContext, ScriptBlock, SourceLocation } from "../types.ts";
import { locOf, unwrap, walk } from "./ast.ts";
import { scriptRunsAtLoad, scriptTypeRead } from "../extract/extract.ts";
import { enclosingConditions } from "./conditions.ts";

/** The modules whose export renders a script element with its props, and the export's name. */
const SCRIPT_COMPONENTS: ReadonlyMap<string, string> = new Map([
  ["next/script", "default"],
  ["gatsby", "Script"],
]);

/** The modules that are nothing but a script component: a file importing one is read (prefilter). */
export const SCRIPT_COMPONENT_MODULES: readonly string[] = ["next/script"];

function nameOf(node: BabelNode): string {
  if (node.type === "JSXIdentifier") return node.name;
  if (node.type === "JSXMemberExpression") return `${nameOf(node.object as BabelNode)}.${node.property.name}`;
  if (node.type === "JSXNamespacedName") return `${node.namespace.name}:${node.name.name}`;
  return "";
}

/** The local names a file imports a framework's script component under (`import NextScript from "next/script"`). */
export function scriptComponentNames(program: BabelNode): Set<string> {
  const out = new Set<string>();
  if (program.type !== "Program") return out;
  for (const st of program.body) {
    if (st.type !== "ImportDeclaration" || st.importKind === "type") continue;
    const wanted = SCRIPT_COMPONENTS.get(st.source.value);
    if (wanted === undefined) continue;
    for (const sp of st.specifiers) {
      if (sp.type === "ImportDefaultSpecifier" && wanted === "default") out.add(sp.local.name);
      else if (sp.type === "ImportSpecifier") {
        const imported = sp.imported.type === "Identifier" ? sp.imported.name : sp.imported.value;
        if (imported === wanted && sp.importKind !== "type") out.add(sp.local.name);
      }
    }
  }
  return out;
}

/** Whether a JSX element's written name renders a script element (see the header). */
export function isScriptElementName(tag: string, components: ReadonlySet<string>): boolean {
  return tag.toLowerCase() === "script" || components.has(tag);
}

/** One piece of inline code of a JSX script element, read as a block; `literal` is the node its text is written in. */
export interface InlineScript {
  block: ScriptBlock;
  literal: BabelNode;
}

type Attr = Extract<BabelNode, { type: "JSXAttribute" }>;

function attrOf(el: Extract<BabelNode, { type: "JSXElement" }>, name: string): Attr | null {
  for (const a of el.openingElement.attributes) if (a.type === "JSXAttribute" && nameOf(a.name as BabelNode) === name) return a as Attr;
  return null;
}

/** An attribute's written text, null when absent, undefined when written as an expression. */
function attrText(a: Attr | null): string | null | undefined {
  if (a === null) return null;
  const v = a.value as BabelNode | null;
  if (v === null) return "";
  if (v.type === "StringLiteral") return v.value;
  if (v.type === "JSXExpressionContainer") {
    const e = unwrap(v.expression as BabelNode);
    if (e.type === "StringLiteral") return e.value;
    if (e.type === "TemplateLiteral" && e.expressions.length === 0) return e.quasis[0]?.value.cooked ?? undefined;
  }
  return undefined;
}

/** Names bound once in the program by `const` to a string or a template. */
function constTexts(program: BabelNode): Map<string, BabelNode | null> {
  const out = new Map<string, BabelNode | null>();
  walk(program, (node) => {
    if (node.type !== "VariableDeclaration") return;
    for (const d of node.declarations) {
      if (d.id.type !== "Identifier") continue;
      const init = node.kind === "const" && d.init != null ? unwrap(d.init as BabelNode) : null;
      const text = init !== null && (init.type === "StringLiteral" || init.type === "TemplateLiteral") ? init : null;
      out.set(d.id.name, out.has(d.id.name) ? null : text);
    }
  });
  return out;
}

/** The literals that hold an element's inline code: children, JSX text, `dangerouslySetInnerHTML.__html`. */
function inlineLiterals(el: Extract<BabelNode, { type: "JSXElement" }>, consts: () => Map<string, BabelNode | null>): BabelNode[] {
  const out: BabelNode[] = [];
  for (const c of el.children) {
    if (c.type === "JSXText") {
      if (c.value.trim() !== "") out.push(c as BabelNode);
    } else if (c.type === "JSXExpressionContainer" && c.expression.type !== "JSXEmptyExpression") {
      const e = unwrap(c.expression as BabelNode);
      if (e.type === "StringLiteral" || e.type === "TemplateLiteral") out.push(e);
    }
  }
  const inner = attrOf(el, "dangerouslySetInnerHTML")?.value as BabelNode | null | undefined;
  if (inner?.type === "JSXExpressionContainer") {
    const obj = unwrap(inner.expression as BabelNode);
    if (obj.type === "ObjectExpression") {
      for (const p of obj.properties) {
        if (p.type !== "ObjectProperty" || p.computed) continue;
        const k = p.key.type === "Identifier" ? p.key.name : p.key.type === "StringLiteral" ? p.key.value : null;
        if (k !== "__html") continue;
        let v = unwrap(p.value as BabelNode);
        if (v.type === "Identifier") v = consts().get(v.name) ?? v;
        if (v.type === "StringLiteral" || v.type === "TemplateLiteral") out.push(v);
      }
    }
  }
  return out;
}

type LexState = "code" | "'" | '"' | "`" | "line" | "block";

/** The lexical state at the end of `text` (strings, templates and comments of the inline code), from `from`. */
function advance(text: string, from: { state: LexState; depths: number[] }): { state: LexState; depths: number[] } {
  let state = from.state;
  const depths = [...from.depths];
  for (let k = 0; k < text.length; k++) {
    const c = text[k];
    const n = text[k + 1];
    if (state === "code") {
      if (c === "'" || c === '"' || c === "`") state = c;
      else if (c === "/" && n === "/") state = "line";
      else if (c === "/" && n === "*") {
        state = "block";
        k += 1;
      } else if (depths.length > 0 && c === "{") depths[depths.length - 1] = (depths.at(-1) ?? 0) + 1;
      else if (depths.length > 0 && c === "}") {
        const top = depths.at(-1) ?? 0;
        if (top === 0) {
          depths.pop();
          state = "`";
        } else depths[depths.length - 1] = top - 1;
      }
    } else if (state === "'" || state === '"') {
      if (c === "\\") k += 1;
      else if (c === state || c === "\n") state = "code";
    } else if (state === "`") {
      if (c === "\\") k += 1;
      else if (c === "`") state = "code";
      else if (c === "$" && n === "{") {
        depths.push(0);
        state = "code";
        k += 1;
      }
    } else if (state === "line") {
      if (c === "\n" || c === "\r") state = "code";
    } else if (c === "*" && n === "/") {
      state = "code";
      k += 1;
    }
  }
  return { state, depths };
}

/** A same-length stand-in for a `${...}` part (see the header); line breaks stay where they are. */
function placeholder(span: string, state: LexState): string {
  const keep = (fill: string): string => {
    let out = "";
    let i = 0;
    for (const ch of span) {
      if (ch === "\n" || ch === "\r") out += ch;
      else out += i < fill.length ? (fill[i] as string) : " ";
      i += 1;
    }
    return out;
  };
  if (state === "line" || state === "block") return keep("");
  if (state === "`") return keep("${_}");
  if ((state === "'" || state === '"') && span.length >= 5 && !/[\r\n]/.test(span)) return keep(`${state}+_+${state}`);
  return keep("_");
}

/** The inline code a literal holds, with its start in the file; null when it holds none. */
function codeOf(literal: BabelNode, source: string): { code: string; line: number; column0: number } | null {
  if (literal.start == null || literal.end == null || literal.loc == null) return null;
  if (literal.type === "JSXText") return { code: literal.value, line: literal.loc.start.line, column0: literal.loc.start.column };
  if (literal.type === "StringLiteral") {
    const raw = source.slice(literal.start + 1, literal.end - 1);
    return { code: raw === literal.value ? raw : literal.value, line: literal.loc.start.line, column0: literal.loc.start.column + 1 };
  }
  if (literal.type !== "TemplateLiteral") return null;
  const first = literal.quasis[0];
  if (first?.loc == null) return null;
  let code = "";
  let lex: { state: LexState; depths: number[] } = { state: "code", depths: [] };
  for (let i = 0; i < literal.quasis.length; i++) {
    const q = literal.quasis[i] as (typeof literal.quasis)[number];
    if (q.value.cooked == null) return null;
    const text = q.value.raw === q.value.cooked ? q.value.raw : q.value.cooked;
    code += text;
    lex = advance(text, lex);
    const next = literal.quasis[i + 1];
    if (next === undefined) break;
    if (q.end == null || next.start == null) return null;
    code += placeholder(source.slice(q.end, next.start), lex.state);
  }
  return { code, line: first.loc.start.line, column0: first.loc.start.column };
}

/**
 * The inline code of every JSX script element of a parsed block (see the header), one block per
 * literal, in the walk's order. `block` is the block the syntax tree was parsed from.
 */
export function inlineScripts(block: ScriptBlock, ast: BabelFile): InlineScript[] {
  // A file that writes no script element and imports no script component holds none.
  if (!/<script\b/i.test(block.code) && ![...SCRIPT_COMPONENTS.keys()].some((m) => block.code.includes(m))) return [];
  const program = ast.program as unknown as BabelNode;
  const components = scriptComponentNames(program);
  let consts: Map<string, BabelNode | null> | null = null;
  const constsOf = (): Map<string, BabelNode | null> => (consts ??= constTexts(program));
  const out: InlineScript[] = [];
  const seen = new Set<BabelNode>();
  walk(program, (node) => {
    if (node.type !== "JSXElement") return;
    const tag = nameOf(node.openingElement.name as BabelNode);
    if (!isScriptElementName(tag, components)) return;
    if (attrOf(node, "src") !== null) return;
    const type = attrText(attrOf(node, "type"));
    const consentMarked = node.openingElement.attributes.some((a) => a.type === "JSXAttribute" && /^(?:data-|class$|className$)/.test(nameOf(a.name as BabelNode)));
    if (typeof type === "string" && !scriptTypeRead(type, consentMarked)) return;
    const at: SourceLocation = locOf(block.file, node.openingElement as BabelNode);
    const renderedUnder = enclosingConditions(ast, { file: block.file, node: node as BabelNode });
    const enclosing: EnclosingContext[] = [{ kind: "component-instance", text: `<${tag}> rendered by a component`, location: at, renderedUnder }];
    const nomodule = attrOf(node, "noModule") !== null || attrOf(node, "nomodule") !== null;
    if (type === undefined) enclosing.push({ kind: "script-type", text: `<${tag}> with a type written as an expression`, location: at });
    else if (!scriptRunsAtLoad(type, nomodule)) enclosing.push({ kind: "script-type", text: type === null ? `<${tag} noModule>` : `<${tag} type="${type}">`, location: at });
    for (const literal of inlineLiterals(node, constsOf)) {
      if (seen.has(literal)) continue;
      seen.add(literal);
      const c = codeOf(literal, block.code);
      if (c === null || c.code.trim() === "") continue;
      out.push({ block: { file: block.file, lang: "js", code: c.code, startLine: c.line, startColumn0: c.column0, origin: "script-tag", enclosing }, literal });
    }
  });
  return out;
}
