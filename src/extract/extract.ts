// Stage 3: take <script> blocks and element attributes out of markup files.
//
// Contract:
// - Handles FileKind "vue" | "svelte" | "astro" | "html" | "template". A small scanner, not a full
//   HTML parser: tracks `{}` depth per file kind and the double-escape state of <script> content.
// - Every ScriptBlock carries its start position in the original file, so AST positions are
//   original-file positions without remapping.
// - ElementFact.source is "markup". Classes and attributes are kept for markers; <script src> sets
//   scriptSrc.
// - A file that cannot be scanned is returned with a FileNotRead in `problems`, never thrown.
//
// What the scanner does, by kind:
// - html, template: elements and attributes; raw-text elements (script, style, textarea, title,
//   xmp, iframe, noembed, noframes, noscript, plaintext) are not scanned inside; <script> content
//   follows the HTML script-data states, including "escaped" and "double escaped" (a `<script>`
//   inside `<!-- -->` inside a script does not end it). Server template tags ({{ }}, {% %}, {# #},
//   <% %>, <? ?>, ${ }, FreeMarker <#...>, Blade @if in .blade.php) are skipped as units; inside a
//   <script>, output tags become a same-length placeholder identifier so the code parses with its
//   positions intact, comment tags become spaces, and a control tag (if, for, end, ...) in code
//   position stops the block with a FileNotRead: the condition would otherwise be lost.
// - vue: top-level blocks (<template>, <script>, <style>, custom blocks) as compiler-sfc reads them
//   (raw text ends at the first `</name`); elements inside <template> are scanned; a <script> inside
//   <template> is dropped by Vue and is not read; <template lang="pug"> is listed as not read.
// - svelte, astro: `{}` in a start tag is an expression (`class={a > b ? 'x' : 'y'}` does not end the
//   tag at `>`); Svelte blocks ({#if}, {#each}, ...) and Astro text expressions are tracked so a
//   <script> inside one carries that context. Astro frontmatter is one TypeScript block. In an Astro
//   text expression, where the expression is code (not inside an element written in it), string and
//   template literals and JavaScript comments are skipped as units: `{"<!-- x -->"}` holds no HTML
//   comment and `{'<script>'}` no script. A quote that does not close on its line is not a literal.
// - Inline event handlers (HTML `on*="..."`, Vue `@x` / `v-on:x`, Svelte `on:x={...}` and
//   `onx={...}`) become "event-attribute" blocks, unless the value holds a character reference or a
//   server template tag (it stays in the element's attributes either way).
//
// Every block from this module also carries `enclosing` (a MarkupScriptBlock): the contexts the
// file's own syntax puts around it (a server template, a template condition, a component instance,
// an event handler). They are not visible in the script's AST, and a rule that asks "does this run
// at page load?" (CN-001) must treat a block with any of them as not running unconditionally.

import type { ElementFact, EnclosingContext, ExtractResult, FileKind, FileNotRead, RelPath, ScriptBlock, ScriptLang, SourceLocation } from "../types.ts";

export type { EnclosingContext } from "../types.ts";

/** A ScriptBlock from markup, with the contexts its file puts around it. */
export interface MarkupScriptBlock extends ScriptBlock {
  enclosing: EnclosingContext[];
}

const MARKUP_KINDS: ReadonlySet<FileKind> = new Set(["vue", "svelte", "astro", "html", "template"]);

/** HTML elements that have no end tag (an element written in an Astro expression without one does not open). */
const VOID: ReadonlySet<string> = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "keygen", "link", "meta", "param", "source", "track", "wbr"]);

const RAW_TEXT: ReadonlySet<string> = new Set([
  "script",
  "style",
  "textarea",
  "title",
  "xmp",
  "iframe",
  "noembed",
  "noframes",
  "noscript",
  "plaintext",
]);

const JS_TYPES: ReadonlySet<string> = new Set([
  "",
  "text/javascript",
  "application/javascript",
  "text/ecmascript",
  "application/ecmascript",
  "application/x-javascript",
  "text/x-javascript",
  "text/jscript",
  "module",
  "text/babel",
  "text/jsx",
  "text/partytown",
]);

/** The JavaScript MIME type essences a browser runs as a classic script (HTML, "JavaScript MIME type"). */
const BROWSER_JS_TYPES: ReadonlySet<string> = new Set([
  "",
  "text/javascript",
  "application/javascript",
  "application/ecmascript",
  "application/x-ecmascript",
  "application/x-javascript",
  "text/ecmascript",
  "text/javascript1.0",
  "text/javascript1.1",
  "text/javascript1.2",
  "text/javascript1.3",
  "text/javascript1.4",
  "text/javascript1.5",
  "text/jscript",
  "text/livescript",
  "text/x-ecmascript",
  "text/x-javascript",
]);

/**
 * Whether the browser runs a `<script>` when the page loads: no `type`, a
 * JavaScript type, or `module`; never `nomodule` (modern browsers skip it), and never another type
 * (`text/plain` for a consent manager, `text/babel`, `text/partytown`), which some other code runs later.
 */
/**
 * The innermost of `blocks` that holds a location (original-file coordinates), or null: a script
 * element's inline code written in JSX is a block inside its file's.
 */
export function blockHolding(blocks: Iterable<ScriptBlock>, l: SourceLocation): ScriptBlock | null {
  let found: ScriptBlock | null = null;
  for (const block of blocks) {
    const lines = block.code.split("\n");
    const endLine = block.startLine + lines.length - 1;
    const last = lines[lines.length - 1] ?? "";
    const endColumn0 = lines.length === 1 ? block.startColumn0 + last.length : last.length;
    const col0 = l.startColumn - 1;
    const afterStart = l.startLine > block.startLine || (l.startLine === block.startLine && col0 >= block.startColumn0);
    const beforeEnd = l.startLine < endLine || (l.startLine === endLine && col0 <= endColumn0);
    const inner = found === null || block.startLine > found.startLine || (block.startLine === found.startLine && block.startColumn0 > found.startColumn0);
    if (afterStart && beforeEnd && inner) found = block;
  }
  return found;
}

