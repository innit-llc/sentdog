// Stage 2: keep only files worth reading.
//
// Contract:
// - buildNeedles takes the knowledge-base strings: package names, global names, CDN and ingestion
//   hosts, marker names, key prefixes, distinctive option names. Sorted and unique.
// - prefilter keeps every file containing a needle, plus every package.json, lockfile and deploy
//   file (FileKind "package-json" | "lockfile" | "deploy"). Files imported from an init site are read
//   later through the SourceLoader whatever this stage decided.
// - The OW-001 widening (send calls together with an absolute URL or base-URL variable) is built here
//   behind `PrefilterOptions.outboundSends` and is off in this version.
//
// How needles are derived (mechanically, from the fields as they are; nothing is typed in by hand):
// - packages[].name and initShapes[].importFrom, plus the "@scope/" prefix of scoped names; a name
//   shorter than a needle as a quoted module specifier (`"ai"`, `'ai/`);
// - global names: the first segment of a dotted call or `new` path, `window['name']`, and JSX names, from
//   initShapes[].match when present and from the prose `shape` otherwise (window, globalThis and
//   self dropped); a first segment that is an ordinary word of code (ORDINARY_WORDS: `branch`) is
//   looked for with the member after it (`branch.init`), never alone. A single-segment call name is
//   kept only for shapes without importFrom, since a shape with importFrom is found through the import;
// - hosts: regions[].hostPattern split at "|" and " / " (parts still holding a space are prose) and
//   script-src URL patterns, each host-like run between wildcards ("*", "<placeholder>"); the literal
//   prefix of keys[].pattern (rows the
//   key reader uses only: not unverified, a pattern written);
// - markers[].name split at "/", "," and spaces, cut at a "<placeholder>";
// - option names: identifiers in options[].where, the last segment of options[].id and of
//   options[].locate, and later-call method names, kept when "distinctive" (11+ characters with an
//   inner capital or an underscore: `maskAllText` and `respect_dnt` are, `isEnabled` and
//   `projectId` are not);
// - the watched names (effective.ts watchedCallNames) that are distinctive in the same sense: a
//   mention the init linking cannot tie keeps an absence-based conclusion open, so its file is read.
// Every needle is cut at a "<placeholder>" or "*", and dropped when it still holds a space or a
// comma (prose). Needles and texts are matched in code form (codeForm: `a?.b`, `window["a"]` and a
// call broken over lines read as `a.b`, `window.a` and the call on one line) and case-insensitively. A needle shorter than 4 characters, a
// common JavaScript word, or a word of the language or platform (PLATFORM_WORDS: `true`, `JSON`,
// `Date`, `fetch`, `data-`; and every global the engine or the host defines in the running realm,
// realmWords) is dropped: it would keep nearly every file and costs scan time and
// memory, not recall (files imported from an init site are read anyway). A needle that contains another needle
// is redundant for matching and dropped. Matching is one pass of an Aho-Corasick automaton.

import { watchedCallNames } from "../effective/effective.ts";
import { usableKeyPattern } from "../kb/lookup.ts";
import type { FileKind, KbVendor, KnowledgeBase, PrefilterNeedles, PrefilterOptions, PrefilterResult, RelPath, TargetFs, WalkedFile } from "../types.ts";
import { SCRIPT_COMPONENT_MODULES } from "../facts/jsx-script.ts";

export type { PrefilterOptions } from "../types.ts";

/** Kinds whose text is searched for needles. */
const SEARCHED: ReadonlySet<FileKind> = new Set([
  "js",
  "jsx",
  "ts",
  "tsx",
  "vue",
  "svelte",
  "astro",
  "html",
  "template",
  "unsupported-source",
]);

/** Kinds always kept, whatever they contain. */
const MANIFESTS: ReadonlySet<FileKind> = new Set(["package-json", "lockfile", "deploy"]);

const MIN_NEEDLE = 4;

/** Lower-cased words too common in JavaScript to say anything about an SDK. */
const COMMON_WORDS: ReadonlySet<string> = new Set([
  "window",
  "globalthis",
  "self",
  "this",
  "document",
  "init",
  "load",
  "start",
  "create",
  "config",
  "options",
  "client",
  "function",
  "require",
  "import",
  "export",
  "default",
  "module",
  "exports",
  "process",
  "console",
  "object",
  "promise",
  "react",
  "useeffect",
  "usememo",
  "usestate",
  "const",
  "return",
  "await",
  "async",
  "uuid",
]);

