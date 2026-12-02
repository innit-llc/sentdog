// The real comments of a file, and which comment form can be written above a line. Used by
// suppression comments and the terminal's "If this is intended:" line only; nothing here decides a
// finding.
//
// Contract:
// - A comment is what the file's own syntax makes one: for JavaScript and TypeScript (whole files,
//   and the script blocks, frontmatter and expressions of markup files) the parser's comment list;
//   for markup the HTML comments the markup scanner skips; for deployment files (dotenv, YAML,
//   Dockerfiles) a `#` comment. Text inside a string, a template literal, JSX text, an attribute or
//   HTML text is never a comment. Other files (package.json, lockfiles) have none.
// - Deployment files, by dialect: a Dockerfile has whole-line comments only, and none in a heredoc's
//   body. dotenv: a whole line, or after a space or tab in an unquoted value; a quoted value (which
//   may span lines) ends at its closing quote, and a backslash escapes the next character in it.
//   YAML: a whole line, or after a space or tab outside a quoted scalar; a double-quoted scalar
//   honours backslash escapes and a single-quoted one `''`, either may span lines, and a quote opens
//   a scalar only where one can start (`it's` is plain text); the lines of a block scalar (`key: |`,
//   `key: >-`) are its content, never comments. Where readers differ, the reading with fewer
//   comments is taken (a comment missed shows a finding; a comment invented would hide one).
// - Each comment says whether code shares its first line (before it) or its last line (after it).
//   The braces of a JSX comment, `{/* ... */}`, are not code, nor another comment on the line.
// - The form above a line: `{/* */}` only where the line starts inside the children of a JSX
//   element; `//` elsewhere in JavaScript and TypeScript (before the root element of `return (`
//   too); `<!-- -->` in markup outside scripts; `#` in deployment files; none where no comment can
//   stand on a line of its own (inside an HTML start tag, a file without comments).
// - literalSpans: where a line inserted above would land inside text the file keeps (a template
//   literal, a string, a block or HTML comment, a raw-text element such as <textarea>, a Vue or
//   Svelte expression, a YAML block scalar, a quoted dotenv or YAML value, a Dockerfile heredoc).
// - Never throws for bad input: a file that does not parse has no comments.

import type { Comment, File as BabelFile } from "@babel/types";
import { markupComments, wholeFileBlock } from "../extract/extract.ts";
import { parseBlock } from "../parse/parse.ts";
import { classifyFile } from "../walk/walk.ts";
import type { FileKind, RelPath, ScriptBlock } from "../types.ts";

/** A position: 1-based line, 0-based column. */
export interface Pos {
  line: number;
  col0: number;
}

/** One comment as written. */
export interface CommentSpan {
  /** The comment's text without its delimiters. */
  text: string;
  /** Where `text` starts. */
  textStart: Pos;
  start: Pos;
  /** Exclusive. */
  end: Pos;
  /** Code on the comment's first line before it. */
  codeBefore: boolean;
  /** Code on the comment's last line after it. */
  codeAfter: boolean;
}

/** The comment form that can be written on a line of its own above a line. */
export type CommentForm = "line" | "jsx" | "html" | "hash";

const SCRIPT_KINDS: ReadonlySet<FileKind> = new Set(["js", "jsx", "ts", "tsx"]);
const MARKUP_KINDS: ReadonlySet<FileKind> = new Set(["vue", "svelte", "astro", "html", "template"]);
const DOCKERFILE = /^(?:Dockerfile|Containerfile)(?:\..*)?$|\.[Dd]ockerfile$/;

function cmp(a: Pos, b: Pos): number {
  return a.line - b.line || a.col0 - b.col0;
}

function lineStarts(text: string): number[] {
  const out = [0];
  for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) out.push(i + 1);
  return out;
}

function offsetOf(starts: readonly number[], p: Pos): number {
  return (starts[p.line - 1] ?? 0) + p.col0;
}

/** Whether code shares the lines of a comment from `start` to `end` (a JSX comment's braces are not code). */
function neighbours(lines: readonly string[], start: Pos, end: Pos): { codeBefore: boolean; codeAfter: boolean } {
  // Another comment on the line is not code (a block comment before a suppression comment, both alone on the line).
  const others = (t: string): string => t.replace(/\{\s*\/\*.*?\*\/\s*\}|\/\*.*?\*\/|<!--.*?-->/g, "");
  let before = others((lines[start.line - 1] ?? "").slice(0, start.col0)).trimEnd();
  let after = others((lines[end.line - 1] ?? "").slice(end.col0).replace(/\r$/, "")).trimStart();
  if (before.endsWith("{") && after.startsWith("}")) {
    before = before.slice(0, -1);
    after = after.slice(1);
  }
  return { codeBefore: before.trim() !== "", codeAfter: after.trim() !== "" };
}

