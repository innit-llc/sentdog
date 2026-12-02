// Stage 8: the conditions that enclose an init or a later call.
//
// Contract:
// - Collects, outermost first: if / else, ternary, early return before the node in the same
//   function, && / || / ??, switch case, JSX conditional rendering, and the enclosing function or
//   callback (`onConsent(() => init())` gives kind "callback" with text "onConsent").
// - Never classifies a condition by its name (only the experimental CN-010 looks at names).
//
// Choices where the specification is silent:
// - An early exit is `if (test) return|throw|break|continue` (or a block ending in one) with no
//   else, in any block that encloses the node, before the statement that holds it.
// - A function passed as an argument is a "callback" named by the callee's text; a function given
//   to a JSX attribute is a "callback" named by the attribute. Any other function is a "function"
//   named by its declaration, variable, property, method or assignment target ("anonymous" if none).
// - Locations: the test for if / else / ternary / logical / early return / case, the callee or the
//   attribute for a callback, the function itself for a function.

import type { File as BabelFile, Node as BabelNode } from "@babel/types";
import type { ConditionFact, EnclosingContext, InitSite, NodeRef, RelPath, Resolver, SourceLocation } from "../types.ts";
import { clip, isFunctionNode, keyName, locOf, pathTo, textOf, unwrap, walk } from "./ast.ts";

/** A test the resolver reads as one literal, and the constants it reads. */
export interface FoldedTest {
  value: string | number | boolean | null | undefined;
  written: readonly { name: string; location: SourceLocation }[];
}
/** `strict`: fold only what nothing may change (a member of an object only where its file shows every use of it). */
export type ConditionFold = (test: BabelNode, options?: { strict?: boolean }) => FoldedTest | null;

const SAME = (a: SourceLocation, b: SourceLocation): boolean => a.file === b.file && a.startLine === b.startLine && a.startColumn === b.startColumn;

/**
 * Folds an init's test with the stage-7 resolver: only a literal result counts (constants of this
 * file or imported, `!`, `&&` `||` `??` with a literal left operand, a ternary with a literal test);
 * an environment value, a name assigned again or anything unknown never folds.
 */
export function conditionFolder(resolver: Resolver, file: RelPath): ConditionFold {
  return (test, options) => {
    const v = resolver.resolve({ file, node: test }, options?.strict === true ? { strict: true } : undefined);
    if (v.kind !== "literal" && v.kind !== "undefined") return null;
    const written: { name: string; location: SourceLocation }[] = [];
    const at = locOf(file, test);
    walk(test, (n, ancestors) => {
      if (n.type !== "Identifier") return;
      const parent = ancestors[ancestors.length - 1];
      if (parent && (parent.type === "MemberExpression" || parent.type === "OptionalMemberExpression") && parent.property === n && !parent.computed) return;
      if (parent && parent.type === "ObjectProperty" && parent.key === n && !parent.computed) return;
      const r = resolver.resolve({ file, node: n }, options?.strict === true ? { strict: true } : undefined);
      if ((r.kind === "literal" || r.kind === "undefined") && !SAME(r.origin.at, at) && !written.some((w) => w.name === n.name && SAME(w.location, r.origin.at))) {
        written.push({ name: n.name, location: r.origin.at });
      }
    });
    return { value: v.kind === "literal" ? v.value : undefined, written };
  };
}

const FALSY = (v: FoldedTest["value"]): boolean => !v;
const TRUTHY = (v: FoldedTest["value"]): boolean => Boolean(v);
const NOT_NULLISH = (v: FoldedTest["value"]): boolean => v !== null && v !== undefined;

export const EXITS: ReadonlySet<string> = new Set(["ReturnStatement", "ThrowStatement", "BreakStatement", "ContinueStatement"]);

export function statementList(node: BabelNode): readonly BabelNode[] | null {
  if (node.type === "Program" || node.type === "BlockStatement" || node.type === "StaticBlock") return node.body as BabelNode[];
  if (node.type === "SwitchCase") return node.consequent as BabelNode[];
  return null;
}