/**
 * Ordinary words of code that a vendor's global may also be (`branch`: git tooling, comments and
 * control flow write it everywhere). The bare word is never a needle; such a global is looked for in
 * the form its code is written with (globalWords: `branch.init`), so the vendor is still found and
 * ordinary code is not kept.
 */
const ORDINARY_WORDS: ReadonlySet<string> = new Set(["branch"]);

/** Whether a global's name is an ordinary word of code (ORDINARY_WORDS), never a search word by itself. */
export function ordinaryWord(name: string): boolean {
  return ORDINARY_WORDS.has(name.toLowerCase());
}

/**
 * Words of the language and the platform, never a vendor's: JavaScript's reserved words and
 * literals, every global of a fresh JavaScript realm (the standard library, including the editions
 * engines ship or are shipping: `Iterator`, `Float16Array`, `DisposableStack`, `SuppressedError`,
 * `Temporal`), the browser's and Node's common globals, and HTML's generic attribute prefixes. A
 * needle derived as one of these (`JSON` and `Date` from a call written in a shape, `true` from
 * prose, `data-` from a marker written as `data-*`) would keep most files of any tree; every file
 * read stays in memory for the run, so such a needle costs memory as well as time, and it finds
 * nothing a vendor's own names do not. The list is fixed; a global a newer engine adds is dropped
 * through realmWords as well.
 */
const PLATFORM_WORDS: ReadonlySet<string> = new Set(
  [
    // Reserved words and literals.
    "break case catch class const continue debugger default delete do else enum export extends false finally for function if implements import in instanceof interface let new null package private protected public return static super switch this throw true try typeof var void while with yield await async undefined arguments",
    // The global object of a fresh realm (ECMAScript's standard library).
    "AggregateError Array ArrayBuffer AsyncDisposableStack Atomics BigInt BigInt64Array BigUint64Array Boolean DataView Date DisposableStack Error EvalError FinalizationRegistry Float16Array Float32Array Float64Array Function Infinity Int16Array Int32Array Int8Array Intl Iterator JSON Map Math NaN Number Object Promise Proxy RangeError ReferenceError Reflect RegExp Set SharedArrayBuffer String SuppressedError Symbol SyntaxError Temporal TypeError URIError Uint16Array Uint32Array Uint8Array Uint8ClampedArray WeakMap WeakRef WeakSet WebAssembly console decodeURI decodeURIComponent encodeURI encodeURIComponent escape eval globalThis isFinite isNaN parseFloat parseInt unescape",
    // Browser and Node globals.
    "window self document navigator location history screen performance crypto localStorage sessionStorage indexedDB caches fetch Request Response Headers FormData Blob File FileReader URL URLSearchParams TextEncoder TextDecoder AbortController AbortSignal Event EventTarget CustomEvent MessageChannel BroadcastChannel WebSocket EventSource Worker XMLHttpRequest Image Audio Option HTMLElement Element Node MutationObserver IntersectionObserver ResizeObserver setTimeout setInterval clearTimeout clearInterval setImmediate clearImmediate requestAnimationFrame queueMicrotask structuredClone atob btoa alert confirm prompt matchMedia getComputedStyle process Buffer global require module exports __dirname __filename",
    // HTML's generic attribute prefixes.
    "data- aria-",
  ]
    .join(" ")
    .split(" ")
    .map((w) => w.toLowerCase()),
);

/**
 * The globals the engine and the host define in a realm (by default the running one), lower-cased:
 * the global object's own properties that are not enumerable. No standard global of ECMAScript is
 * enumerable, and neither is an interface Node or a browser exposes the way the web platform does, so a global a newer engine or Node adds (`DisposableStack`, `SuppressedError`) is dropped
 * even before PLATFORM_WORDS lists it. A name a program assigns (`globalThis.x = 1`, a preloaded
 * module's own global) is enumerable and is not taken, so these words depend on the engine and the
 * host, never on what else ran; Node's few enumerable globals (`fetch`, `navigator`, the timers)
 * are in PLATFORM_WORDS. Reading a descriptor runs no getter.
 */
export function realmWords(global: object = globalThis): ReadonlySet<string> {
  const words = new Set<string>();
  for (const name of Object.getOwnPropertyNames(global)) {
    if (Object.getOwnPropertyDescriptor(global, name)?.enumerable === false) words.add(name.toLowerCase());
  }
  return words;
}