type Parsed = { block: ScriptBlock; ast: BabelFile };

function parsed(block: ScriptBlock): Parsed | null {
  const outcome = parseBlock(block);
  return outcome.ok ? { block, ast: outcome.ast } : null;
}

function babelComments(p: Parsed, lines: readonly string[]): CommentSpan[] {
  const out: CommentSpan[] = [];
  for (const c of (p.ast.comments ?? []) as Comment[]) {
    if (c.loc === null || c.loc === undefined) continue;
    const start = { line: c.loc.start.line, col0: c.loc.start.column };
    const end = { line: c.loc.end.line, col0: c.loc.end.column };
    out.push({ text: c.value, textStart: { line: start.line, col0: start.col0 + 2 }, start, end, ...neighbours(lines, start, end) });
  }
  return out;
}

/** A line of text the file keeps that a line inserted above `line` would land in, and where that text starts. */
export interface LiteralSpan {
  start: Pos;
  /** Exclusive. */
  end: Pos;
  /** What the text is, for the terminal ("a template literal"). */
  what: string;
}

type Dialect = "dockerfile" | "dotenv" | "yaml";

function dialectOf(file: RelPath): Dialect {
  const base = file.slice(file.lastIndexOf("/") + 1);
  if (DOCKERFILE.test(base)) return "dockerfile";
  return /\.ya?ml$/.test(base) ? "yaml" : "dotenv";
}

function indentOf(line: string): number {
  return line.length - line.replace(/^ +/, "").length;
}

/**
 * The end (index after the closing quote) of a quoted value that starts at `from` with quote `q` on
 * `line`; -1 when it does not close on the line. `yaml`: a single-quoted scalar escapes `'` as `''`
 * and has no backslash escape; otherwise a backslash escapes the next character.
 */
function quoteEnd(line: string, from: number, q: string, yaml: boolean): number {
  for (let j = from; j < line.length; j++) {
    const c = line[j];
    if (c === "\\" && !(yaml && q === "'")) j += 1;
    else if (c === q) {
      if (yaml && q === "'" && line[j + 1] === "'") j += 1;
      else return j + 1;
    }
  }
  return -1;
}

