// Two small text readers for lockfiles, so that no YAML or JSON5 library is bundled.
//
//
// - readLooseJson: JSON plus trailing commas and comments (bun.lock, the pnpm 13.0 document, and
//   package-lock.json, which is plain JSON). Records the line of every object key.
// - readBlocks: the block-mapping subset of YAML that pnpm-lock.yaml and yarn berry's yarn.lock use
//   ("key: value", quoted keys, nesting by indentation), and yarn v1's "key value" lines. Sequences
//   and block scalars are skipped, never guessed at. Neither reader throws on bad input.

export type JsonValue = null | boolean | number | string | JsonValue[] | JsonObject;
export interface JsonObject {
  [key: string]: JsonValue;
}

export type LooseJsonResult =
  | { ok: true; value: JsonValue; lineOf: (obj: JsonObject, key: string) => number | null }
  | { ok: false; line: number; message: string };

class TextError extends Error {
  readonly pos: number;
  constructor(pos: number, message: string) {
    super(message);
    this.pos = pos;
  }
}

function lineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1);
  return starts;
}

function lineAt(starts: readonly number[], pos: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((starts[mid] ?? 0) <= pos) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

const MAX_DEPTH = 256;

export function readLooseJson(text: string, lineOffset = 0): LooseJsonResult {
  const starts = lineStarts(text);
  const keyLines = new WeakMap<JsonObject, Map<string, number>>();
  let i = 0;

  const skip = (): void => {
    for (;;) {
      const c = text.charCodeAt(i);
      if (c === 32 || c === 9 || c === 10 || c === 13 || c === 0xfeff) i++;
      else if (c === 47 && text.charCodeAt(i + 1) === 47) {
        while (i < text.length && text.charCodeAt(i) !== 10) i++;
      } else if (c === 47 && text.charCodeAt(i + 1) === 42) {
        const end = text.indexOf("*/", i + 2);
        if (end < 0) throw new TextError(i, "unterminated comment");
        i = end + 2;
      } else return;
    }
  };

  const readString = (): string => {
    const start = i;
    i++; // opening quote
    let out = "";
    for (;;) {
      if (i >= text.length) throw new TextError(start, "unterminated string");
      const ch = text[i] as string;
      if (ch === '"') {
        i++;
        return out;
      }
      if (ch === "\\") {
        const e = text[i + 1];
        const simple: Record<string, string> = { '"': '"', "\\": "\\", "/": "/", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" };
        if (e !== undefined && e in simple) {
          out += simple[e];
          i += 2;
        } else if (e === "u" && /^[0-9a-fA-F]{4}$/.test(text.slice(i + 2, i + 6))) {
          out += String.fromCharCode(parseInt(text.slice(i + 2, i + 6), 16));
          i += 6;
        } else throw new TextError(i, "bad escape in string");
      } else {
        out += ch;
        i++;
      }
    }
  };

  const readValue = (depth: number): JsonValue => {
    if (depth > MAX_DEPTH) throw new TextError(i, "nesting too deep");
    skip();
    const c = text[i];
    if (c === "{") {
      i++;
      const obj = Object.create(null) as JsonObject;
      const lines = new Map<string, number>();
      keyLines.set(obj, lines);
      for (;;) {
        skip();
        if (text[i] === "}") {
          i++;
          return obj;
        }
        if (text[i] !== '"') throw new TextError(i, "expected a quoted key");
        const keyPos = i;
        const key = readString();
        skip();
        if (text[i] !== ":") throw new TextError(i, "expected ':'");
        i++;
        obj[key] = readValue(depth + 1);
        lines.set(key, lineAt(starts, keyPos) + lineOffset);
        skip();
        if (text[i] === ",") i++;
        else if (text[i] !== "}") throw new TextError(i, "expected ',' or '}'");
      }
    }
    if (c === "[") {
      i++;
      const arr: JsonValue[] = [];
      for (;;) {
        skip();
        if (text[i] === "]") {
          i++;
          return arr;
        }
        arr.push(readValue(depth + 1));
        skip();
        if (text[i] === ",") i++;
        else if (text[i] !== "]") throw new TextError(i, "expected ',' or ']'");
      }
    }
    if (c === '"') return readString();
    const lit = /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(text.slice(i, i + 64));
    if (lit === null) throw new TextError(i, "unexpected character");
    i += lit[0].length;
    if (lit[0] === "true") return true;
    if (lit[0] === "false") return false;
    if (lit[0] === "null") return null;
    return Number(lit[0]);
  };

  try {
    const value = readValue(0);
    skip();
    if (i < text.length) throw new TextError(i, "unexpected text after the value");
    return {
      ok: true,
      value,
      lineOf: (obj, key) => keyLines.get(obj)?.get(key) ?? null,
    };
  } catch (err) {
    if (err instanceof TextError) {
      return { ok: false, line: lineAt(starts, err.pos) + lineOffset, message: err.message };
    }
    throw err;
  }
}

export function isObject(v: JsonValue | undefined): v is JsonObject {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

// ---------------------------------------------------------------------------------------------
// Block reader

export interface Block {
  /** The scalar after the key, unquoted; null for a mapping (or an empty value). */
  value: string | null;
  /** 1-based line of the key. */
  line: number;
  children: Map<string, Block>;
}

export interface BlockDocument {
  /** 1-based line where the document's text starts. */
  firstLine: number;
  text: string;
}

/** Splits a multi-document file at "---" / "..." lines (pnpm 10 and later write two documents). */
export function splitDocuments(text: string): BlockDocument[] {
  const lines = text.split("\n");
  const docs: BlockDocument[] = [];
  let buf: string[] = [];
  let first = 1;
  lines.forEach((raw, idx) => {
    if (/^(---|\.\.\.)\s*$/.test(raw.replace(/\r$/, ""))) {
      if (buf.some((l) => l.trim() !== "")) docs.push({ firstLine: first, text: buf.join("\n") });
      buf = [];
      first = idx + 2;
    } else buf.push(raw);
  });
  if (buf.some((l) => l.trim() !== "")) docs.push({ firstLine: first, text: buf.join("\n") });
  return docs;
}

function unquote(s: string): string {
  if (s.length >= 2 && s.startsWith("'") && s.endsWith("'")) return s.slice(1, -1).replace(/''/g, "'");
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
    return s.slice(1, -1).replace(/\\(["\\/])/g, "$1");
  }
  return s;
}

/** Reads a quoted key at the start of `s`: [key, rest] or null when the quote is not closed. */
function quotedKey(s: string): [string, string] | null {
  const q = s[0];
  for (let i = 1; i < s.length; i++) {
    const ch = s[i];
    if (q === "'" && ch === "'") {
      if (s[i + 1] === "'") {
        i++;
        continue;
      }
      return [unquote(s.slice(0, i + 1)), s.slice(i + 1)];
    }
    if (q === '"' && ch === "\\") {
      i++;
      continue;
    }
    if (q === '"' && ch === '"') return [unquote(s.slice(0, i + 1)), s.slice(i + 1)];
  }
  return null;
}

const BLOCK_SCALAR = /^[|>][-+]?\d*$/;

/**
 * Reads one document. In `yarn` mode a line at column 0 is a whole header (the comma-separated
 * specifiers, quotes kept for splitSpecifiers), and a nested line may be "key value" (yarn v1) as
 * well as "key: value" (berry).
 */
export function readBlocks(doc: BlockDocument, mode: "yaml" | "yarn" = "yaml"): Block {
  const root: Block = { value: null, line: doc.firstLine, children: new Map() };
  const stack: { indent: number; block: Block }[] = [{ indent: -1, block: root }];
  let skipDeeperThan: number | null = null;
  const lines = doc.text.split("\n");
  for (let idx = 0; idx < lines.length; idx++) {
    const raw = (lines[idx] as string).replace(/\r$/, "");
    const lineNo = doc.firstLine + idx;
    const trimmed = raw.trimStart();
    if (trimmed === "" || trimmed.startsWith("#")) continue;
    const indent = raw.length - trimmed.length;
    if (skipDeeperThan !== null) {
      if (indent > skipDeeperThan) continue;
      skipDeeperThan = null;
    }
    if (trimmed === "-" || trimmed.startsWith("- ")) {
      // Block sequences are not part of what is read; skip the item and anything nested in it.
      skipDeeperThan = indent;
      continue;
    }
    let key: string;
    let rest: string;
    if (mode === "yarn" && indent === 0) {
      key = trimmed.endsWith(":") ? trimmed.slice(0, -1) : trimmed;
      rest = "";
    } else if (trimmed.startsWith("'") || trimmed.startsWith('"')) {
      const q = quotedKey(trimmed);
      if (q === null) continue;
      [key, rest] = q;
    } else {
      const sep = trimmed.indexOf(": ");
      if (sep >= 0) {
        key = trimmed.slice(0, sep);
        rest = trimmed.slice(sep);
      } else if (trimmed.endsWith(":")) {
        key = trimmed.slice(0, -1);
        rest = ":";
      } else if (mode === "yarn") {
        const sp = trimmed.indexOf(" ");
        key = sp < 0 ? trimmed : trimmed.slice(0, sp);
        rest = sp < 0 ? "" : trimmed.slice(sp);
      } else continue;
    }
    rest = rest.trim();
    let value: string | null;
    if (rest.startsWith(":")) value = rest.slice(1).trim();
    else value = mode === "yarn" ? rest : null;
    if (value !== null && BLOCK_SCALAR.test(value)) {
      skipDeeperThan = indent;
      value = null;
    }
    if (value === "") value = null;
    if (value !== null) value = unquote(value);
    while ((stack[stack.length - 1] as { indent: number }).indent >= indent) stack.pop();
    const parent = (stack[stack.length - 1] as { block: Block }).block;
    const block: Block = { value, line: lineNo, children: new Map() };
    parent.children.set(key, block);
    stack.push({ indent, block });
  }
  return root;
}

/** `"a@^1", "a@^1.1"` or `"a@npm:^1, a@npm:^1.1"` (a yarn header) -> the specifiers. */
export function splitSpecifiers(header: string): string[] {
  return header
    .split(/,\s*/)
    .map((s) => s.trim().replace(/^["']/, "").replace(/["']$/, ""))
    .filter((s) => s !== "");
}

/** "name@range" or "@scope/name@range" -> name, or null when there is no name. */
export function nameOfSpecifier(spec: string): string | null {
  const at = spec.indexOf("@", spec.startsWith("@") ? 1 : 0);
  if (at <= 0) return null;
  return spec.slice(0, at);
}