let runningRealm: ReadonlySet<string> | undefined;

/** realmWords of the running realm, read once. */
function runningRealmWords(): ReadonlySet<string> {
  runningRealm ??= realmWords();
  return runningRealm;
}

const GLOBAL_ROOTS: ReadonlySet<string> = new Set(["window", "globalThis", "self"]);

const CALL_PATH = /(?:^|[^\w$.])([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\s*\(/g;
const NEW_PATH = /\bnew\s+([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)/g;
/** JSX component names start with a capital; `<script>` or `<loader>` in prose is not one. */
const JSX_NAME = /<([A-Z][\w$]*(?:\.[\w$]+)*)/g;
const IDENTIFIER = /[A-Za-z_$][\w$]*/g;
const HOSTLIKE = /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/;

function dropGlobalRoot(segments: string[]): string[] {
  const out = [...segments];
  while (out.length > 1 && GLOBAL_ROOTS.has(out[0] ?? "")) out.shift();
  return out;
}

/**
 * The search words a global path gives (window, globalThis and self dropped): its first name, or, for
 * a name that is an ordinary word of code (ordinaryWord), the name with the member the path calls
 * (`branch.init`), or its call (`branch(`) when the path is the name alone.
 */
function globalWords(path: readonly string[]): string[] {
  const p = dropGlobalRoot([...path]);
  const root = p[0] ?? "";
  if (!ordinaryWord(root)) return [root];
  return p.length > 1 ? [`${root}.${p[1] ?? ""}`] : [`${root}(`];
}

function distinctiveOptionName(name: string): boolean {
  return name.length >= 11 && (/[a-z0-9][A-Z]/.test(name) || /[A-Za-z0-9]_[A-Za-z0-9]/.test(name));
}

/** The literal text a regular expression starts with (an escaped "." or "/" counts as literal). */
export function literalPrefix(pattern: string): string {
  return literalStart(pattern).text;
}

/** The literal start of a pattern and the index where it stops (`end`, at the character that ended it; -1 when a quantifier took back the last character). */
function literalStart(pattern: string): { text: string; end: number } {
  let out = "";
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i] ?? "";
    if (c === "\\") {
      const next = pattern[i + 1] ?? "";
      if (/[./\-_:@]/.test(next)) {
        out += next;
        i += 1;
        continue;
      }
      return { text: out, end: i };
    }
    if ("^$()[]{}*+?|".includes(c)) {
      // A quantifier makes the previous character optional or repeated: it is not literal either.
      if ("*+?{".includes(c)) return { text: out.slice(0, -1), end: -1 };
      return { text: out, end: i };
    }
    out += c;
  }
  return { text: out, end: pattern.length };
}

/** Most literal starts one key pattern gives (a pattern of nested alternatives gives its shared start beyond this). */
const MAX_PREFIXES = 16;

/** The top-level alternatives of a regular expression (split at `|` outside groups and classes). */
function alternatives(pattern: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let inClass = false;
  let start = 0;
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === "\\") i += 1;
    else if (inClass) inClass = c !== "]";
    else if (c === "[") inClass = true;
    else if (c === "(") depth += 1;
    else if (c === ")") depth -= 1;
    else if (c === "|" && depth === 0) {
      out.push(pattern.slice(start, i));
      start = i + 1;
    }
  }
  out.push(pattern.slice(start));
  return out;
}

/** The index of the `)` that closes the group opened at `open`, or -1. */
function groupEnd(pattern: string, open: number): number {
  let depth = 0;
  let inClass = false;
  for (let i = open; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === "\\") i += 1;
    else if (inClass) inClass = c !== "]";
    else if (c === "[") inClass = true;
    else if (c === "(") depth += 1;
    else if (c === ")" && --depth === 0) return i;
  }
  return -1;
}

/**
 * The literal texts a regular expression can start with, one per alternative: a top-level
 * alternation and a group of alternatives the pattern starts with (`(sk|pk)-helicone-` gives
 * `sk-helicone-` and `pk-helicone-`) each give their own start, so a file whose only trace of a
 * vendor is a key of any alternative is read. An optional group (`(eu-)?`) ends the literal start;
 * a leading `^` is skipped. Empty starts are left out.
 */
