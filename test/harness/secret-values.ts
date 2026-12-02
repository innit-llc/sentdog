// Realistic secret keys in the files of the public repository, and the synthetic keys that fixtures
// and tests are given at test time instead.
//
// No public file holds a value that the tool's own secret-key shapes report as a key (SH-003): a value
// of a key the knowledge base marks as not public by design that has the issued shape it verifies
// (or, where it verifies none, any value that is not an obvious filler), or a URL-shaped key whose
// password has the secret part's verified shape. Such a value has a vendor's real key format:
// secret scanners (GitHub's push protection, vendors' leak alerts) read it as a leaked key. A value
// the tool ignores (a filler, a value without the issued shape) is no such key and may stay.
//
// A fixture or test that needs such a value writes a marker instead, __SYNTHETIC_KEY_<id>__,
// where <id> is a kind of SYNTHETIC_KEYS, optionally followed by "_<n>" for a second value of the same
// kind. When the fixture is copied to be scanned (materialise in fixtures.ts), each marker is
// replaced by a synthetic value built from the knowledge base's shape for that kind: deterministic
// (the bytes come from a hash of the marker), so every run scans the same text, and made up, so it is
// no value issued by a vendor. A test builds its literal with syntheticKey. The export of the public
// tree and test/language/secret-values.test.ts refuse any realistic value (realisticSecretValues).

import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { keyPatterns } from "../../src/facts/facts.ts";
import { loadKnowledgeBase } from "../../src/kb/load.ts";
import { issuedPartState, secretReason } from "../../src/rules/core.ts";
import type { KbKey, KeyStringFact, KnowledgeBase, VendorId } from "../../src/types.ts";

/** A realistic secret value found in a text: where, and which key's shape reports it (never the value). */
export interface SecretValue {
  line: number;
  vendor: string;
  keyName: string;
  length: number;
}

function secretRows(kb: KnowledgeBase): { vendor: VendorId; keyName: string; inLine: RegExp }[] {
  const rows = new Map<string, KbKey>();
  for (const v of kb.vendors) for (const k of v.keys) rows.set(`${v.vendor}\0${k.name}`, k);
  // A key not public by design, or one whose password part the knowledge base verifies (a URL-shaped
  // key whose user info may carry a secret): the shapes secretReason can report.
  return keyPatterns(kb)
    .filter((p) => {
      const row = rows.get(`${p.vendor}\0${p.keyName}`);
      return row !== undefined && (row.publicByDesign === false || row.issuedPart?.secretPart !== undefined);
    })
    .map((p) => ({ vendor: p.vendor, keyName: p.keyName, inLine: new RegExp(p.inLine.source, "g") }));
}

/**
 * The values in `text` that SH-003 reports as a secret key with its issued shape ("key") or as a key
 * whose shape the knowledge base does not verify ("unverified"): each match of a secret key's shape,
 * read alone, as the tool reads a literal or a deployment line. A filler, a value without the
 * issued shape, and a URL-shaped key with no secret password give nothing.
 */
export function realisticSecretValues(text: string, kb: KnowledgeBase = loadKnowledgeBase()): SecretValue[] {
  const out: SecretValue[] = [];
  const input = { kb, facts: [] };
  for (const row of secretRows(kb)) {
    for (const m of text.matchAll(row.inLine)) {
      const value = m[0];
      if (value.trim() === "") continue;
      const line = text.slice(0, m.index).split("\n").length;
      const fact: KeyStringFact = { vendor: row.vendor, keyName: row.keyName, location: { file: "", startLine: line, startColumn: 0, endLine: line, endColumn: 0 }, isEnvFallback: false, text: value };
      if (secretReason(input, fact) === null) continue;
      const state = issuedPartState(input, fact, true);
      if (state === "key" || state === "unverified") out.push({ line, vendor: row.vendor, keyName: row.keyName, length: value.length });
    }
  }
  return out.sort((a, b) => a.line - b.line || (a.vendor < b.vendor ? -1 : a.vendor > b.vendor ? 1 : 0));
}

/**
 * The kinds of synthetic key a marker names: the knowledge-base key whose shape it is built from, and
 * which part of it the marker stands for. `key`: the whole key, its issued part built from the issued
 * part's shape (`alternative`: which alternative of that shape) or, where the knowledge base verifies
 * none, from the key's pattern. `password`: the secret part of a URL-shaped key (the marker sits in
 * the URL's user info after the public key).
 */
export const SYNTHETIC_KEYS: Readonly<Record<string, { vendor: string; keyName: string; part: "key" | "password"; alternative?: number }>> = {
  posthog_personal: { vendor: "posthog", keyName: "personal API key", part: "key" },
  posthog_project_secret: { vendor: "posthog", keyName: "project secret API key / team secret token", part: "key" },
  langsmith_service: { vendor: "langsmith", keyName: "service key", part: "key" },
  langsmith_personal: { vendor: "langsmith", keyName: "personal access token", part: "key" },
  langfuse_secret: { vendor: "langfuse", keyName: "secret key", part: "key" },
  helicone: { vendor: "helicone", keyName: "Helicone API key", part: "key" },
  helicone_proxy: { vendor: "helicone", keyName: "Helicone API key", part: "key", alternative: 1 },
  devcycle_server: { vendor: "devcycle", keyName: "server SDK key", part: "key" },
  sentry_dsn_password: { vendor: "sentry", keyName: "DSN", part: "password" },
};

