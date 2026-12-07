// How a PostHog setup's project key reaches it, read narrowly for --resolve-remote.
//
// The scan's resolver follows names further than a project key may be taken from (a `let` never
// reassigned, an import from another file). A key is used only when it is written at the setup itself
// (the init's key argument or the provider's apiKey prop) or comes through one `const` in the same file
// and script block, declared in the module itself or in the same function as the setup, whose
// initialiser is the `phc_` text or the environment read the resolver found. Anything else keeps the
// setup "depends on dashboard", with the reason.

import { blockHolding, extractMarkup, wholeFileBlock } from "../extract/extract.ts";
import { parseBlock } from "../parse/parse.ts";
import { classifyFile } from "../walk/walk.ts";
import type { RelPath, ResolvedInit, SourceLocation } from "../types.ts";

export type ReadText = (file: RelPath) => string | null;

const MARKUP = new Set(["vue", "svelte", "astro", "html", "template"]);

type Node = { type: string; loc?: { start: { line: number; column: number }; end: { line: number; column: number } }; [k: string]: unknown };

const FUNCTION_TYPES = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression", "ObjectMethod", "ClassMethod", "ClassPrivateMethod"]);

function contains(n: Node, l: SourceLocation): boolean {
  const s = n.loc?.start;
  const e = n.loc?.end;
  if (s === undefined || e === undefined) return false;
  const after = l.startLine > s.line || (l.startLine === s.line && l.startColumn - 1 >= s.column);
  const before = l.startLine < e.line || (l.startLine === e.line && l.startColumn - 1 < e.column);
  return after && before;
}

/** Every node, with its ancestors (outermost first). */
function walk(root: Node, visit: (n: Node, ancestors: readonly Node[]) => void): void {
  const stack: Node[] = [];
  const go = (n: unknown): void => {
    if (n === null || typeof n !== "object") return;
    if (Array.isArray(n)) {
      for (const x of n) go(x);
      return;
    }
    const node = n as Node;
    if (typeof node.type !== "string") return;
    visit(node, stack);
    stack.push(node);
    for (const [k, v] of Object.entries(node)) if (k !== "loc" && k !== "leadingComments" && k !== "trailingComments" && k !== "innerComments" && k !== "extra") go(v);
    stack.pop();
  };
  go(root);
}

function innermostFunction(ancestors: readonly Node[]): Node | null {
  for (let i = ancestors.length - 1; i >= 0; i--) if (FUNCTION_TYPES.has((ancestors[i] as Node).type)) return ancestors[i] as Node;
  return null;
}

const NOT_FOLLOWED = "the key comes from another file, through more than one name or through a variable that is not a const of this file, which the scan does not take a project key from";

/** Null when the setup's key is read for certain (see the file's head); else why not. */
export function keyChainProblem(init: ResolvedInit, readText: ReadText): string | null {
  const k = init.site.key;
  if (k === null) return "no project key found for this setup";
  const origin = k.origin;
  if (origin.via.length === 0) return null;
  const file = init.site.location.file;
  const use = origin.via[0] as SourceLocation;
  if (origin.via.length > 1 || origin.at.file !== file || use.file !== file) return NOT_FOLLOWED;
  const text = readText(file);
  if (text === null) return NOT_FOLLOWED;
  const kind = classifyFile(file);
  const blocks = MARKUP.has(kind) ? extractMarkup(file, kind, text).scripts : [wholeFileBlock(file, kind, text)];
  const block = blockHolding(blocks, origin.at);
  if (block === null || block !== blockHolding(blocks, init.site.location) || block !== blockHolding(blocks, use)) return NOT_FOLLOWED;
  const parsed = parseBlock(block);
  if (!parsed.ok) return NOT_FOLLOWED;
  let declared: { ok: boolean; fn: Node | null } | null = null;
  let setupFunction: Node | null | undefined;
  const root = (parsed.ast as unknown as { program: Node }).program;
  walk(root, (n, ancestors) => {
    if (setupFunction === undefined && contains(n, init.site.location) && n.loc?.start.line === init.site.location.startLine && n.loc.start.column + 1 === init.site.location.startColumn) {
      setupFunction = innermostFunction(ancestors);
    }
    if (n.type !== "VariableDeclarator") return;
    const initNode = n["init"] as Node | null;
    const at = initNode?.loc?.start;
    if (at === undefined || at.line !== origin.at.startLine || at.column + 1 !== origin.at.startColumn) return;
    const decl = ancestors[ancestors.length - 1];
    const id = n["id"] as Node;
    declared = { ok: decl?.type === "VariableDeclaration" && decl["kind"] === "const" && id.type === "Identifier", fn: innermostFunction(ancestors) };
  });
  const d = declared as ({ ok: boolean; fn: Node | null } | null);
  if (d === null || !d.ok || setupFunction === undefined) return NOT_FOLLOWED;
  // The const and the setup run in the same function, or both in the module itself (a block or a
  // try around them changes nothing: the resolver tied the name to this const); a const of the module
  // read inside a function holds the same value there.
  if (d.fn !== setupFunction && d.fn !== null) return NOT_FOLLOWED;
  return null;
}
