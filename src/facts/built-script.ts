// Script elements whose src is written in code: built with `createElement("script")`, or found by id.
//
// A loader the page inserts from code (`const s = document.createElement("script"); s.src = url;
// document.head.appendChild(s)`, `s.setAttribute("src", url)`, `Object.assign(document.createElement(
// "script"), { src: url })`) loads its script as a `<script src>` element does. It is read as one
// (ElementFact, source "code"), so a knowledge-base script URL it carries is that vendor's setup
// wherever it is built (init.ts reads script-src shapes from every element), with the conditions the
// src is written under (ElementFact.built). No vendor name is written here.
//
// - The element: a `createElement` call whose first argument is the text "script" (written, or a
//   parameter of a function invoked in place with "script" there), or `Object.assign` of one, held in
//   a name or a member path (`s`, `this.script`). Its src is written in the same function or one
//   inside it.
// - The URL is read as written: a string, a template or a `+` of strings, each part the scan cannot
//   read standing for any run of characters (`*`), or a name bound once in the file by `const` to one
//   of those (also as a part of a template or a `+`). A URL with no written text is not read.
// - Or an element the page already holds, found by its id (`getElementById("x")`, `querySelector("#x")`)
//   where the same file writes a script element with that id (markup or JSX), or found by a selector
//   whose element type is script (`querySelector("script#x")`): a src written onto it in code loads
//   that script as a built one does. An element found by id that the file does not write as a script
//   is not read (it may be an image or a frame).
// - The element is placed where its src is written.
//
// The same URL reading takes a JSX script element's `src` written as an expression (`<script
// src={`https://host/${id}.js`}>`): writtenScriptUrl, used by facts.ts. One reading of a URL written in
// code, whichever route assigns it to a script.

import type { File as BabelFile, Node as BabelNode } from "@babel/types";
import type { ElementFact, EnclosingContext, RelPath } from "../types.ts";
import { invokedInPlace, isFunctionNode, keyName, locOf, staticString, unwrap, walk } from "./ast.ts";

/** A part of a URL the scan cannot read: any run of characters, as in a script-src URL glob. */
const ANY = "*";

/** A name or a non-computed member path (`s`, `this.script`, `el.current`), as text; else null. */
function pathOf(node: BabelNode): string | null {
  const n = unwrap(node);
  if (n.type === "Identifier") return n.name;
  if (n.type === "ThisExpression") return "this";
  if ((n.type === "MemberExpression" || n.type === "OptionalMemberExpression") && !n.computed) {
    const base = pathOf(n.object as BabelNode);
    const name = keyName(n.property as BabelNode, false);
    return base === null || name === null ? null : `${base}.${name}`;
  }
  return null;
}

/** Whether an argument is the text "script": written, or a parameter of a function invoked in place with "script" at that position. */
function isScriptText(arg: BabelNode | undefined, ancestors: readonly BabelNode[]): boolean {
  if (arg === undefined) return false;
  const a = unwrap(arg);
  const text = staticString(a);
  if (text !== null) return text.toLowerCase() === "script";
  if (a.type !== "Identifier") return false;
  for (let i = ancestors.length - 1; i >= 0; i--) {
    const fn = ancestors[i] as BabelNode;
    if (!isFunctionNode(fn)) continue;
    const params = (fn as { params?: BabelNode[] }).params ?? [];
    const at = params.findIndex((p) => p.type === "Identifier" && p.name === a.name);
    if (at < 0) continue;
    if (!invokedInPlace(ancestors.slice(0, i), fn)) return false;
    let k = i - 1;
    while (k >= 0 && unwrap(ancestors[k] as BabelNode) !== ancestors[k]) k--;
    const call = ancestors[k] as BabelNode | undefined;
    if (call === undefined || (call.type !== "CallExpression" && call.type !== "OptionalCallExpression")) return false;
    const given = call.arguments[at] as BabelNode | undefined;
    const value = given === undefined ? null : staticString(given);
    return value !== null && value.toLowerCase() === "script";
  }
  return false;
}

/** The ids the script elements of a file carry (markup or JSX), for elements found by id. */
export function scriptIdsOf(elements: readonly ElementFact[]): Set<string> {
  const ids = new Set<string>();
  for (const el of elements) {
    if (el.tag.toLowerCase() !== "script") continue;
    const id = el.attributes.find((a) => a.name === "id")?.value;
    if (id !== null && id !== undefined && id.trim().length > 0) ids.add(id.trim());
  }
  return ids;
}