/** A marker: __SYNTHETIC_KEY_<kind>[_<n>]__. */
export const SYNTHETIC_KEY_MARKER = /__SYNTHETIC_KEY_([a-z0-9]+(?:_[a-z0-9]+)*)__/g;

/** The text every marker starts with: a file that still holds it after materialisation holds a marker left unreplaced. */
export const SYNTHETIC_KEY_MARKER_START = "__SYNTHETIC_KEY_";

/** The marker of a kind (and its number, for a second value of the same kind). */
export function syntheticKeyMarker(kind: string, n?: number): string {
  return `${SYNTHETIC_KEY_MARKER_START}${kind}${n === undefined ? "" : `_${n}`}__`;
}

function kindOf(id: string): string | null {
  if (SYNTHETIC_KEYS[id] !== undefined) return id;
  const m = /^(.+)_\d+$/.exec(id);
  return m !== null && SYNTHETIC_KEYS[m[1] as string] !== undefined ? (m[1] as string) : null;
}

// ---- A value from a pattern ---------------------------------------------------------------------
// The subset of regular-expression syntax the knowledge base's key shapes use: literals and escapes,
// character classes with ranges, \w and \d, groups (capturing or not) with alternatives, and the
// quantifiers ?, *, +, {n} and {m,n}. Optional parts are left out, the first alternative is taken (at
// the top level, the one asked for), {m,n} takes the middle count and + takes PLUS_COUNT.

type Node = { t: "set"; chars: string } | { t: "group"; capture: number | null; alts: Item[][] };
type Item = { node: Node; count: number };

const PLUS_COUNT = 32;
const WORD = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_";
const DIGIT = "0123456789";

function parsePattern(source: string): Item[][] {
  let i = 0;
  let captures = 0;
  const fail = (what: string): never => {
    throw new Error(`synthetic key: cannot build a value from /${source}/ (${what} at ${i})`);
  };
  const escape = (): string => {
    const c = source[i++] ?? fail("a dangling escape");
    return c === "w" ? WORD : c === "d" ? DIGIT : c;
  };
  const charClass = (): string => {
    if (source[i] === "^") fail("a negated class");
    let chars = "";
    while (source[i] !== "]") {
      if (i >= source.length) fail("an unclosed class");
      let c = source[i++] as string;
      if (c === "\\") {
        const e = escape();
        if (e.length > 1) {
          chars += e;
          continue;
        }
        c = e;
      }
      if (source[i] === "-" && source[i + 1] !== "]" && i + 1 < source.length) {
        i++;
        let to = source[i++] as string;
        if (to === "\\") to = escape();
        for (let x = c.charCodeAt(0); x <= to.charCodeAt(0); x++) chars += String.fromCharCode(x);
      } else chars += c;
    }
    i++;
    return chars;
  };
  const alternatives = (): Item[][] => {
    const alts: Item[][] = [[]];
    while (i < source.length && source[i] !== ")") {
      const c = source[i++] as string;
      if (c === "|") {
        alts.push([]);
        continue;
      }
      if (c === "^" || c === "$") continue;
      let node: Node;
      if (c === "(") {
        let capture: number | null = null;
        if (source.startsWith("?:", i)) i += 2;
        else if (source[i] === "?") fail("a group other than (?:");
        else capture = ++captures;
        const inner = alternatives();
        if (source[i++] !== ")") fail("an unclosed group");
        node = { t: "group", capture, alts: inner };
      } else if (c === "[") node = { t: "set", chars: charClass() };
      else if (c === "\\") node = { t: "set", chars: escape() };
      else if (c === ".") node = { t: "set", chars: WORD };
      else node = { t: "set", chars: c };
      let count = 1;
      const q = source[i];
      if (q === "?" || q === "*") {
        count = 0;
        i++;
      } else if (q === "+") {
        count = PLUS_COUNT;
        i++;
      } else if (q === "{") {
        const m = /^\{(\d+)(?:,(\d+))?\}/.exec(source.slice(i)) ?? fail("a quantifier");
        const lo = Number(m[1]);
        count = m[2] === undefined ? lo : Math.floor((lo + Number(m[2])) / 2);
        i += m[0].length;
      }
      if (source[i] === "?") fail("a lazy quantifier");
      (alts[alts.length - 1] as Item[]).push({ node, count });
    }
    return alts;
  };
  const top = alternatives();
  if (i < source.length) fail("an unmatched )");
  return top;
}

/** Deterministic bytes from a seed: sha256 of the seed and a counter, block after block. */
function byteStream(seed: string): () => number {
  let block = Buffer.alloc(0);
  let at = 0;
  let n = 0;
  return () => {
    if (at >= block.length) {
      block = createHash("sha256").update(`${seed}\0${n++}`).digest();
      at = 0;
    }
    return block[at++] as number;
  };
}