/** The column of a `#` comment on `line` from `from` (after a space or tab, or at the line's start), outside quotes the dialect opens; -1 when none. */
function trailingHash(line: string, from: number, yaml: boolean): { at: number; open: string | null; openedAt: number } {
  for (let j = from; j < line.length; j++) {
    const c = line[j] as string;
    if (c === "#" && (j === 0 || /[ \t]/.test(line[j - 1] as string))) return { at: j, open: null, openedAt: -1 };
    if (yaml && (c === '"' || c === "'")) {
      // A quote opens a scalar only where one can start: after `:`, `-`, `?`, `[`, `{`, `,`, a tag or an anchor, or at the line's start.
      const before = line.slice(0, j);
      const prev = before.trimEnd();
      const starts = (j === 0 || /[\s[{,]$/.test(before)) && (prev === "" || /(?:^|\s)[-?]$|[:[{,]$|(?:^|\s)[!&]\S*$/.test(prev));
      if (!starts) continue;
      const end = quoteEnd(line, j + 1, c, true);
      if (end === -1) return { at: -1, open: c, openedAt: j };
      j = end - 1;
    }
  }
  return { at: -1, open: null, openedAt: -1 };
}

const DOTENV_ASSIGN = /^\s*(?:export\s+)?[A-Za-z_][A-Za-z0-9_.-]*\s*[=:]\s*/;
const YAML_BLOCK_HEADER = /([|>])([-+]?[1-9]?|[1-9][-+])$/;
const HEREDOC = /(?<!<)<<(-?)\s*(["']?)([A-Za-z_][A-Za-z0-9_]*)\2/g;

/** The `#` comments of a deployment file, and the spans of text a line inserted inside would join. */
function deployRead(file: RelPath, lines: readonly string[]): { comments: CommentSpan[]; literals: LiteralSpan[] } {
  const dialect = dialectOf(file);
  const comments: CommentSpan[] = [];
  const literals: LiteralSpan[] = [];
  const push = (i: number, line: string, at: number): void => {
    comments.push({ text: line.slice(at + 1), textStart: { line: i + 1, col0: at + 1 }, start: { line: i + 1, col0: at }, end: { line: i + 1, col0: line.length }, codeBefore: line.slice(0, at).trim() !== "", codeAfter: false });
  };
  // Open constructs carried from line to line.
  let quote: { q: string; from: Pos; what: string } | null = null;
  let block: { parent: number; content: number | null; from: Pos } | null = null;
  let heredocs: { word: string; tabs: boolean; from: Pos }[] = [];
  const close = (from: Pos, i: number, col0: number, what: string): void => {
    if (i + 1 > from.line) literals.push({ start: from, end: { line: i + 1, col0 }, what });
  };
  for (const [i, raw] of lines.entries()) {
    const line = raw.replace(/\r$/, "");
    if (dialect === "dockerfile") {
      const doc = heredocs[0];
      if (doc !== undefined) {
        if ((doc.tabs ? line.replace(/^\t+/, "") : line) === doc.word) {
          heredocs.shift();
          close(doc.from, i, 0, "a heredoc");
        }
        continue;
      }
      if (/^\s*#/.test(line)) {
        push(i, line, line.indexOf("#"));
        continue;
      }
      heredocs = [...line.matchAll(HEREDOC)].map((m) => ({ word: m[3] as string, tabs: m[1] === "-", from: { line: i + 1, col0: m.index } }));
      continue;
    }
    if (block !== null) {
      const ind = indentOf(line);
      const content = line.trim() === "" || (block.content === null ? ind > block.parent : ind >= block.content);
      if (content) {
        if (block.content === null && line.trim() !== "") block.content = ind;
        continue;
      }
      close(block.from, i, 0, "a YAML block scalar");
      block = null;
    }
    let from = 0;
    if (quote !== null) {
      const end = quoteEnd(line, 0, quote.q, dialect === "yaml");
      if (end === -1) continue;
      close(quote.from, i, end, quote.what);
      quote = null;
      from = end;
    } else if (/^\s*#/.test(line)) {
      push(i, line, line.indexOf("#"));
      continue;
    }
    let code = line;
    if (dialect === "dotenv") {
      if (from === 0) {
        const assign = DOTENV_ASSIGN.exec(line);
        if (assign === null) continue;
        from = assign[0].length;
        const q = line[from];
        if (q === '"' || q === "'" || q === "`") {
          const end = quoteEnd(line, from + 1, q, false);
          if (end === -1) {
            quote = { q, from: { line: i + 1, col0: from }, what: "a quoted value" };
            continue;
          }
          from = end;
        }
      }
      const at = trailingHash(line, from, false).at;
      if (at !== -1 && at > 0) push(i, line, at);
      continue;
    }
    const t = trailingHash(line, from, true);
    if (t.open !== null) {
      quote = { q: t.open, from: { line: i + 1, col0: t.openedAt }, what: "a quoted value" };
      continue;
    }
    if (t.at !== -1) {
      push(i, line, t.at);
      code = line.slice(0, t.at);
    }
    // A block scalar starts where `|` or `>` is the whole value of a key or sequence entry.
    const head = code.trimEnd();
    const m = YAML_BLOCK_HEADER.exec(head);
    if (m === null) continue;
    const before = head.slice(0, m.index).trimEnd().replace(/(?:^|\s)[!&]\S*$/, "").trimEnd();
    const lead = /^\s*(?:-\s+)*/.exec(line)?.[0].length ?? 0;
    let parent: number;
    if (before.endsWith(":")) parent = lead;
    else if (before === "" || /(?:^|\s)-$/.test(before)) parent = before === "" ? indentOf(line) - 1 : before.length - 1;
    else continue;
    const digit = /[1-9]/.exec(m[2] ?? "")?.[0];
    block = { parent, content: digit === undefined ? null : parent + Number(digit), from: { line: i + 1, col0: m.index } };
  }
  const last = lines.length;
  if (quote !== null) close(quote.from, last, 0, quote.what);
  if (block !== null) close(block.from, last, 0, "a YAML block scalar");
  for (const doc of heredocs) close(doc.from, last, 0, "a heredoc");
  return { comments, literals };
}

/** Every real comment of a file, in order. */
export function fileComments(file: RelPath, text: string): CommentSpan[] {
  const kind = classifyFile(file);
  const lines = text.split("\n");
  let out: CommentSpan[] = [];
  if (kind === "deploy") return deployRead(file, lines).comments;
  if (SCRIPT_KINDS.has(kind)) {
    const p = parsed(wholeFileBlock(file, kind, text));
    out = p === null ? [] : babelComments(p, lines);
  } else if (MARKUP_KINDS.has(kind)) {
    const m = markupComments(file, kind, text);
    const starts = lineStarts(text);
    for (const block of m.scripts) {
      const p = parsed(block);
      if (p !== null) out.push(...babelComments(p, lines));
    }
    for (const loc of m.comments) {
      const start = { line: loc.startLine, col0: loc.startColumn - 1 };
      const end = { line: loc.endLine, col0: loc.endColumn - 1 };
      const body = text.slice(offsetOf(starts, start) + 4, offsetOf(starts, end) - 3);
      out.push({ text: body, textStart: { line: start.line, col0: start.col0 + 4 }, start, end, ...neighbours(lines, start, end) });
    }
  }
  return out.sort((a, b) => cmp(a.start, b.start));
}

// ---------------------------------------------------------------------------------------------
// the comment form above a line

const SKIP_KEYS = new Set(["loc", "start", "end", "comments", "leadingComments", "trailingComments", "innerComments", "extra", "range", "tokens", "errors"]);

interface AstNode {
  type: string;
  loc?: { start: { line: number; column: number }; end: { line: number; column: number } } | null;
  [key: string]: unknown;
}

function isNode(v: unknown): v is AstNode {
  return typeof v === "object" && v !== null && typeof (v as { type?: unknown }).type === "string";
}

function startOf(n: AstNode): Pos {
  return { line: n.loc?.start.line ?? 0, col0: n.loc?.start.column ?? 0 };
}

function endOf(n: AstNode): Pos {
  return { line: n.loc?.end.line ?? 0, col0: n.loc?.end.column ?? 0 };
}

/** The nodes that hold `pos`, outermost first. */
function chainAt(root: AstNode, pos: Pos): AstNode[] {
  const chain: AstNode[] = [];
  let node: AstNode | null = root;
  while (node !== null) {
    chain.push(node);
    let next: AstNode | null = null;
    for (const [key, value] of Object.entries(node)) {
      if (SKIP_KEYS.has(key)) continue;
      for (const child of Array.isArray(value) ? value : [value]) {
        if (!isNode(child) || child.loc === null || child.loc === undefined) continue;
        if (cmp(startOf(child), pos) <= 0 && cmp(pos, endOf(child)) < 0) {
          next = child;
          break;
        }
      }
      if (next !== null) break;
    }
    node = next;
  }
  return chain;
}

/** Whether `pos` (the first character of a line) is in the children of a JSX element or fragment. */
function inJsxChildren(ast: BabelFile, pos: Pos): boolean {
  const chain = chainAt(ast.program as unknown as AstNode, pos);
  for (let i = chain.length - 1; i >= 0; i--) {
    const n = chain[i] as AstNode;
    if (n.type === "JSXText") return true;
    if (n.type === "JSXElement" || n.type === "JSXFragment") {
      const open = (n["openingElement"] ?? n["openingFragment"]) as AstNode | undefined;
      const close = (n["closingElement"] ?? n["closingFragment"]) as AstNode | null | undefined;
      // A line that starts at the closing tag is in the children too: a comment above it lands before the tag.
      if (open !== undefined && cmp(pos, endOf(open)) >= 0 && (close === null || close === undefined || cmp(pos, startOf(close)) <= 0)) return true;
    }
    // A node that starts at the line's first character is the line's own code: its parent decides.
    if (cmp(startOf(n), pos) === 0) continue;
    return false;
  }
  return false;
}

function blockEnd(block: ScriptBlock): Pos {
  const lines = block.code.split("\n");
  const last = lines[lines.length - 1] ?? "";
  return lines.length === 1 ? { line: block.startLine, col0: block.startColumn0 + last.length } : { line: block.startLine + lines.length - 1, col0: last.length };
}

function scriptForm(block: ScriptBlock, pos: Pos): CommentForm {
  const p = parsed(block);
  return p !== null && inJsxChildren(p.ast, pos) ? "jsx" : "line";
}

/** The comment form that can stand on its own line directly above `line` of `file`; null when none can. */
export function commentFormAbove(file: RelPath, text: string, line: number): CommentForm | null {
  const kind = classifyFile(file);
  if (kind === "deploy") return "hash";
  const lineText = text.split("\n")[line - 1];
  if (lineText === undefined) return null;
  const pos: Pos = { line, col0: lineText.length - lineText.trimStart().length };
  if (SCRIPT_KINDS.has(kind)) return scriptForm(wholeFileBlock(file, kind, text), pos);
  if (!MARKUP_KINDS.has(kind)) return null;
  const m = markupComments(file, kind, text);
  const block = m.scripts.find((b) => cmp({ line: b.startLine, col0: b.startColumn0 }, pos) <= 0 && cmp(pos, blockEnd(b)) < 0);
  if (block !== undefined) return scriptForm(block, pos);
  // Inside a start tag that spans lines, no comment can stand on a line of its own.
  const inTag = m.elements.some((e) => {
    const s = { line: e.location.startLine, col0: e.location.startColumn - 1 };
    const t = { line: e.location.endLine, col0: e.location.endColumn - 1 };
    return cmp(s, pos) < 0 && cmp(pos, t) < 0;
  });
  return inTag ? null : "html";
}

// ---------------------------------------------------------------------------------------------
// text a line inserted above another would join

/** Multi-line template literals, strings and block comments of a parsed block, in file positions. */
function astLiterals(p: Parsed): LiteralSpan[] {
  const out: LiteralSpan[] = [];
  for (const c of (p.ast.comments ?? []) as Comment[]) {
    if (c.loc !== null && c.loc !== undefined && c.type === "CommentBlock" && c.loc.end.line > c.loc.start.line) {
      out.push({ start: { line: c.loc.start.line, col0: c.loc.start.column }, end: { line: c.loc.end.line, col0: c.loc.end.column }, what: "a block comment" });
    }
  }
  const walk = (n: AstNode): void => {
    if (n.loc !== null && n.loc !== undefined && n.loc.end.line > n.loc.start.line) {
      if (n.type === "TemplateLiteral") {
        // A line that starts in the template's text (not in a `${}`): the closing delimiter's column is in it too.
        for (const q of (n["quasis"] ?? []) as AstNode[]) {
          if (q.loc === null || q.loc === undefined || q.loc.end.line === q.loc.start.line) continue;
          out.push({ start: startOf(n), end: { line: q.loc.end.line, col0: q.loc.end.column + 1 }, what: "a template literal" });
        }
      } else if (n.type === "StringLiteral" || n.type === "DirectiveLiteral") out.push({ start: startOf(n), end: endOf(n), what: "a string" });
    }
    for (const [key, value] of Object.entries(n)) {
      if (SKIP_KEYS.has(key)) continue;
      for (const child of Array.isArray(value) ? value : [value]) if (isNode(child)) walk(child);
    }
  };
  walk(p.ast.program as unknown as AstNode);
  return out;
}

/**
 * The spans of text the file keeps (see the contract) that cross a line break: a line inserted at
 * the start of a line strictly inside one (`start < (line, 0) < end`) would become part of it.
 */
export function literalSpans(file: RelPath, text: string): LiteralSpan[] {
  const kind = classifyFile(file);
  const lines = text.split("\n");
  if (kind === "deploy") return deployRead(file, lines).literals;
  const out: LiteralSpan[] = [];
  if (SCRIPT_KINDS.has(kind)) {
    const p = parsed(wholeFileBlock(file, kind, text));
    if (p !== null) out.push(...astLiterals(p));
  } else if (MARKUP_KINDS.has(kind)) {
    const m = markupComments(file, kind, text);
    for (const block of m.scripts) {
      const p = parsed(block);
      if (p !== null) out.push(...astLiterals(p));
    }
    for (const loc of m.comments) out.push({ start: { line: loc.startLine, col0: loc.startColumn - 1 }, end: { line: loc.endLine, col0: loc.endColumn - 1 }, what: "an HTML comment" });
    for (const t of m.literalText) out.push({ start: { line: t.location.startLine, col0: t.location.startColumn - 1 }, end: { line: t.location.endLine, col0: t.location.endColumn - 1 + (t.delimited ? 0 : 1) }, what: t.what });
  }
  return out.filter((x) => x.end.line > x.start.line).sort((a, b) => cmp(a.start, b.start));
}

/** The outermost span that `line` starts inside of; null when none. */
export function insideAt(spans: readonly LiteralSpan[], line: number): LiteralSpan | null {
  const p: Pos = { line, col0: 0 };
  return spans.find((x) => cmp(x.start, p) < 0 && cmp(p, x.end) < 0) ?? null;
}