/** Whether a selector finds a script element: its last compound's type is script, or it is `#<id>` of a script element of the file. */
function selectsScript(selector: string, ids: ReadonlySet<string>): boolean {
  if (selector.includes(",")) return false;
  const last = /[^\s>+~]+$/.exec(selector.trim())?.[0];
  if (last === undefined) return false;
  if (/^script(?=$|[#.[:])/i.test(last)) return true;
  const id = /^#([\w-]+)$/.exec(last)?.[1];
  return id !== undefined && ids.has(id);
}

/**
 * `X.createElement("script")`, `X.getElementById(<id of a script element>)`, `X.querySelector(<a
 * selector that finds a script>)`, or `Object.assign(<one of those>, ...)`; the Object.assign call's
 * object arguments are returned for their `src`.
 */
function scriptElement(node: BabelNode, ancestors: readonly BabelNode[], ids: ReadonlySet<string>): { assigned: BabelNode[] } | null {
  const n = unwrap(node);
  if (n.type !== "CallExpression" && n.type !== "OptionalCallExpression") return null;
  const callee = unwrap(n.callee as BabelNode);
  if (callee.type !== "MemberExpression" && callee.type !== "OptionalMemberExpression") return null;
  const name = keyName(callee.property as BabelNode, callee.computed);
  const arg = n.arguments[0] as BabelNode | undefined;
  if (name === "createElement") return isScriptText(arg, ancestors) ? { assigned: [] } : null;
  if (name === "getElementById" || name === "querySelector") {
    const text = arg === undefined ? null : staticString(unwrap(arg));
    if (text === null) return null;
    return (name === "getElementById" ? ids.has(text.trim()) : selectsScript(text, ids)) ? { assigned: [] } : null;
  }
  if (name === "assign" && pathOf(callee.object as BabelNode) === "Object") {
    const [first, ...rest] = n.arguments as BabelNode[];
    if (first === undefined || scriptElement(first, ancestors, ids) === null) return null;
    return { assigned: rest.map((r) => unwrap(r)).filter((r) => r.type === "ObjectExpression") };
  }
  return null;
}

/** Names bound exactly once in the file by `const` (any scope), with their value. */
function constValues(program: BabelNode): Map<string, BabelNode | null> {
  const out = new Map<string, BabelNode | null>();
  walk(program, (node) => {
    if (node.type !== "VariableDeclaration") return;
    for (const d of node.declarations) {
      if (d.id.type !== "Identifier") continue;
      const value = node.kind === "const" && d.init !== null && d.init !== undefined ? (d.init as BabelNode) : null;
      out.set(d.id.name, out.has(d.id.name) ? null : value);
    }
  });
  return out;
}

const constsByProgram = new WeakMap<BabelNode, Map<string, BabelNode | null>>();
function constsOf(program: BabelNode): Map<string, BabelNode | null> {
  let found = constsByProgram.get(program);
  if (found === undefined) constsByProgram.set(program, (found = constValues(program)));
  return found;
}

/** A script URL written in code as the header reads it (string, template, `+`, a `const` bound once in the file), or null. */
export function writtenScriptUrl(node: BabelNode, program: BabelNode): string | null {
  return urlText(node, () => constsOf(program));
}

/** The URL as written (see the header), or null. `given` holds the arguments a call gives the parameters of the function the URL is written in. */
function urlText(node: BabelNode, consts: () => Map<string, BabelNode | null>, depth = 0, given?: ReadonlyMap<string, BabelNode>): string | null {
  const n = unwrap(node);
  const fixed = staticString(n);
  if (fixed !== null) return fixed;
  let text: string | null = null;
  if (n.type === "TemplateLiteral") {
    // An expression in a template is read as the parts of a `+` are (a `const` bound once to text); else any run.
    const part = (i: number): string => (i < n.expressions.length ? (urlText(n.expressions[i] as BabelNode, consts, depth + 1, given) ?? ANY) : "");
    text = n.quasis.map((q, i) => `${q.value.cooked ?? q.value.raw}${part(i)}`).join("");
  }
  else if (n.type === "BinaryExpression" && n.operator === "+") {
    const left = urlText(n.left as BabelNode, consts, depth + 1, given);
    const right = urlText(n.right as BabelNode, consts, depth + 1, given);
    if (left === null && right === null) return null;
    text = `${left ?? ANY}${right ?? ANY}`;
  } else if (n.type === "Identifier" && depth < 4) {
    // A parameter is read as the argument the call gives it, in the caller's place (no parameter of its own).
    const arg = given?.get(n.name);
    if (arg !== undefined) return urlText(arg, consts, depth + 1);
    const value = consts().get(n.name);
    text = value === undefined || value === null ? null : urlText(value, consts, depth + 1);
  }
  if (text === null) return null;
  const collapsed = text.replace(/\*+/g, ANY);
  return collapsed.replace(/\*/g, "").length === 0 ? null : collapsed;
}

/** The names a URL expression reads (not member properties or object keys). */
function namesRead(value: BabelNode): Set<string> {
  const out = new Set<string>();
  walk(value, (node, ancestors) => {
    if (node.type !== "Identifier") return;
    const parent = ancestors[ancestors.length - 1];
    if (parent !== undefined && (parent.type === "MemberExpression" || parent.type === "OptionalMemberExpression") && parent.property === node && !parent.computed) return;
    if (parent?.type === "ObjectProperty" && parent.key === node && !parent.computed) return;
    out.add(node.name);
  });
  return out;
}

/** The name a function is called by in its file: its declaration's, or the `const`/`let`/`var` it is the value of. */
function functionName(fn: BabelNode, ancestors: readonly BabelNode[]): string | null {
  if (fn.type === "FunctionDeclaration") return fn.id?.name ?? null;
  let i = ancestors.indexOf(fn) - 1;
  while (i >= 0 && unwrap(ancestors[i] as BabelNode) !== ancestors[i]) i--;
  const holder = ancestors[i];
  return holder?.type === "VariableDeclarator" && holder.id.type === "Identifier" && holder.init != null && unwrap(holder.init as BabelNode) === fn ? holder.id.name : null;
}

/**
 * A URL written from a function's parameters (`function load(url) { s.src = url }`): the calls of that
 * function in the file by its name, each with the arguments it gives the parameters the URL reads.
 * Empty when the URL reads no parameter, or the function has no name or no such call.
 */
function callsGiving(program: BabelNode, value: BabelNode, ancestors: readonly BabelNode[]): { call: BabelNode; given: Map<string, BabelNode> }[] {
  const read = namesRead(value);
  if (read.size === 0) return [];
  for (let i = ancestors.length - 1; i >= 0; i--) {
    const fn = ancestors[i] as BabelNode;
    if (!isFunctionNode(fn)) continue;
    const params = ((fn as { params?: BabelNode[] }).params ?? []).map((p) => (p.type === "Identifier" ? p.name : null));
    if (!params.some((p) => p !== null && read.has(p))) continue;
    const name = functionName(fn, ancestors.slice(0, i + 1));
    if (name === null) return [];
    const out: { call: BabelNode; given: Map<string, BabelNode> }[] = [];
    walk(program, (node) => {
      if (node.type !== "CallExpression" && node.type !== "OptionalCallExpression") return;
      const callee = unwrap(node.callee as BabelNode);
      if (callee.type !== "Identifier" || callee.name !== name) return;
      const given = new Map<string, BabelNode>();
      params.forEach((p, k) => {
        const arg = node.arguments[k] as BabelNode | undefined;
        if (p !== null && read.has(p) && arg !== undefined && arg.type !== "SpreadElement") given.set(p, arg);
      });
      if (given.size > 0) out.push({ call: node, given });
    });
    return out;
  }
  return [];
}

/** The names a module's imports bind. */
function importBindings(program: BabelNode): Set<string> {
  const out = new Set<string>();
  if (program.type !== "Program") return out;
  for (const st of program.body) if (st.type === "ImportDeclaration" && st.importKind !== "type") for (const sp of st.specifiers) out.add(sp.local.name);
  return out;
}

/** The scopes a node is written in, innermost last: the program and each function around it. */
function scopesOf(ancestors: readonly BabelNode[]): BabelNode[] {
  return ancestors.filter((a, i) => i === 0 || isFunctionNode(a));
}

/** The script elements a parsed block gives a src in code (see the header), sorted by place; `ids` are the file's script elements' ids. */
export function builtScripts(file: RelPath, ast: BabelFile, code: string, enclosing: readonly EnclosingContext[], ids: ReadonlySet<string> = new Set()): ElementFact[] {
  if (!code.includes("createElement") && !code.includes("getElementById") && !code.includes("querySelector")) return [];
  const program = ast.program as unknown as BabelNode;
  const consts = (): Map<string, BabelNode | null> => constsOf(program);
  let imported: Set<string> | null = null;
  const importedNames = (): Set<string> => (imported ??= importBindings(program));
  // Paths that hold a script element, per scope node.
  const held = new Map<BabelNode, Set<string>>();
  const hold = (ancestors: readonly BabelNode[], path: string | null): void => {
    if (path === null) return;
    const scope = scopesOf(ancestors).pop() as BabelNode;
    const set = held.get(scope) ?? new Set<string>();
    set.add(path);
    held.set(scope, set);
  };
  const writes: { path: string; node: BabelNode; value: BabelNode; scopes: BabelNode[]; ancestors: BabelNode[] }[] = [];
  const direct: { node: BabelNode; value: BabelNode; ancestors: BabelNode[] }[] = [];
  walk(program, (node, ancestors) => {
    if (node.type === "VariableDeclarator" && node.init !== null && node.init !== undefined) {
      const made = scriptElement(node.init as BabelNode, [...ancestors, node], ids);
      if (made !== null) hold(ancestors, pathOf(node.id as BabelNode));
    } else if (node.type === "AssignmentExpression" && node.operator === "=") {
      const left = node.left as BabelNode;
      const made = scriptElement(node.right as BabelNode, [...ancestors, node], ids);
      if (made !== null) hold(ancestors, pathOf(left));
      if ((left.type === "MemberExpression" || left.type === "OptionalMemberExpression") && keyName(left.property as BabelNode, left.computed) === "src") {
        const path = pathOf(left.object as BabelNode);
        if (path !== null) writes.push({ path, node, value: node.right as BabelNode, scopes: scopesOf(ancestors), ancestors: [...ancestors] });
        // Written straight onto the element (`document.getElementById("x").src = url`).
        else if (scriptElement(left.object as BabelNode, [...ancestors, node, left], ids) !== null) direct.push({ node, value: node.right as BabelNode, ancestors: [...ancestors] });
      }
    } else if (node.type === "CallExpression" || node.type === "OptionalCallExpression") {
      const callee = unwrap(node.callee as BabelNode);
      if ((callee.type === "MemberExpression" || callee.type === "OptionalMemberExpression") && keyName(callee.property as BabelNode, callee.computed) === "setAttribute") {
        const [name, value] = node.arguments as BabelNode[];
        const path = pathOf(callee.object as BabelNode);
        if (name !== undefined && value !== undefined && staticString(name)?.toLowerCase() === "src") {
          if (path !== null) writes.push({ path, node, value, scopes: scopesOf(ancestors), ancestors: [...ancestors] });
          else if (scriptElement(callee.object as BabelNode, [...ancestors, node, callee], ids) !== null) direct.push({ node, value, ancestors: [...ancestors] });
        }
      }
      const made = scriptElement(node, ancestors, ids);
      for (const obj of made?.assigned ?? []) {
        if (obj.type !== "ObjectExpression") continue;
        for (const p of obj.properties) {
          if (p.type === "ObjectProperty" && keyName(p.key as BabelNode, p.computed) === "src") direct.push({ node: p as BabelNode, value: p.value as BabelNode, ancestors: [...ancestors] });
        }
      }
    }
    return undefined;
  });
  const out: ElementFact[] = [];
  const push = (node: BabelNode, url: string): void => {
    const location = locOf(file, node);
    out.push({ tag: "script", attributes: [{ name: "src", value: url, location }], location, scriptSrc: url, source: "code", built: { ast, node, enclosing } });
  };
  const add = (node: BabelNode, value: BabelNode, ancestors: readonly BabelNode[]): void => {
    // A URL a function's parameter carries: one script per call that gives it, placed at the call,
    // which is where (and under what conditions) the script is inserted.
    let fromCalls = false;
    for (const { call, given } of callsGiving(program, value, ancestors)) {
      const url = urlText(value, consts, 0, given);
      if (url === null) continue;
      push(call, url);
      fromCalls = true;
    }
    if (fromCalls) return;
    const url = urlText(value, consts);
    if (url !== null) push(node, url);
    // A URL read from an imported name is read again where imports are followed (ElementFact.srcNode).
    else if ([...namesRead(value)].some((n) => importedNames().has(n))) {
      const location = locOf(file, node);
      out.push({ tag: "script", attributes: [{ name: "src", value: null, location }], location, scriptSrc: null, srcExpression: true, srcNode: value, source: "code", built: { ast, node, enclosing } });
    }
  };
  for (const w of writes) if (w.scopes.some((s) => held.get(s)?.has(w.path) === true)) add(w.node, w.value, w.ancestors);
  for (const d of direct) add(d.node, d.value, d.ancestors);
  return out.sort((a, b) => a.location.startLine - b.location.startLine || a.location.startColumn - b.location.startColumn);
}