/** The test of an early exit statement, or null. */
export function earlyExitTest(stmt: BabelNode): BabelNode | null {
  if (stmt.type !== "IfStatement" || stmt.alternate) return null;
  const c = stmt.consequent as BabelNode;
  if (EXITS.has(c.type)) return stmt.test as BabelNode;
  if (c.type === "BlockStatement") {
    const last = c.body[c.body.length - 1];
    if (last && EXITS.has(last.type)) return stmt.test as BabelNode;
  }
  return null;
}

function inJsxContainer(chain: readonly BabelNode[], i: number): boolean {
  let j = i - 1;
  while (j >= 0) {
    const t = (chain[j] as BabelNode).type;
    if (t === "ConditionalExpression" || t === "LogicalExpression" || t === "ParenthesizedExpression") j--;
    else return t === "JSXExpressionContainer";
  }
  return false;
}

function functionCondition(file: RelPath, ast: BabelFile, fn: BabelNode, parent: BabelNode | undefined, grand: BabelNode | undefined): ConditionFact {
  const named = (text: string): ConditionFact => ({ kind: "function", text, location: locOf(file, fn) });
  if (fn.type === "FunctionDeclaration" && fn.id) return named(fn.id.name);
  if (fn.type === "ObjectMethod" || fn.type === "ClassMethod" || fn.type === "ClassPrivateMethod") {
    const key = fn.key.type === "PrivateName" ? `#${fn.key.id.name}` : keyName(fn.key as BabelNode, fn.computed);
    return named(key ?? textOf(ast, fn.key as BabelNode));
  }
  if (parent) {
    if ((parent.type === "CallExpression" || parent.type === "OptionalCallExpression" || parent.type === "NewExpression") && parent.callee !== fn) {
      const callee = parent.callee as BabelNode;
      return { kind: "callback", text: textOf(ast, callee), location: locOf(file, callee) };
    }
    if (parent.type === "JSXExpressionContainer" && grand?.type === "JSXAttribute") {
      const name = grand.name.type === "JSXIdentifier" ? grand.name.name : `${grand.name.namespace.name}:${grand.name.name.name}`;
      return { kind: "callback", text: name, location: locOf(file, grand) };
    }
    if (parent.type === "VariableDeclarator" && parent.id.type === "Identifier") return named(parent.id.name);
    if (parent.type === "ObjectProperty" || parent.type === "ClassProperty" || parent.type === "ClassPrivateProperty") {
      const key = parent.key.type === "PrivateName" ? `#${parent.key.id.name}` : keyName(parent.key as BabelNode, Boolean((parent as { computed?: boolean }).computed));
      return named(key ?? textOf(ast, parent.key as BabelNode));
    }
    if (parent.type === "AssignmentExpression") return named(textOf(ast, parent.left as BabelNode));
    if (parent.type === "ExportDefaultDeclaration") return named("default");
  }
  if (fn.type === "FunctionExpression" && fn.id) return named(fn.id.name);
  return named("anonymous");
}

/** Loop and try/catch arms, collected only for later calls (`blocks`); an init keeps the list above. */
function blockCondition(ast: BabelFile, file: RelPath, a: BabelNode, child: BabelNode): ConditionFact | null {
  const at = (n: BabelNode): SourceLocation => locOf(file, n);
  switch (a.type) {
    case "ForStatement":
      return child === a.body ? { kind: "loop", text: clip(`for (${a.test ? textOf(ast, a.test as BabelNode) : ""})`), location: at(a) } : null;
    case "ForInStatement":
    case "ForOfStatement":
      return child === a.body ? { kind: "loop", text: clip(`for (${textOf(ast, a.left as BabelNode)} ${a.type === "ForInStatement" ? "in" : "of"} ${textOf(ast, a.right as BabelNode)})`), location: at(a) } : null;
    case "WhileStatement":
    case "DoWhileStatement":
      return child === a.body ? { kind: "loop", text: clip(`while (${textOf(ast, a.test as BabelNode)})`), location: at(a) } : null;
    case "TryStatement":
      if (child === a.block) return { kind: "try", text: "try", location: at(a) };
      if (child === a.handler) return { kind: "catch", text: clip(`catch${a.handler?.param ? ` (${textOf(ast, a.handler.param as BabelNode)})` : ""}`), location: at(a.handler as BabelNode) };
      return null;
    default:
      return null;
  }
}