export function literalPrefixes(pattern: string): string[] {
  const out = new Set<string>();
  const expand = (alt: string, lead: string): void => {
    const text = alt.startsWith("^") ? alt.slice(1) : alt;
    const { text: literal, end: at } = literalStart(text);
    // A group right after the literal start: each of its alternatives continues the start, unless the
    // group is optional or a lookaround.
    if (at !== -1 && text[at] === "(") {
      const end = groupEnd(text, at);
      const body = end === -1 ? "" : text.slice(at + 1, end);
      const inner = alternatives(body.replace(/^\?:/, ""));
      if (end !== -1 && !"?*{".includes(text[end + 1] ?? "") && !/^\?[=!<]/.test(body) && out.size + inner.length <= MAX_PREFIXES) {
        for (const a of inner) expand(`${a}${text.slice(end + 1)}`, lead + literal);
        return;
      }
    }
    if (lead + literal !== "") out.add(lead + literal);
  };
  for (const alt of alternatives(pattern)) expand(alt, "");
  return [...out];
}

/**
 * Host-like needles from one hostPattern or URL pattern: every host-like run of its host between wildcards
 * (`*`, a `<placeholder>`). A host written after the last wildcard (`*.example.com`), before one
 * (`js.example.com*`), between two (`*js.example.com*`) or around one (`ingest.<realm>.example.com`) is looked for.
 */
export function hostNeedles(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(/\s*\|\s*|\s+\/\s+/)) {
    const part = raw.trim();
    if (part === "" || /\s/.test(part)) continue;
    const host = part.replace(/^[a-z]+:\/\//i, "").split("/")[0] ?? "";
    for (const run of host.split(/\*|<[^>]*>/)) {
      const h = run.replace(/^[.-]+|[.-]+$/g, "").toLowerCase();
      if (HOSTLIKE.test(h)) out.push(h);
    }
  }
  return out;
}

function markerNeedles(name: string): string[] {
  return name
    .split(/[\s/,]+/)
    .map((p) => p.split("=")[0] ?? "")
    .filter((p) => p !== "");
}