export function scriptRunsAtLoad(type: string | null, nomodule: boolean): boolean {
  const essence = (type ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (essence === "module") return true;
  return !nomodule && BROWSER_JS_TYPES.has(essence);
}

/**
 * Whether a `<script>` with this `type` attribute is read as code: a JavaScript type, or a consent
 * manager's `text/plain` on an element it marks (a `data-*` or `class` attribute), which it runs later.
 */
export function scriptTypeRead(type: string, consentMarked: boolean): boolean {
  const essence = (type.split(";")[0] ?? "").trim().toLowerCase();
  return JS_TYPES.has(essence) || (essence === "text/plain" && consentMarked);
}

/** Attributes that make an element render only under a condition (template engines and frameworks). */
const CONDITIONAL_ATTRIBUTES: ReadonlySet<string> = new Set([
  "th:if",
  "th:unless",
  "th:each",
  "th:switch",
  "th:case",
  "data-th-if",
  "data-th-unless",
  "data-th-each",
  ":if",
  ":for",
  "v-if",
  "v-else-if",
  "v-else",
  "v-for",
  "v-show",
  "*ngif",
  "*ngfor",
  "x-if",
  "x-for",
]);

const SERVER_TEMPLATE_HINT = /\{%|<%|<\?php|<\?=|\{\{[#/^]|\{\{-?\s*(?:if|range|with|define|block|end)\b|<\/?#[a-z]/i;
const CHARACTER_REFERENCE = /&(?:#\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);/i;

function isLetter(c: string | undefined): boolean {
  return c !== undefined && ((c >= "a" && c <= "z") || (c >= "A" && c <= "Z"));
}

function isSpace(c: string | undefined): boolean {
  return c === " " || c === "\t" || c === "\n" || c === "\r" || c === "\f";
}

function cut(text: string): string {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > 120 ? `${one.slice(0, 117)}...` : one;
}

/** Line starts, with the line terminators JavaScript uses (so markup and Babel agree on line numbers). */
class Lines {
  private readonly starts: number[] = [0];
  constructor(text: string) {
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      // Lines end at LF, CR and CRLF, as editors, GitHub and the parsed blocks count them (not U+2028 / U+2029).
      if (c === 0x0a) this.starts.push(i + 1);
      else if (c === 0x0d && text.charCodeAt(i + 1) !== 0x0a) this.starts.push(i + 1);
    }
  }
  /** 1-based line and 0-based column of an offset. */
  at(offset: number): { line: number; col0: number } {
    let lo = 0;
    let hi = this.starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((this.starts[mid] ?? 0) <= offset) lo = mid;
      else hi = mid - 1;
    }
    return { line: lo + 1, col0: offset - (this.starts[lo] ?? 0) };
  }
}

interface TemplateTag {
  start: number;
  end: number;
  /** The opening delimiter: "{{{", "{{", "{%", "{#", "<%", "<?", "<#", "</#", "[#", "[/#", "${", "@". */
  open: string;
  inner: string;
}

type TagRole = "open" | "close" | "middle" | "output" | "comment";

interface TagMeaning {
  role: TagRole;
  key: string;
  count: number;
}

const JINJA_CONDITIONAL = new Set(["if", "for", "unless", "case", "ifequal", "ifnotequal", "ifchanged", "macro", "call", "comment", "capture", "tablerow"]);
const JINJA_MIDDLE = new Set(["elif", "else", "elsif", "when", "empty"]);
const GO_OPEN = new Set(["if", "range", "with", "define", "block"]);
const FTL_OPEN = new Set(["if", "list", "items", "macro", "function", "switch", "attempt"]);
const FTL_MIDDLE = new Set(["else", "elseif", "case", "default", "sep", "recover"]);
const BLADE_OPEN = new Set([
  "if",
  "unless",
  "isset",
  "empty",
  "auth",
  "guest",
  "production",
  "env",
  "foreach",
  "for",
  "forelse",
  "while",
  "switch",
  "can",
  "cannot",
  "canany",
  "hassection",
  "sectionmissing",
  "once",
  "error",
]);
const BLADE_MIDDLE = new Set(["else", "elseif", "case", "default", "break"]);

function firstWord(s: string): string {
  return (/^\s*([A-Za-z_][\w]*)/.exec(s)?.[1] ?? "").toLowerCase();
}

function braceNet(code: string): number {
  let net = 0;
  for (const c of code) {
    if (c === "{") net += 1;
    else if (c === "}") net -= 1;
  }
  return net;
}

/** What a server template tag does to the structure around it. */
function meaningOf(tag: TemplateTag): TagMeaning {
  const out = (role: TagRole, key = "", count = 1): TagMeaning => ({ role, key, count });
  const inner = tag.inner.replace(/^[-+~]/, "").replace(/[-+~]$/, "");
  switch (tag.open) {
    case "{{{":
    case "${":
      return out("output");
    case "{#":
      return out("comment");
    case "{%": {
      const w = firstWord(inner);
      if (JINJA_CONDITIONAL.has(w)) return out("open", w);
      if (w.startsWith("end") && JINJA_CONDITIONAL.has(w.slice(3))) return out("close", w.slice(3));
      if (JINJA_MIDDLE.has(w)) return out("middle");
      return out("output");
    }
    case "{{": {
      const t = inner.trim();
      if (t.startsWith("!")) return out("comment");
      if (t.startsWith("#") || t.startsWith("^")) return t.length === 1 ? out("middle") : out("open", firstWord(t.slice(1)));
      if (t.startsWith("/")) return out("close", firstWord(t.slice(1)));
      const w = firstWord(t);
      if (w === "else") return out("middle");
      if (GO_OPEN.has(w)) return out("open", "go");
      if (w === "end") return out("close", "go");
      return out("output");
    }
    case "<%": {
      if (inner.startsWith("#") || inner.startsWith("--")) return out("comment");
      if (inner.startsWith("@") || inner.startsWith("!")) return out("output");
      const code = inner.replace(/^[=\-_]/, "").replace(/[-_]$/, "");
      if (code.includes("{") || code.includes("}")) {
        const net = braceNet(code);
        if (net > 0) return out("open", "brace", net);
        if (net < 0) return out("close", "brace", -net);
        return /^\s*\}/.test(code) ? out("middle") : out("output");
      }
      if (/^\s*end\b/.test(code)) return out("close", "ruby");
      if (/^\s*(?:else|elsif|when|rescue|ensure)\b/.test(code)) return out("middle");
      if (/^\s*(?:if|unless|case|while|until|for|cond)\b/.test(code) || /\bdo\s*(?:\|[^|]*\|)?\s*$/.test(code) || /->\s*$/.test(code)) {
        return out("open", "ruby");
      }
      return out("output");
    }
    case "<?": {
      const code = inner.replace(/^(?:php\b|=)/i, "");
      if (inner.startsWith("=")) return out("output");
      if (code.includes("{") || code.includes("}")) {
        const net = braceNet(code);
        if (net > 0) return out("open", "brace", net);
        if (net < 0) return out("close", "brace", -net);
        return /^\s*\}/.test(code) ? out("middle") : out("output");
      }
      if (/^\s*(?:endif|endforeach|endfor|endwhile|endswitch)\b/i.test(code)) return out("close", "php");
      if (/^\s*(?:else|elseif)\b/i.test(code)) return out("middle");
      if (/^\s*(?:if|foreach|for|while|switch)\b[\s\S]*:\s*$/i.test(code)) return out("open", "php");
      return out("output");
    }
    case "<#":
    case "[#": {
      const w = firstWord(inner);
      if (FTL_OPEN.has(w)) return out("open", `ftl-${w}`);
      if (FTL_MIDDLE.has(w)) return out("middle");
      return out("output");
    }
    case "</#":
    case "[/#":
      return out("close", `ftl-${firstWord(inner)}`);
    case "@": {
      const w = firstWord(inner);
      const hasArgs = /^\s*[A-Za-z_]\w*\s*\(/.test(inner);
      if (w === "empty" && !hasArgs) return out("middle");
      if (BLADE_OPEN.has(w)) return out("open", `blade-${w}`);
      if (w.startsWith("end") && BLADE_OPEN.has(w.slice(3))) return out("close", `blade-${w.slice(3)}`);
      if (BLADE_MIDDLE.has(w)) return out("middle");
      return out("output");
    }
    default:
      return out("output");
  }
}

/** Index after the `}` that closes the `{` at `i` (JavaScript strings and comments skipped), or -1. */
function skipBraces(s: string, i: number, to: number): number {
  let depth = 0;
  let j = i;
  while (j < to) {
    const c = s[j];
    if (c === '"' || c === "'" || c === "`") {
      j = skipString(s, j, to);
      continue;
    }
    if (c === "/" && s[j + 1] === "/") {
      const nl = s.indexOf("\n", j);
      j = nl === -1 || nl >= to ? to : nl;
      continue;
    }
    if (c === "/" && s[j + 1] === "*") {
      const close = s.indexOf("*/", j + 2);
      j = close === -1 || close >= to ? to : close + 2;
      continue;
    }
    if (c === "{") depth += 1;
    else if (c === "}") {
      depth -= 1;
      if (depth === 0) return j + 1;
    }
    j += 1;
  }
  return -1;
}

/**
 * The end of the JavaScript string literal, template literal or comment at `i` in an Astro text
 * expression; -1 when there is none there. A `"` or `'` string that meets a line break or the end
 * of the text is not taken as one (it may be a regular expression's quote), nor an unclosed
 * template literal or block comment.
 */
function jsUnitEnd(s: string, i: number, to: number): number {
  const c = s[i];
  if (c === '"' || c === "'") {
    for (let j = i + 1; j < to; j++) {
      const d = s[j];
      if (d === "\\") j += 1;
      else if (d === c) return j + 1;
      else if (d === "\n" || d === "\r") return -1;
    }
    return -1;
  }
  if (c === "`") {
    const end = skipString(s, i, to);
    return end >= to && s[to - 1] !== "`" ? -1 : end;
  }
  if (c === "/" && s[i + 1] === "/") {
    const nl = s.indexOf("\n", i);
    return nl === -1 || nl >= to ? to : nl;
  }
  if (c === "/" && s[i + 1] === "*") {
    const close = s.indexOf("*/", i + 2);
    return close === -1 || close >= to ? -1 : close + 2;
  }
  return -1;
}

function skipString(s: string, i: number, to: number): number {
  const quote = s[i];
  let j = i + 1;
  while (j < to) {
    const c = s[j];
    if (c === "\\") {
      j += 2;
      continue;
    }
    if (c === quote) return j + 1;
    if (quote === "`" && c === "$" && s[j + 1] === "{") {
      const end = skipBraces(s, j + 1, to);
      j = end === -1 ? to : end;
      continue;
    }
    if (quote !== "`" && c === "\n") return j;
    j += 1;
  }
  return to;
}

/** The server template tag starting at `i`, if any. `blade` enables @directives; `square` FreeMarker's [#...]. */
function templateTagAt(s: string, i: number, to: number, blade: boolean, square: boolean, dollar = true): TemplateTag | null {
  const c = s[i];
  const find = (open: string, close: string, innerFrom: number): TemplateTag | null => {
    const end = s.indexOf(close, innerFrom);
    if (end === -1 || end + close.length > to) return null;
    return { start: i, end: end + close.length, open, inner: s.slice(innerFrom, end) };
  };
  if (c === "{") {
    const n = s[i + 1];
    if (n === "{") return s[i + 2] === "{" ? find("{{{", "}}}", i + 3) : find("{{", "}}", i + 2);
    if (n === "%") return find("{%", "%}", i + 2);
    if (n === "#") return find("{#", "#}", i + 2);
    return null;
  }
  if (c === "<") {
    const n = s[i + 1];
    if (n === "%") return find("<%", "%>", i + 2);
    if (n === "?") return find("<?", "?>", i + 2);
    if (n === "#" && isLetter(s[i + 2])) return find("<#", ">", i + 2);
    if (n === "/" && s[i + 2] === "#" && isLetter(s[i + 3])) return find("</#", ">", i + 3);
    return null;
  }
  if (c === "$" && dollar && s[i + 1] === "{") {
    const end = skipBraces(s, i + 1, to);
    return end === -1 ? null : { start: i, end, open: "${", inner: s.slice(i + 2, end - 1) };
  }
  if (c === "[" && square) {
    if (s[i + 1] === "#" && isLetter(s[i + 2])) return find("[#", "]", i + 2);
    if (s[i + 1] === "/" && s[i + 2] === "#" && isLetter(s[i + 3])) return find("[/#", "]", i + 3);
    return null;
  }
  if (c === "@" && blade && isLetter(s[i + 1]) && !/[\w@]/.test(s[i - 1] ?? "")) {
    let j = i + 1;
    while (j < to && /\w/.test(s[j] ?? "")) j++;
    let k = j;
    while (k < to && (s[k] === " " || s[k] === "\t")) k++;
    if (s[k] === "(") {
      let depth = 0;
      for (let m = k; m < to; m++) {
        if (s[m] === "(") depth++;
        else if (s[m] === ")" && --depth === 0) return { start: i, end: m + 1, open: "@", inner: s.slice(i + 1, m + 1) };
      }
      return null;
    }
    return { start: i, end: j, open: "@", inner: s.slice(i + 1, j) };
  }
  return null;
}

interface Attr {
  name: string;
  value: string | null;
  raw: string;
  valueStart: number;
  brace: boolean;
  start: number;
  end: number;
}

interface StartTag {
  name: string;
  attrs: Attr[];
  start: number;
  end: number;
  selfClosing: boolean;
}

interface OpenEntry {
  key: string;
  context: EnclosingContext;
}

function decodeEntities(raw: string): string {
  return raw.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (_m, e: string) => {
    const lower = e.toLowerCase();
    if (lower.startsWith("#x")) return String.fromCodePoint(Number.parseInt(lower.slice(2), 16) || 0xfffd);
    if (lower.startsWith("#")) return String.fromCodePoint(Number.parseInt(lower.slice(1), 10) || 0xfffd);
    return { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " }[lower] ?? `&${e};`;
  });
}

type Mode = "top" | "vue-template";

class Scanner {
  readonly scripts: MarkupScriptBlock[] = [];
  readonly elements: ElementFact[] = [];
  readonly problems: FileNotRead[] = [];
  /** The HTML comments (`<!-- ... -->`, delimiters included) in markup, outside raw-text elements. */
  readonly comments: SourceLocation[] = [];
  /**
   * Text a line inserted inside would become part of (for the terminal's suppression hint): the
   * content of raw-text elements other than <script>, Vue `{{ }}`, Svelte `{...}`, and the literals
   * and comments of Astro text expressions (delimiters included for all but the first).
   */
  readonly literalText: { location: SourceLocation; what: string; delimited: boolean }[] = [];
  private readonly lines: Lines;
  private readonly templateAware: boolean;
  private readonly braceAttrs: boolean;
  private readonly blade: boolean;
  private readonly serverTemplate: boolean;
  private readonly componentLang: ScriptLang;
  /** Server template conditions and Svelte blocks open at the current position. */
  private readonly open: OpenEntry[] = [];
  /** Astro text expressions open at the current position. */
  private readonly braces: EnclosingContext[] = [];
  /** Per open Astro text expression, the elements written in it that are open (0: the position is code). */
  private readonly braceElements: number[] = [];
  private readonly file: RelPath;
  private readonly kind: FileKind;
  private readonly text: string;

  constructor(file: RelPath, kind: FileKind, text: string) {
    this.file = file;
    this.kind = kind;
    this.text = text;
    this.lines = new Lines(text);
    this.templateAware = kind === "html" || kind === "template";
    this.braceAttrs = kind === "svelte" || kind === "astro";
    this.blade = /\.blade\.php$/i.test(file);
    this.serverTemplate = kind === "template" || (kind === "html" && SERVER_TEMPLATE_HINT.test(text));
    const lang = /<script\b[^>]*?\blang\s*=\s*["']?(tsx|ts|typescript)\b/i.exec(text)?.[1]?.toLowerCase();
    this.componentLang = lang === "tsx" ? "tsx" : lang === undefined ? "js" : "ts";
  }

  private loc(start: number, end: number): SourceLocation {
    const a = this.lines.at(start);
    const b = this.lines.at(end);
    return { file: this.file, startLine: a.line, startColumn: a.col0 + 1, endLine: b.line, endColumn: b.col0 + 1 };
  }

  private problem(reason: FileNotRead["reason"], detail: string, at: number): void {
    const p = this.lines.at(at);
    this.problems.push({ file: this.file, reason, detail, line: p.line, column: p.col0 + 1 });
  }

  private tagAt(i: number, dollar = true): TemplateTag | null {
    return this.templateAware ? templateTagAt(this.text, i, this.text.length, this.blade, this.kind === "template", dollar) : null;
  }

  run(): void {
    let from = 0;
    if (this.kind === "astro") {
      const after = this.frontmatter();
      if (after === -1) return;
      from = after;
    }
    if (this.kind === "vue") this.vueTop();
    else this.markup(from, "top");
    if (/\.(?:php|phtml)$/i.test(this.file)) {
      const php = /<\?(?:php\b|=)/i.exec(this.text);
      if (php !== null) this.problem("unsupported-language", "PHP code is not parsed; only its <script> blocks and markup are read", php.index);
    }
  }

  // --- Astro frontmatter ---------------------------------------------------------------------

  private frontmatter(): number {
    const opening = /^﻿?\s*---[ \t]*(?:\r\n|\r|\n)/.exec(this.text);
    if (opening === null) return 0;
    const codeStart = opening[0].length;
    const fence = /(?:\r\n|\r|\n)---[ \t]*(?=\r\n|\r|\n|$)/g;
    fence.lastIndex = codeStart - 1;
    const close = fence.exec(this.text);
    if (close === null) {
      this.problem("syntax-error", "the frontmatter fence is not closed", codeStart - 1);
      return -1;
    }
    const code = this.text.slice(codeStart, Math.max(codeStart, close.index));
    if (code.trim() !== "") {
      const p = this.lines.at(codeStart);
      this.scripts.push({
        file: this.file,
        lang: "ts",
        code,
        startLine: p.line,
        startColumn0: p.col0,
        origin: "frontmatter",
        enclosing: [{ kind: "component-instance", text: "Astro frontmatter (runs for each render)", location: null }],
      });
    }
    return close.index + close[0].length;
  }

  // --- Vue single-file components --------------------------------------------------------------

  private vueTop(): void {
    const s = this.text;
    let i = 0;
    while (i < s.length) {
      const lt = s.indexOf("<", i);
      if (lt === -1) return;
      i = lt;
      if (s.startsWith("<!--", i)) {
        const end = s.indexOf("-->", i + 4);
        if (end !== -1) this.comments.push(this.loc(i, end + 3));
        i = end === -1 ? s.length : end + 3;
        continue;
      }
      if (!isLetter(s[i + 1])) {
        const gt = s.indexOf(">", i + 1);
        i = gt === -1 ? s.length : gt + 1;
        continue;
      }
      const tag = this.startTag(i);
      if (tag === null) return;
      const el = this.record(tag);
      const name = tag.name.toLowerCase();
      if (tag.selfClosing) {
        i = tag.end;
        continue;
      }
      if (name === "template") {
        const lang = this.attr(tag, "lang");
        if (lang !== null && lang !== "" && lang.toLowerCase() !== "html") {
          this.problem("unsupported-language", `a <template lang="${cut(lang)}"> block is not read`, tag.start);
          i = this.vueRawTemplateEnd(tag.end);
          continue;
        }
        const stop = this.markup(tag.end, "vue-template");
        const gt = s.indexOf(">", stop);
        i = gt === -1 ? s.length : gt + 1;
        continue;
      }
      const [contentEnd, after] = this.rawEnd(name, tag.end, false);
      if (name === "script") this.script(tag, el, contentEnd, "top");
      else this.literalText.push({ location: this.loc(tag.end, contentEnd), what: `the text of a <${name}>`, delimited: false });
      i = after;
    }
  }

  /** End of a non-HTML <template> block, counting nested <template> tags. */
  private vueRawTemplateEnd(from: number): number {
    const re = /<(\/?)template\b[^>]*>/gi;
    re.lastIndex = from;
    let depth = 1;
    for (let m = re.exec(this.text); m !== null; m = re.exec(this.text)) {
      depth += m[1] === "/" ? -1 : 1;
      if (depth === 0) return m.index + m[0].length;
    }
    return this.text.length;
  }

  // --- Markup ----------------------------------------------------------------------------------

  /** Scans markup from `from`; in a Vue template, returns at the `</template` that closes it. */
  private markup(from: number, mode: Mode): number {
    const s = this.text;
    const to = s.length;
    let depth = 1;
    let i = from;
    while (i < to) {
      const c = s[i];
      const tt = this.tagAt(i);
      if (tt !== null) {
        this.track(tt);
        i = tt.end;
        continue;
      }
      if (c === "{" && mode === "vue-template" && s[i + 1] === "{") {
        // A Vue interpolation is an expression: `{{ a <b }}` holds no tag.
        const close = s.indexOf("}}", i + 2);
        if (close !== -1) this.literalText.push({ location: this.loc(i, close + 2), what: "a {{ }} expression", delimited: true });
        i = close === -1 ? i + 2 : close + 2;
        continue;
      }
      if (c === "{" && this.kind === "svelte") {
        i = this.svelteBrace(i);
        continue;
      }
      if (this.kind === "astro" && this.braces.length > 0 && this.braceElements[this.braceElements.length - 1] === 0) {
        const end = jsUnitEnd(s, i, to);
        if (end !== -1) {
          if (s.slice(i, end).includes("\n")) this.literalText.push({ location: this.loc(i, end), what: c === "`" ? "a template literal" : c === "/" ? "a block comment" : "a string", delimited: true });
          i = end;
          continue;
        }
      }
      if (c === "{" && this.kind === "astro") {
        const lt = s.indexOf("<", i);
        const head = s.slice(i, lt === -1 ? Math.min(to, i + 120) : Math.min(lt, i + 120));
        this.braces.push({ kind: "template-block", text: cut(head), location: this.loc(i, i + 1) });
        this.braceElements.push(0);
        i += 1;
        continue;
      }
      if (c === "}" && this.kind === "astro") {
        this.braces.pop();
        this.braceElements.pop();
        i += 1;
        continue;
      }
      if (c !== "<") {
        i += 1;
        continue;
      }
      if (s.startsWith("<!--", i)) {
        const end = s.indexOf("-->", i + 4);
        if (end !== -1) this.comments.push(this.loc(i, end + 3));
        i = end === -1 ? to : end + 3;
        continue;
      }
      if (s[i + 1] === "/") {
        if (isLetter(s[i + 2]) || s[i + 2] === ">") this.astroElement(-1);
        if (isLetter(s[i + 2])) {
          let j = i + 2;
          while (j < to && !isSpace(s[j]) && s[j] !== ">" && s[j] !== "/") j++;
          const name = s.slice(i + 2, j).toLowerCase();
          if (mode === "vue-template" && name === "template" && --depth === 0) return i;
        }
        const gt = s.indexOf(">", i + 2);
        i = gt === -1 ? to : gt + 1;
        continue;
      }
      if (s[i + 1] === "!" || s[i + 1] === "?") {
        const gt = s.indexOf(">", i + 2);
        i = gt === -1 ? to : gt + 1;
        continue;
      }
      if (!isLetter(s[i + 1])) {
        if (s[i + 1] === ">") this.astroElement(1);
        i += 1;
        continue;
      }
      const tag = this.startTag(i);
      if (tag === null) return to;
      const el = this.record(tag);
      const name = tag.name.toLowerCase();
      if (mode === "vue-template" && name === "template" && !tag.selfClosing) depth += 1;
      this.eventHandlers(tag, mode);
      if (RAW_TEXT.has(name) && !tag.selfClosing) {
        const [contentEnd, after] = this.rawEnd(name, tag.end, name === "script" && this.templateAware);
        if (name === "script") this.script(tag, el, contentEnd, mode);
        else this.literalText.push({ location: this.loc(tag.end, contentEnd), what: `the text of a <${name}>`, delimited: false });
        i = after;
        continue;
      }
      if (!tag.selfClosing && !VOID.has(name)) this.astroElement(1);
      i = tag.end;
    }
    return to;
  }

  /** An element opens (+1) or closes (-1) inside the innermost Astro text expression. */
  private astroElement(by: 1 | -1): void {
    const k = this.braceElements.length - 1;
    if (this.kind !== "astro" || k < 0) return;
    this.braceElements[k] = Math.max(0, (this.braceElements[k] ?? 0) + by);
  }

  /** A Svelte `{...}` in text: a block tag ({#if}, {/if}, {:else}, {@html}) or an expression. */
  private svelteBrace(i: number): number {
    const s = this.text;
    const end = skipBraces(s, i, s.length);
    if (end === -1) return i + 1;
    this.literalText.push({ location: this.loc(i, end), what: "a { } expression", delimited: true });
    const sigil = s[i + 1];
    if (sigil === "#") {
      const key = firstWord(s.slice(i + 2, end - 1));
      this.open.push({ key: `svelte-${key}`, context: { kind: "template-block", text: cut(s.slice(i, end)), location: this.loc(i, end) } });
    } else if (sigil === "/") {
      this.close(`svelte-${firstWord(s.slice(i + 2, end - 1))}`, 1);
    }
    return end;
  }

  private track(tag: TemplateTag): void {
    const m = meaningOf(tag);
    if (m.role === "open") {
      for (let n = 0; n < m.count; n++) {
        this.open.push({ key: m.key, context: { kind: "template-block", text: cut(this.text.slice(tag.start, tag.end)), location: this.loc(tag.start, tag.end) } });
      }
    } else if (m.role === "close") this.close(m.key, m.count);
  }

  private close(key: string, count: number): void {
    for (let n = 0; n < count; n++) {
      let k = this.open.length - 1;
      while (k >= 0 && this.open[k]?.key !== key) k--;
      if (k < 0) return;
      this.open.splice(k, 1);
    }
  }

  /** Reads a start tag at `i` (`<` followed by a letter); null when it never ends. */
  private startTag(i: number): StartTag | null {
    const s = this.text;
    const to = s.length;
    let j = i + 1;
    while (j < to && !isSpace(s[j]) && s[j] !== ">" && !(s[j] === "/" && s[j + 1] === ">")) j++;
    const name = s.slice(i + 1, j);
    const attrs: Attr[] = [];
    for (;;) {
      while (j < to && isSpace(s[j])) j++;
      if (j >= to) return null;
      if (s[j] === ">") return { name, attrs, start: i, end: j + 1, selfClosing: false };
      if (s[j] === "/" && s[j + 1] === ">") return { name, attrs, start: i, end: j + 2, selfClosing: true };
      if (s[j] === "/") {
        j++;
        continue;
      }
      const tt = this.tagAt(j);
      if (tt !== null) {
        j = tt.end;
        continue;
      }
      if (this.braceAttrs && s[j] === "{") {
        const end = skipBraces(s, j, to);
        const k = end === -1 ? j + 1 : end;
        attrs.push({ name: s.slice(j, k), value: null, raw: "", valueStart: j, brace: true, start: j, end: k });
        j = k;
        continue;
      }
      const nameStart = j;
      while (j < to && !isSpace(s[j]) && s[j] !== "=" && s[j] !== ">" && !(s[j] === "/" && s[j + 1] === ">")) j++;
      if (j === nameStart) {
        j++;
        continue;
      }
      const attrName = s.slice(nameStart, j);
      let k = j;
      while (k < to && isSpace(s[k])) k++;
      if (s[k] !== "=") {
        attrs.push({ name: attrName, value: null, raw: "", valueStart: j, brace: false, start: nameStart, end: j });
        continue;
      }
      k++;
      while (k < to && isSpace(s[k])) k++;
      const q = s[k];
      if (q === '"' || q === "'") {
        const vStart = k + 1;
        let m = vStart;
        while (m < to && s[m] !== q) {
          const inner = this.tagAt(m);
          if (inner !== null) {
            m = inner.end;
            continue;
          }
          if (this.braceAttrs && s[m] === "{") {
            const end = skipBraces(s, m, to);
            m = end === -1 ? m + 1 : end;
            continue;
          }
          m++;
        }
        const raw = s.slice(vStart, Math.min(m, to));
        j = Math.min(m + 1, to);
        attrs.push({ name: attrName, value: decodeEntities(raw), raw, valueStart: vStart, brace: false, start: nameStart, end: j });
        continue;
      }
      if (this.braceAttrs && q === "{") {
        const end = skipBraces(s, k, to);
        const stop = end === -1 ? k + 1 : end;
        const raw = s.slice(k, stop);
        attrs.push({ name: attrName, value: raw, raw, valueStart: k + 1, brace: true, start: nameStart, end: stop });
        j = stop;
        continue;
      }
      const vStart = k;
      while (k < to && !isSpace(s[k]) && s[k] !== ">") {
        const inner = this.tagAt(k);
        k = inner !== null ? inner.end : k + 1;
      }
      const raw = s.slice(vStart, k);
      attrs.push({ name: attrName, value: decodeEntities(raw), raw, valueStart: vStart, brace: false, start: nameStart, end: k });
      j = k;
    }
  }

  private record(tag: StartTag): ElementFact {
    const lowerNames = this.templateAware;
    const attributes = tag.attrs.map((a) => ({
      name: lowerNames ? a.name.toLowerCase() : a.name,
      value: a.value,
      location: this.loc(a.start, a.end),
    }));
    const tagName = lowerNames ? tag.name.toLowerCase() : tag.name;
    // A source written as an expression (Svelte, Astro `src={url}`) is no URL: the element is a script
    // whose source the scan does not read (ElementFact.srcExpression).
    const srcAttr = tagName.toLowerCase() === "script" ? tag.attrs.find((x) => x.name.toLowerCase() === "src") : undefined;
    const srcExpression = srcAttr?.brace === true;
    const src = srcAttr === undefined || srcExpression ? null : (srcAttr.value ?? "");
    const el: ElementFact = { tag: tagName, attributes, location: this.loc(tag.start, tag.end), scriptSrc: src, ...(srcExpression ? { srcExpression: true as const } : {}), source: "markup" };
    this.elements.push(el);
    return el;
  }

  private attr(tag: StartTag, name: string): string | null {
    const a = tag.attrs.find((x) => x.name.toLowerCase() === name);
    return a === undefined ? null : (a.value ?? "");
  }

  private hasAttr(tag: StartTag, name: string): boolean {
    return tag.attrs.some((x) => x.name.toLowerCase() === name);
  }

  /** [end of the raw content, index after the end tag]. */
  private rawEnd(name: string, from: number, scriptData: boolean): [number, number] {
    const s = this.text;
    const to = s.length;
    if (name === "plaintext") return [to, to];
    const endTagAt = (i: number): boolean => {
      if (s[i] !== "<" || s[i + 1] !== "/") return false;
      if (s.slice(i + 2, i + 2 + name.length).toLowerCase() !== name) return false;
      const d = s[i + 2 + name.length];
      return d === undefined || isSpace(d) || d === "/" || d === ">";
    };
    const after = (i: number): number => {
      const gt = s.indexOf(">", i);
      return gt === -1 ? to : gt + 1;
    };
    if (!scriptData) {
      for (let i = s.indexOf("</", from); i !== -1; i = s.indexOf("</", i + 2)) if (endTagAt(i)) return [i, after(i)];
      return [to, to];
    }
    // HTML script data: "<!--" enters escaped; in escaped, "<script" enters double escaped; in double
    // escaped, "</script" only returns to escaped; "-->" always returns to plain script data.
    const opensScript = (i: number): boolean => {
      if (s[i] !== "<" || s.slice(i + 1, i + 7).toLowerCase() !== "script") return false;
      const d = s[i + 7];
      return d === undefined || isSpace(d) || d === "/" || d === ">";
    };
    let state: "data" | "escaped" | "double" = "data";
    let i = from;
    while (i < to) {
      if (state === "data") {
        if (s.startsWith("<!--", i)) {
          state = "escaped";
          i += 4;
          continue;
        }
        if (endTagAt(i)) return [i, after(i)];
      } else if (state === "escaped") {
        if (s.startsWith("-->", i)) {
          state = "data";
          i += 3;
          continue;
        }
        if (endTagAt(i)) return [i, after(i)];
        if (opensScript(i)) {
          state = "double";
          i += 7;
          continue;
        }
      } else {
        if (s.startsWith("-->", i)) {
          state = "data";
          i += 3;
          continue;
        }
        if (endTagAt(i)) {
          state = "escaped";
          i += 2 + name.length;
          continue;
        }
      }
      i += 1;
    }
    return [to, to];
  }

  /** The contexts around a block at the current position. */
  private contexts(tag: StartTag | null, extra: EnclosingContext[]): EnclosingContext[] {
    const out: EnclosingContext[] = [];
    if (this.serverTemplate) out.push({ kind: "server-template", text: "rendered by a server template", location: null });
    out.push(...this.open.map((e) => e.context), ...this.braces);
    if (tag !== null) {
      for (const a of tag.attrs) {
        if (CONDITIONAL_ATTRIBUTES.has(a.name.toLowerCase())) {
          out.push({ kind: "template-block", text: cut(this.text.slice(a.start, a.end)), location: this.loc(a.start, a.end) });
        }
      }
    }
    out.push(...extra);
    return out;
  }

  private script(tag: StartTag, el: ElementFact, contentEnd: number, mode: Mode): void {
    if (el.scriptSrc !== null || el.srcExpression === true) return;
    if (mode === "vue-template") return;
    const contentStart = tag.end;
    const code = this.text.slice(contentStart, contentEnd);
    if (code.trim() === "") return;
    const typeAttr = this.attr(tag, "type");
    if (typeAttr !== null) {
      if (!scriptTypeRead(typeAttr, tag.attrs.some((a) => a.name.toLowerCase().startsWith("data-") || a.name.toLowerCase() === "class"))) return;
    }
    const extra: EnclosingContext[] = [];
    // A script the browser does not run at load (decision 2): what it does is never on-load evidence.
    if (this.kind === "html" || this.kind === "template") {
      if (!scriptRunsAtLoad(typeAttr, this.hasAttr(tag, "nomodule"))) extra.push({ kind: "script-type", text: cut(this.text.slice(tag.start, tag.end)), location: this.loc(tag.start, tag.end) });
    }
    let lang: ScriptLang;
    if (this.kind === "vue" || this.kind === "svelte") {
      const l = (this.attr(tag, "lang") ?? "").trim().toLowerCase();
      if (l === "" || l === "js" || l === "javascript") lang = "js";
      else if (l === "ts" || l === "typescript") lang = "ts";
      else if (l === "tsx") lang = "tsx";
      else if (l === "jsx") lang = "jsx";
      else {
        this.problem("unsupported-language", `a <script lang="${cut(l)}"> block is not parsed`, tag.start);
        return;
      }
      if (this.kind === "vue" && this.hasAttr(tag, "setup")) extra.push({ kind: "component-instance", text: "<script setup> (runs for each component instance)", location: null });
      const moduleScript = this.hasAttr(tag, "module") || (this.attr(tag, "context") ?? "").toLowerCase() === "module";
      if (this.kind === "svelte" && !moduleScript) extra.push({ kind: "component-instance", text: "Svelte component script (runs for each component instance)", location: null });
    } else if (this.kind === "astro") {
      lang = this.hasAttr(tag, "is:inline") || this.hasAttr(tag, "define:vars") ? "js" : "ts";
      extra.push({ kind: "component-instance", text: "Astro component script", location: null });
    } else {
      const type = (typeAttr ?? "").toLowerCase();
      lang = type === "text/babel" || type === "text/jsx" ? "jsx" : "js";
    }
    let finalCode = code;
    if (this.templateAware) {
      const neutral = this.neutralize(code);
      if (typeof neutral === "number") {
        this.problem("unsupported-language", "server template code inside a <script> block is not parsed", contentStart + neutral);
        return;
      }
      finalCode = neutral;
    }
    const p = this.lines.at(contentStart);
    this.scripts.push({
      file: this.file,
      lang,
      code: finalCode,
      startLine: p.line,
      startColumn0: p.col0,
      origin: "script-tag",
      enclosing: this.contexts(tag, extra),
    });
  }

  /**
   * Makes a templated script parseable without moving any position: output tags become a placeholder
   * identifier of the same length, comment tags become spaces. Returns the offset of a control tag in
   * code position instead, since dropping it would hide a condition.
   */
  private neutralize(code: string): string | number {
    const out = code.split("");
    let state: "code" | "'" | '"' | "`" | "line" | "block" = "code";
    const templateDepths: number[] = [];
    let k = 0;
    const blank = (start: number, end: number, fill: string): void => {
      let first = true;
      for (let m = start; m < end; m++) {
        const c = code[m];
        if (c === "\n" || c === "\r" || c === " " || c === " ") {
          first = false;
          continue;
        }
        out[m] = first ? fill : " ";
      }
    };
    while (k < code.length) {
      const tt = templateTagAt(code, k, code.length, this.blade, this.kind === "template", state !== "`");
      if (tt !== null) {
        const role = meaningOf(tt).role;
        if (role === "comment") blank(tt.start, tt.end, " ");
        else if (state === "code") {
          if (role !== "output") return tt.start;
          blank(tt.start, tt.end, "_");
        }
        k = tt.end;
        continue;
      }
      const c = code[k];
      const n = code[k + 1];
      if (state === "code") {
        if (c === "'" || c === '"') state = c;
        else if (c === "`") state = "`";
        else if (c === "/" && n === "/") state = "line";
        else if (c === "/" && n === "*") {
          state = "block";
          k += 1;
        } else if (templateDepths.length > 0) {
          if (c === "{") templateDepths[templateDepths.length - 1] = (templateDepths.at(-1) ?? 0) + 1;
          else if (c === "}") {
            const top = templateDepths.at(-1) ?? 0;
            if (top === 0) {
              templateDepths.pop();
              state = "`";
            } else templateDepths[templateDepths.length - 1] = top - 1;
          }
        }
      } else if (state === "'" || state === '"') {
        if (c === "\\") k += 1;
        else if (c === state || c === "\n") state = "code";
      } else if (state === "`") {
        if (c === "\\") k += 1;
        else if (c === "`") state = "code";
        else if (c === "$" && n === "{") {
          templateDepths.push(0);
          state = "code";
          k += 1;
        }
      } else if (state === "line") {
        if (c === "\n" || c === "\r") state = "code";
      } else if (c === "*" && n === "/") {
        state = "code";
        k += 1;
      }
      k += 1;
    }
    return out.join("");
  }

  /** Inline event handlers as "event-attribute" blocks. */
  private eventHandlers(tag: StartTag, mode: Mode): void {
    for (const a of tag.attrs) {
      if (a.value === null) continue;
      const name = a.name.toLowerCase();
      let code: string;
      let start: number;
      let lang: ScriptLang = "js";
      if (this.kind === "svelte") {
        if (!a.brace || !/^(?:on:[\w|-]+|on[a-z]+)$/.test(name)) continue;
        code = a.raw.slice(1, -1);
        start = a.valueStart;
        lang = this.componentLang;
      } else if (this.kind === "vue") {
        if (mode !== "vue-template" || !/^(?:@|v-on:)[\w.:-]+$/.test(name)) continue;
        code = a.raw;
        start = a.valueStart;
        lang = this.componentLang;
      } else {
        if (a.brace || !/^on[a-z]+$/.test(name)) continue;
        code = a.raw;
        start = a.valueStart;
      }
      if (code.trim() === "" || CHARACTER_REFERENCE.test(code)) continue;
      if (this.templateAware && SERVER_TEMPLATE_HINT_ANY.test(code)) continue;
      const p = this.lines.at(start);
      const extra: EnclosingContext[] = [{ kind: "event-handler", text: cut(this.text.slice(a.start, a.end)), location: this.loc(a.start, a.end) }];
      const component: EnclosingContext[] =
        this.kind === "vue" || this.kind === "svelte" || this.kind === "astro"
          ? [{ kind: "component-instance", text: "component template", location: null }]
          : [];
      this.scripts.push({
        file: this.file,
        lang,
        code,
        startLine: p.line,
        startColumn0: p.col0,
        origin: "event-attribute",
        enclosing: this.contexts(tag, [...component, ...extra]),
      });
    }
  }
}

/** Any server template delimiter (event-handler values holding one are left in the attributes). */
const SERVER_TEMPLATE_HINT_ANY = /\{\{|\{%|\{#|<%|<\?|\$\{|<\/?#[a-z]|\[\/?#[a-z]/i;

function compareLoc(a: SourceLocation, b: SourceLocation): number {
  return a.startLine - b.startLine || a.startColumn - b.startColumn;
}

export function extractMarkup(file: RelPath, kind: FileKind, text: string): ExtractResult {
  if (!MARKUP_KINDS.has(kind)) return { scripts: [], elements: [], problems: [] };
  const scanner = new Scanner(file, kind, text);
  try {
    scanner.run();
  } catch {
    // A scanner defect must not lose the file silently or stop the run.
    return {
      scripts: [],
      elements: [],
      problems: [{ file, reason: "unreadable", detail: "the markup could not be scanned", line: null, column: null }],
    };
  }
  const scripts = [...scanner.scripts].sort((a, b) => a.startLine - b.startLine || a.startColumn0 - b.startColumn0);
  const elements = [...scanner.elements].sort((a, b) => compareLoc(a.location, b.location));
  const problems = [...scanner.problems].sort((a, b) => (a.line ?? 0) - (b.line ?? 0) || (a.column ?? 0) - (b.column ?? 0));
  return { scripts, elements, problems };
}

/**
 * The scripts, elements and HTML comments of a markup file, for suppression comments: only a real
 * comment counts, so the comments come from the same scanner that reads the file. Empty when the
 * file is not markup or cannot be scanned.
 */
export function markupComments(
  file: RelPath,
  kind: FileKind,
  text: string,
): {
  scripts: MarkupScriptBlock[];
  elements: ElementFact[];
  comments: SourceLocation[];
  literalText: { location: SourceLocation; what: string; delimited: boolean }[];
} {
  if (!MARKUP_KINDS.has(kind)) return { scripts: [], elements: [], comments: [], literalText: [] };
  const scanner = new Scanner(file, kind, text);
  try {
    scanner.run();
  } catch {
    return { scripts: [], elements: [], comments: [], literalText: [] };
  }
  return { scripts: [...scanner.scripts], elements: [...scanner.elements], comments: [...scanner.comments], literalText: [...scanner.literalText] };
}

const WHOLE_FILE_LANG: Readonly<Partial<Record<FileKind, ScriptLang>>> = { js: "js", jsx: "jsx", ts: "ts", tsx: "tsx" };

/** The single block for a plain JS/TS file (origin "whole-file", starting at 1:0). */
export function wholeFileBlock(file: RelPath, kind: FileKind, text: string): ScriptBlock {
  return { file, lang: WHOLE_FILE_LANG[kind] ?? "js", code: text, startLine: 1, startColumn0: 0, origin: "whole-file" };
}