/**
 * `ast` is the parsed block that contains `target.node`. With `blocks` (later calls),
 * loops and try/catch arms are conditions too, and so is a non-static class field's initialiser
 * (it runs for each instance).
 */
export function enclosingConditions(ast: BabelFile, target: NodeRef, options: { blocks?: boolean; fold?: ConditionFold } = {}): ConditionFact[] {
  const ancestors = pathTo(ast, target.node);
  if (ancestors === null) return [];
  const chain = [...ancestors, target.node];
  const file = target.file;
  const out: ConditionFact[] = [];
  // `skips`: for which value of the test the node does not run (an init's conditions, A2).
  const test = (kind: ConditionFact["kind"], node: BabelNode, skips?: (v: FoldedTest["value"]) => boolean): void => {
    const fact: ConditionFact = { kind, text: textOf(ast, node), location: locOf(file, node) };
    const folded = skips !== undefined && options.fold !== undefined ? options.fold(node) : null;
    out.push(folded !== null && skips !== undefined && skips(folded.value) ? { ...fact, never: folded.written } : fact);
  };

  for (let i = 0; i < chain.length - 1; i++) {
    const a = chain[i] as BabelNode;
    const child = chain[i + 1] as BabelNode;
    const stmts = statementList(a);
    if (stmts) {
      const at = stmts.indexOf(child);
      for (let k = 0; k < at; k++) {
        const t = earlyExitTest(stmts[k] as BabelNode);
        if (t) test("early-return", t, TRUTHY);
      }
    }
    if (options.blocks === true) {
      const b = blockCondition(ast, file, a, child);
      if (b !== null) out.push(b);
      if ((a.type === "ClassProperty" || a.type === "ClassPrivateProperty" || a.type === "ClassAccessorProperty") && !a.static && child === a.value) {
        const key = a.key.type === "PrivateName" ? `#${a.key.id.name}` : (keyName(a.key as BabelNode, Boolean((a as { computed?: boolean }).computed)) ?? textOf(ast, a.key as BabelNode));
        out.push({ kind: "function", text: key, location: locOf(file, a) });
      }
    }
    switch (a.type) {
      case "IfStatement":
        if (child === a.consequent) test("if", a.test as BabelNode, FALSY);
        else if (child === a.alternate) test("else", a.test as BabelNode, TRUTHY);
        break;
      case "ConditionalExpression":
        if (child === a.consequent || child === a.alternate) test(inJsxContainer(chain, i) ? "jsx-conditional" : "ternary", a.test as BabelNode, child === a.consequent ? FALSY : TRUTHY);
        break;
      case "LogicalExpression":
        if (child === a.right) {
          const kind = inJsxContainer(chain, i) ? "jsx-conditional" : a.operator === "&&" ? "logical-and" : a.operator === "||" ? "logical-or" : "nullish";
          test(kind, a.left as BabelNode, a.operator === "&&" ? FALSY : a.operator === "||" ? TRUTHY : NOT_NULLISH);
        }
        break;
      case "SwitchCase": {
        if ((a.consequent as BabelNode[]).includes(child)) {
          const sw = chain[i - 1] as BabelNode | undefined;
          const disc = sw?.type === "SwitchStatement" ? textOf(ast, sw.discriminant as BabelNode) : "";
          const caseText = a.test ? `case ${textOf(ast, a.test as BabelNode)}` : "default";
          out.push({ kind: "switch-case", text: clip(`${disc}: ${caseText}`), location: locOf(file, (a.test as BabelNode | null) ?? a) });
        }
        break;
      }
      default:
        if (isFunctionNode(a) && a !== target.node) {
          let p = i - 1;
          while (p >= 0 && unwrap(chain[p] as BabelNode) !== chain[p]) p--;
          out.push(functionCondition(file, ast, a, chain[p], chain[p - 1]));
        }
    }
  }
  return out;
}