/** A value of `source`; the capture group `fill.group` is replaced by `fill.value`; `alternative`: which top-level alternative. */
export function valueOfPattern(source: string, seed: string, alternative = 0, fill?: { group: number; value: string }): string {
  const next = byteStream(seed);
  const top = parsePattern(source);
  const seq = top[alternative] ?? (() => {
    throw new Error(`synthetic key: /${source}/ has no alternative ${alternative}`);
  })();
  const gen = (items: Item[]): string => {
    let s = "";
    for (const { node, count } of items) {
      for (let r = 0; r < count; r++) {
        if (node.t === "set") s += node.chars[next() % node.chars.length];
        else if (fill !== undefined && node.capture === fill.group) s += fill.value;
        else s += gen(node.alts[0] as Item[]);
      }
    }
    return s;
  };
  return gen(seq);
}

function specOf(id: string, kb: KnowledgeBase): { spec: (typeof SYNTHETIC_KEYS)[string]; row: KbKey & { pattern: string }; seed: string } {
  const kind = kindOf(id);
  if (kind === null) throw new Error(`synthetic key: "${id}" names no kind of SYNTHETIC_KEYS`);
  const spec = SYNTHETIC_KEYS[kind] as (typeof SYNTHETIC_KEYS)[string];
  const row = kb.vendors.find((v) => v.vendor === spec.vendor)?.keys.find((k) => k.name === spec.keyName);
  if (row === undefined || row.pattern === null) throw new Error(`synthetic key: the knowledge base has no pattern for ${spec.vendor} "${spec.keyName}"`);
  return { spec, row: row as KbKey & { pattern: string }, seed: `${SYNTHETIC_KEY_MARKER_START}${id}` };
}

/**
 * The issued part of the synthetic key a marker id stands for, built from the issued part's verified
 * shape: for a test that writes the key's prefix itself (another alternative of the prefix). Throws
 * for a kind whose key has no issued-part shape, or that stands for a password.
 */
export function syntheticIssuedPart(id: string, kb: KnowledgeBase = loadKnowledgeBase()): string {
  const { spec, row, seed } = specOf(id, kb);
  if (spec.part !== "key" || row.issuedPart === undefined) throw new Error(`synthetic key: ${spec.vendor} "${spec.keyName}" has no issued-part shape`);
  return valueOfPattern(row.issuedPart.pattern, `${seed}\0issued`, spec.alternative ?? 0);
}

/**
 * The synthetic value a marker id stands for (a kind of SYNTHETIC_KEYS, optionally "_<n>"), built from
 * the knowledge base's shape for that kind; the same id always gives the same value. Throws for an id
 * that names no kind, or a kind whose shape the knowledge base no longer has.
 */
export function syntheticKey(id: string, kb: KnowledgeBase = loadKnowledgeBase()): string {
  const { spec, row, seed } = specOf(id, kb);
  const ip = row.issuedPart;
  if (spec.part === "password") {
    if (ip?.secretPart === undefined) throw new Error(`synthetic key: ${spec.vendor} "${spec.keyName}" has no secret part shape`);
    return valueOfPattern(ip.secretPart.pattern, seed);
  }
  if (ip === undefined) return valueOfPattern(row.pattern, seed, 0);
  return valueOfPattern(row.pattern, seed, 0, { group: ip.group, value: syntheticIssuedPart(id, kb) });
}

/** `text` with every marker replaced by its synthetic value. */
export function materialiseSecrets(text: string, kb: KnowledgeBase = loadKnowledgeBase()): string {
  return text.replace(SYNTHETIC_KEY_MARKER, (_m, id: string) => syntheticKey(id, kb));
}

/** Replaces the markers in every file under `dir` (a fixture's copy); returns the files changed, relative. */
export function materialiseSecretsIn(dir: string, kb: KnowledgeBase = loadKnowledgeBase()): string[] {
  const changed: string[] = [];
  const walk = (d: string, rel: string): void => {
    for (const name of readdirSync(d).sort()) {
      const abs = path.join(d, name);
      const r = rel === "" ? name : `${rel}/${name}`;
      const st = lstatSync(abs, { throwIfNoEntry: false });
      if (st === undefined) continue;
      if (st.isDirectory()) walk(abs, r);
      else if (st.isFile()) {
        const text = readFileSync(abs, "utf8");
        if (!text.includes(SYNTHETIC_KEY_MARKER_START)) continue;
        writeFileSync(abs, materialiseSecrets(text, kb));
        changed.push(r);
      }
    }
  };
  walk(dir, "");
  return changed;
}

/** The files under `dir` that still hold the start of a marker (one left unreplaced, or malformed), relative. */
export function markersLeftIn(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string, rel: string): void => {
    for (const name of readdirSync(d).sort()) {
      const abs = path.join(d, name);
      const r = rel === "" ? name : `${rel}/${name}`;
      const st = lstatSync(abs, { throwIfNoEntry: false });
      if (st === undefined) continue;
      if (st.isDirectory()) walk(abs, r);
      else if (st.isFile() && readFileSync(abs, "utf8").includes(SYNTHETIC_KEY_MARKER_START)) out.push(r);
    }
  };
  walk(dir, "");
  return out;
}