function globalsFromShape(prose: string, hasImport: boolean): string[] {
  // Quoted strings and URLs in a prose shape are not code (`src=".../bundle(.tracing)?.min.js"`).
  const out: string[] = [];
  for (const m of prose.matchAll(/\b(?:window|globalThis|self)\[\s*["']([A-Za-z_$][\w$]*)["']\s*\]/g)) out.push(m[1] ?? "");
  const shape = prose.replace(/"[^"]*"|'[^']*'|`[^`]*`|\S+:\/\/\S+/g, " ");
  for (const m of shape.matchAll(CALL_PATH)) {
    const segments = dropGlobalRoot((m[1] ?? "").split("."));
    if (segments.length === 1 && hasImport) continue;
    out.push(...globalWords(segments));
  }
  for (const m of shape.matchAll(NEW_PATH)) {
    const segments = dropGlobalRoot((m[1] ?? "").split("."));
    if (segments.length === 1 && hasImport) continue;
    out.push(...globalWords(segments));
  }
  for (const m of shape.matchAll(JSX_NAME)) out.push(((m[1] ?? "").split(".")[0] ?? ""));
  return out;
}

function vendorNeedles(v: KbVendor): string[] {
  const out: string[] = [];
  const pkg = (raw: string): void => {
    const name = raw.replace(/^cdn:/, "");
    out.push(name);
    const scope = /^(@[^/]+\/)/.exec(name);
    if (scope?.[1] !== undefined) out.push(scope[1]);
    // A name too short to be a needle (`ai`) is looked for as a module specifier: quoted, whole or
    // before a subpath. Otherwise a shape found through its import is never read in a file that
    // holds nothing else of the vendor, such as a call that writes none of its options.
    if (name.length < MIN_NEEDLE && !raw.startsWith("cdn:")) for (const q of ['"', "'", "`"]) out.push(`${q}${name}${q}`, `${q}${name}/`);
  };
  for (const p of v.packages ?? []) pkg(p.name);
  for (const shape of v.initShapes ?? []) {
    for (const spec of shape.importFrom ?? []) pkg(spec);
    const hasImport = (shape.importFrom ?? []).length > 0;
    out.push(...globalsFromShape(shape.shape ?? "", hasImport));
    const match = shape.match;
    if (match === undefined) continue;
    if (match.kind === "call" || match.kind === "new") {
      // Global paths are CDN and snippet deliveries: globals by definition, whatever importFrom says.
      for (const g of match.globalPaths) out.push(...globalWords(g));
    } else if (match.kind === "jsx") {
      out.push(...match.exportNames);
    } else if (match.kind === "script-src") {
      for (const url of match.urlPatterns) out.push(...hostNeedles(url));
      // A script known by an attribute it must carry is looked for by that attribute.
      out.push(...(match.attributes ?? []));
    } else if (match.kind === "assign") {
      for (const g of match.globalPaths) out.push(...globalWords(g));
    } else if (match.kind === "snippet") {
      out.push(...match.needles);
    }
  }
  // Command calls (KbVendor.commands): a global name shorter than a needle (`twq`), or an ordinary
  // word of code, is looked for with its call parenthesis (`twq(`), which every command call writes;
  // a queue's path shorter than a needle (`LOQ`) with its push (`loq.push`), which every queued
  // command writes, or with the fallback a push on the queue's own assignment writes
  // (`(window.LOQ = window.LOQ || []).push(...)`, `(window.LOQ ||= [])`: `loq ||`, `loq ??`), as the
  // readers take both. Every form built from a written path is matched in its code form (codeForm),
  // so the same call written optionally (`g?.(`, `loq?.push`, `lo?.visitor?.identify`), with a quoted
  // member (`window["hj"]`) or over several lines is found by the same word.
  for (const c of v.commands ?? []) {
    for (const g of c.global ?? []) {
      out.push(...(g.length >= MIN_NEEDLE && !ordinaryWord(g) ? [g] : [`${g}(`]));
      // A global so short that even `g(` is no needle (`hj(`, `FS(`, `ym(`): the call with its command
      // word quoted (`hj("identify"`), as a short package name is looked for as a quoted specifier.
      // A word written after other arguments (`at`: `ym(12345, "init", ...)`) is looked for quoted
      // on its own (`"init"`), since what comes before it is the project's own value.
      const at = c.at ?? 0;
      const w = c.args[0];
      if (g.length + 1 < MIN_NEEDLE && c.queue === undefined && w !== undefined) {
        for (const q of ['"', "'", "`"]) out.push(...(at === 0 ? [`${g}(${q}${w}`] : [`${q}${w}${q}`]));
      }
    }
    const q = c.queue?.path.join(".");
    if (q !== undefined && q !== "") out.push(...(q.length >= MIN_NEEDLE ? [q] : [`${q}.push`, `${q}?.push`, `${q} ||`, `${q}||`, `${q} ??`, `${q}??`]));
  }
  // Data calls on a global (KbDataCall.global): the global, or, when it is shorter than a needle
  // (`LO`) or an ordinary word of code, the call's written path (`lo.visitor.identify`, in its code
  // form), so a file whose only trace of the vendor is such a call is read. A
  // method that is a command word of the global is written as the command (`FS('setIdentity', ...)`),
  // which the command's own needle finds.
  for (const d of v.dataCalls ?? []) {
    const g = d.global?.length === 1 ? d.global[0] : undefined;
    if (g === undefined) continue;
    if (g.length >= MIN_NEEDLE && !ordinaryWord(g)) out.push(g);
    else if (!(v.commands ?? []).some((c) => c.queue === undefined && c.global?.[0] === g && c.args[0] === d.method)) out.push(`${g}.${d.method}`);
  }
  for (const r of v.regions ?? []) out.push(...hostNeedles(r.hostPattern ?? ""));
  // Only a key row the key reader uses (usableKeyPattern): an unverified row's "pattern" may be no pattern at all.
  // One needle per alternative of the pattern (literalPrefixes): `(sk|pk)-helicone-` is looked for as both starts.
  for (const k of v.keys ?? []) out.push(...literalPrefixes(usableKeyPattern(k) ?? ""));
  for (const m of v.markers ?? []) out.push(...markerNeedles(m.name ?? ""));
  for (const o of v.options ?? []) {
    const names: string[] = [];
    const idTail = (o.id ?? "").split(".").pop();
    if (idTail !== undefined) names.push(idTail);
    names.push(...((o.where ?? "").match(IDENTIFIER) ?? []));
    for (const loc of o.locate ?? []) {
      if (loc.in === "init-config") names.push(...loc.property.slice(-1));
      else if (loc.in === "later-call") names.push(...loc.method.split("."), ...loc.property.slice(-1));
      else if (loc.in === "integration") out.push(loc.exportName), names.push(...loc.property.slice(-1));
      else out.push(...markerNeedles(loc.marker));
    }
    out.push(...names.filter(distinctiveOptionName));
  }
  // Later calls that lift an off switch must be linked to their init, so the files that make them
  // are kept: a missed lift would read the SDK as switched off and hide everything.
  for (const g of v.sdkGates ?? []) for (const l of g.liftedBy ?? []) if ("laterCall" in l) out.push(...l.laterCall.split("."));
  return out;
}

/**
 * Cuts a needle at a placeholder ("<key>", "*"); null when what is left is prose, or only a URL's
 * scheme (`https://<host>/p.js` cut at its placeholder): every URL in any file starts that way, so it
 * names no vendor.
 */
function clean(raw: string): string | null {
  const cutAt = raw.search(/[<*]/);
  const s = (cutAt === -1 ? raw : raw.slice(0, cutAt)).trim().toLowerCase();
  if (/^(?:[a-z][a-z0-9+.-]*:)?\/*$/.test(s)) return null;
  return /[\s,]/.test(s) ? null : s;
}

/**
 * Code form (CK9a B3, the written-path class): what a search word built from a written path and the
 * text searched for it are both read as, so every way of writing the same path holds the same word.
 * A link written optionally or with a non-null assertion is a plain link (`a?.b`, `a!.b` -> `a.b`;
 * `g?.(` -> `g(`); a member read with a quoted name is a dotted one (`window["hj"]` -> `window.hj`,
 * only after a name, `)` or `]`: an array literal `(["identify"])` is left as written); and the
 * spaces and line breaks after `(`, `[` or `.`, and before `.`, are left out (a call whose arguments
 * Prettier puts one per line, a chain written one link per line). Nothing else changes, so a host, a
 * key prefix or a quoted word matches as written.
 */
export function codeForm(text: string): string {
  let out = "";
  // The start of the text not copied yet: everything before it is in `out` or left out.
  let from = 0;
  const n = text.length;
  const skipSpaces = (j: number): number => {
    while (j < n && isSpaceCode(text.charCodeAt(j))) j++;
    return j;
  };
  for (let i = 0; i < n; i++) {
    const c = text.charCodeAt(i);
    if (c === 63 || c === 33) {
      // `?.` and `!.`: the `?` or `!` is left out.
      if (text.charCodeAt(i + 1) === 46) {
        out += text.slice(from, i);
        from = i + 1;
      }
    } else if (c === 46 || c === 40 || c === 91) {
      // `.` before `(` or `[` (what is left of `?.(` and `?.[`) is left out.
      if (c === 46 && (text.charCodeAt(i + 1) === 40 || text.charCodeAt(i + 1) === 91)) {
        out += text.slice(from, i);
        from = i + 1;
        continue;
      }
      // A quoted name read as a member, after a name, `)` or `]` (through a `.`, `?.` or `!.`).
      if (c === 91) {
        let k = i - 1;
        if (text.charCodeAt(k) === 46) k -= text.charCodeAt(k - 1) === 63 || text.charCodeAt(k - 1) === 33 ? 2 : 1;
        const member = k >= 0 && isMemberBase(text.charCodeAt(k)) ? memberEnd(text, i) : null;
        if (member !== null) {
          out += `${text.slice(from, i)}.${member.name}`;
          from = member.end;
          i = member.end - 1;
          continue;
        }
      }
      // Spaces and line breaks after `(`, `[` or `.` are left out.
      const j = skipSpaces(i + 1);
      if (j > i + 1) {
        out += text.slice(from, i + 1);
        from = j;
        i = j - 1;
      }
    } else if (isSpaceCode(c)) {
      // A run of spaces and line breaks before `.`, `?.` or `!.` is left out; any other run is kept.
      const j = skipSpaces(i);
      const d = text.charCodeAt(j);
      if (d === 46 || ((d === 63 || d === 33) && text.charCodeAt(j + 1) === 46)) {
        out += text.slice(from, i);
        from = j;
      }
      i = j - 1;
    }
  }
  return from === 0 ? text : out + text.slice(from);
}

function isSpaceCode(c: number): boolean {
  return c === 32 || (c >= 9 && c <= 13);
}

/** A name, `$`, `_`, a digit, `)` or `]`: what a member access follows. */
function isMemberBase(c: number): boolean {
  return (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 36 || c === 95 || c === 41 || c === 93;
}

/** `["name"]` (any quote, spaces inside allowed) at `open`: the name and the index after `]`, or null. */
function memberEnd(text: string, open: number): { name: string; end: number } | null {
  let q = open + 1;
  while (isSpaceCode(text.charCodeAt(q))) q++;
  const quote = text.charCodeAt(q);
  if (quote !== 34 && quote !== 39 && quote !== 96) return null;
  const m = MEMBER.exec(text.slice(open, open + 160));
  return m === null ? null : { name: m[2] as string, end: open + m[0].length };
}

const MEMBER = /^\[\s*(["'`])([A-Za-z_$][\w$]*)\1\s*\]/;

/**
 * Sorted, unique, lower-cased, in code form (codeForm); drops short and common words, words of the
 * language and platform (PLATFORM_WORDS and `realm`, by default the running realm's realmWords) and
 * needles that contain another needle. With an empty `realm` only the fixed lists drop words (a test
 * shows the shipped knowledge base's needles are the same either way).
 */
export function normalizeNeedles(raw: readonly string[], realm: ReadonlySet<string> = runningRealmWords()): string[] {
  const cleaned = raw.map(clean).filter((s): s is string => s !== null).map(codeForm);
  const unique = [...new Set(cleaned)].filter(
    (s) => s.length >= MIN_NEEDLE && !COMMON_WORDS.has(s) && !PLATFORM_WORDS.has(s) && !ORDINARY_WORDS.has(s) && !realm.has(s),
  );
  unique.sort((a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0));
  const kept: string[] = [];
  for (const s of unique) if (!kept.some((k) => s.includes(k))) kept.push(s);
  return kept.sort();
}

export function buildNeedles(kb: KnowledgeBase, realm: ReadonlySet<string> = runningRealmWords()): PrefilterNeedles {
  // A watched name (watchedCallNames: gate lifts, integration adders and builders, names an option
  // can be called through) written where the init linking did not tie it keeps an absence-based
  // conclusion open, so a file that writes one is read, as a file that lifts an off switch is. Only
  // a distinctive name is looked for (`getIntegration` is; `add` and `start` are not).
  const watched = [...watchedCallNames(kb)].filter(distinctiveOptionName);
  return { strings: normalizeNeedles([...kb.vendors.flatMap(vendorNeedles), ...watched], realm) };
}

/**
 * The readers' needles of a scan: the knowledge base's (buildNeedles), and the modules that are nothing
 * but a framework's script component (`next/script`, jsx-script.ts): such a script's src or inline code
 * may be a vendor's setup written with names the file imports (`<Script src={LOADER_SRC}>`).
 */
export function readerNeedles(kb: KnowledgeBase, realm: ReadonlySet<string> = runningRealmWords()): PrefilterNeedles {
  return { strings: normalizeNeedles([...buildNeedles(kb, realm).strings, ...SCRIPT_COMPONENT_MODULES], realm) };
}

// ---------------------------------------------------------------------------------------------
// OW-001 clause (send calls), off by default

const SEND_CALL = /(?<![\w$])(?:fetch|\$fetch|ofetch|navigator\.sendBeacon|sendBeacon|XMLHttpRequest|axios|ky)(?![\w$])/;
const BASE_URL = /https?:\/\/|(?<![\w$])(?:baseURL|baseUrl|prefixUrl|prefix)(?![\w$])|process\.env|import\.meta\.env/;

export function looksLikeOutboundSend(text: string): boolean {
  return SEND_CALL.test(text) && BASE_URL.test(text);
}

// ---------------------------------------------------------------------------------------------

/**
 * Aho-Corasick over ASCII with case folding: one table lookup per character. Needles with a
 * non-ASCII character (none are derived today) are checked separately with a plain search.
 */
interface Matcher {
  /** The needle whose first occurrence ends earliest in `text`, or null. */
  first(text: string): string | null;
}

const ALPHABET = 128;
const matchers = new WeakMap<PrefilterNeedles, Matcher>();

function buildMatcher(needles: readonly string[]): Matcher {
  const ascii = needles.filter((n) => /^[\x00-\x7f]+$/.test(n));
  const other = needles.filter((n) => !/^[\x00-\x7f]+$/.test(n));
  const next: Map<number, number>[] = [new Map()];
  const own: number[] = [-1];
  ascii.forEach((needle, index) => {
    let state = 0;
    for (let i = 0; i < needle.length; i++) {
      const c = needle.charCodeAt(i);
      let to = next[state]?.get(c);
      if (to === undefined) {
        to = next.length;
        next.push(new Map());
        own.push(-1);
        next[state]?.set(c, to);
      }
      state = to;
    }
    own[state] = index;
  });
  const states = next.length;
  const table = new Int32Array(states * ALPHABET);
  const fail = new Int32Array(states);
  const out = new Int32Array(states).fill(-1);
  const queue: number[] = [];
  for (let c = 0; c < ALPHABET; c++) {
    const to = next[0]?.get(c) ?? 0;
    table[c] = to;
    if (to !== 0) queue.push(to);
  }
  out[0] = own[0] ?? -1;
  for (let head = 0; head < queue.length; head++) {
    const s = queue[head] ?? 0;
    out[s] = (own[s] ?? -1) >= 0 ? (own[s] ?? -1) : (out[fail[s] ?? 0] ?? -1);
    for (let c = 0; c < ALPHABET; c++) {
      const to = next[s]?.get(c);
      if (to === undefined) {
        table[s * ALPHABET + c] = table[(fail[s] ?? 0) * ALPHABET + c] ?? 0;
      } else {
        table[s * ALPHABET + c] = to;
        fail[to] = table[(fail[s] ?? 0) * ALPHABET + c] ?? 0;
        queue.push(to);
      }
    }
  }
  return {
    first(text: string): string | null {
      let state = 0;
      for (let i = 0; i < text.length; i++) {
        let c = text.charCodeAt(i);
        if (c >= ALPHABET) {
          state = 0;
          continue;
        }
        if (c >= 65 && c <= 90) c += 32;
        state = table[state * ALPHABET + c] ?? 0;
        const hit = out[state] ?? -1;
        if (hit >= 0) return ascii[hit] ?? null;
      }
      if (other.length > 0) {
        const lower = text.toLowerCase();
        for (const n of other) if (lower.includes(n)) return n;
      }
      return null;
    },
  };
}

/** The matcher of a needle set, its needles in code form: `first` takes a text already in code form (codeForm). */
function matcherFor(needles: PrefilterNeedles): Matcher {
  let m = matchers.get(needles);
  if (m === undefined) {
    m = buildMatcher([...new Set(needles.strings.map((n) => codeForm(n.toLowerCase())))]);
    matchers.set(needles, m);
  }
  return m;
}

export function prefilter(
  files: readonly WalkedFile[],
  fs: TargetFs,
  needles: PrefilterNeedles,
  options: PrefilterOptions = {},
): PrefilterResult {
  const kept: [RelPath, string][] = [];
  const matcher = matcherFor(needles);
  const also = (options.also ?? []).map((n) => ({ matcher: matcherFor(n), kept: [] as RelPath[] }));
  for (const file of files) {
    if (MANIFESTS.has(file.kind)) {
      kept.push([file.path, "manifest"]);
      for (const a of also) a.kept.push(file.path);
      continue;
    }
    if (!SEARCHED.has(file.kind)) continue;
    let text = fs.readText(file.path);
    if (text === null) {
      const refusal = fs.refusal(file.path);
      if (refusal !== "not-utf8") {
        // Kept so that the reader records it in filesNotRead instead of dropping it silently.
        kept.push([file.path, "unreadable"]);
        for (const a of also) a.kept.push(file.path);
        continue;
      }
      const bytes = fs.readBytes(file.path);
      if (bytes === null) continue;
      text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    }
    // One code form of the text for every needle set (codeForm).
    const form = codeForm(text);
    const needle = matcher.first(form);
    if (needle !== null) kept.push([file.path, needle]);
    else if (options.outboundSends === true && looksLikeOutboundSend(text)) kept.push([file.path, "outbound-send"]);
    for (const a of also) if (a.matcher.first(form) !== null) a.kept.push(file.path);
  }
  const byPath = (a: RelPath, b: RelPath): number => (a < b ? -1 : a > b ? 1 : 0);
  kept.sort((a, b) => byPath(a[0], b[0]));
  const out: PrefilterResult = { kept: kept.map(([p]) => p), reasons: Object.fromEntries(kept) };
  return also.length === 0 ? out : { ...out, also: also.map((a) => a.kept.sort(byPath)) };
}