const SWITCH_KINDS: ReadonlySet<ConditionFact["kind"]> = new Set(["if", "else", "ternary", "logical-and", "logical-or", "nullish", "early-return", "switch-case", "jsx-conditional"]);
const ENVIRONMENT_OR_FEATURE =
  /\b(?:process\.env|import\.meta\.env|NODE_ENV|__DEV__|DEV|PROD|isDev|isDevelopment|isProd|isProduction|isLocal|isStaging|isDebug|DEBUG|debug|isTest)\b|feature|flag|experiment|variant|rollout/i;

/**
 * Wording only: a condition whose text names the environment or a feature
 * flag (`if (import.meta.env.DEV)`, `isFeatureEnabled("replay") && ...`). It never decides whether a
 * call counts: every condition does (runsWheneverInitRuns); this only picks the words.
 */
export function isRunTimeSwitch(c: ConditionFact): boolean {
  return SWITCH_KINDS.has(c.kind) && ENVIRONMENT_OR_FEATURE.test(c.text);
}

/** A file's own syntax around a markup block (a script type that does not run at load, an event attribute, a template block, a component instance), as conditions. */
export function markupConditions(enclosing: readonly EnclosingContext[] | undefined, at: SourceLocation): ConditionFact[] {
  return (enclosing ?? []).map((e) => ({ kind: "markup", text: clip(e.text), location: e.location ?? at }));
}

const FUNCTION_KINDS: ReadonlySet<ConditionFact["kind"]> = new Set(["function", "callback"]);

function conditionKey(c: ConditionFact): string {
  return `${c.kind}\0${c.location.file}\0${c.location.startLine}\0${c.location.startColumn}\0${c.text}`;
}

/**
 * Whether a later call runs whenever the init runs, on load and unconditionally. In another file: only at the
 * top level of its module (no condition, loop, try/catch
 * arm, function, callback, handler or markup context of any kind). In the init's own file: within
 * the init's own context, adding nothing to it (the same enclosing functions, and every other
 * condition one that also encloses the init). A top-level call in the init's file therefore counts
 * only when the init itself runs on load, in no function: with the init in
 * `setup()`, the call may run long before it. Classifying a condition's text keeps missing forms, so no
 * condition is ever read as harmless by its words. Whether the call runs
 * after the init (source order, module order) is the caller's to check.
 */
export function runsWheneverInitRuns(call: readonly ConditionFact[], init: readonly ConditionFact[], sameFile: boolean): boolean {
  if (!sameFile) return call.length === 0;
  const initKeys = new Set(init.map(conditionKey));
  const fnCall = call.filter((c) => FUNCTION_KINDS.has(c.kind)).map(conditionKey);
  const fnInit = init.filter((c) => FUNCTION_KINDS.has(c.kind)).map(conditionKey);
  if (fnCall.length !== fnInit.length || fnCall.some((k, i) => k !== fnInit[i])) return false;
  return call.every((c) => initKeys.has(conditionKey(c)));
}

/**
 * The conditions that decide whether an init starts when its code loads: none for an element that a
 * component the framework renders on load renders (InitSite.renderedOnLoad), else the site's own.
 */
export function startConditions(site: Pick<InitSite, "conditions" | "renderedOnLoad">): readonly ConditionFact[] {
  return site.renderedOnLoad === undefined ? site.conditions : [];
}

/** "when <function> runs", "only when <expr>", ...: how a report names the condition a call runs under. */
export function conditionWording(c: ConditionFact): string {
  switch (c.kind) {
    case "function":
      return `only when ${c.text} runs`;
    case "callback":
      return `only when the function given to ${c.text} runs`;
    case "else":
      return `only when this is false: ${c.text}`;
    case "early-return":
      return `only when this is false (an early exit before it): ${c.text}`;
    case "loop":
      return `only inside the loop ${c.text}`;
    case "try":
      return "only when nothing before it in the try block throws";
    case "catch":
      return `only when an error is caught: ${c.text}`;
    case "markup":
      return `only when the page runs it: ${c.text}`;
    default:
      return isRunTimeSwitch(c) ? `only in builds or for users where this holds: ${c.text}` : `only when ${c.text}`;
  }
}
