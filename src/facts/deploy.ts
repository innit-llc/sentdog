// Key facts of deployment files (SH-002, SH-003).
//
// Dockerfiles, compose files, dotenv files and Helm values (FileKind "deploy") are not parsed: each
// line is searched for the knowledge base's key patterns (keyPatterns, without their anchors, and a
// secret key also by its prefix with a loose length). Nothing else is read from them.
//
// Choices where the specification is silent:
// - A line whose first character that is not a space is `#` is a comment and gives no key: a
//   commented line is no default. So does the rest of a line from a `#` that follows a space or tab
//   outside quotes (dotenv, compose and Helm comments); a Dockerfile has no such comment, and a key
//   after ` #` there is missed (none was seen).
// - The matched text ends at the first space, quote, backtick or `}`: a URL-shaped pattern otherwise
//   runs to the end of the line (`${SENTRY_DSN:-https://...}`, `KEY="..."`).
// - A key written as the default of a variable (`${NAME:-key}`, `${NAME-key}`, `${NAME:=key}`) is an
//   environment fallback, as `process.env.NAME || "key"` is in code.
// - Lines longer than KEY_SCAN_LIMIT characters are not searched.
// - A key with no distinctive form (KbKey.envVars) is read only where it is assigned to a variable
//   the vendor's SDK reads it from (assignedEnvFacts): `NAME=value` anywhere on the line (dotenv,
//   `export`, Dockerfile `ENV`/`ARG`, a compose list item, `--build-arg`), `NAME: value` at the start
//   of a line (a compose or Helm map), Dockerfile `ENV NAME value`, and `${NAME:-value}`. The value is
//   the quoted text, or the text up to the first space (`}` too in `${...}`); an empty value, one
//   that starts with `$` (another variable), a YAML block marker (`|`, `>`: the value is on the
//   lines below, not read) and a word for no value (`null`, `~`, `undefined`, `none`, `true`,
//   `false`) give nothing; an unquoted value also ends at `;`. Helm's `- name: NAME` / `value: ...` pairs on two lines are
//   not read.
// - A key directly followed by a variable (`KEY=sk-…${SUFFIX}`, `sk-…$SUFFIX`) is marked `continues`:
//   only its start is written.

import type { FileFacts, KeyStringFact, KnowledgeBase, RelPath, VendorId } from "../types.ts";
import { compareLocations } from "./ast.ts";
import { KEY_SCAN_LIMIT, keyPatterns } from "./facts.ts";

const VARIABLE_DEFAULT = /\$\{[A-Za-z_][A-Za-z0-9_]*:?[-=]$/;
const TEXT_END = /[\s"'`}]/;

/** The line without a trailing comment (a `#` after a space or tab, outside quotes); "" for a comment line. */
export function withoutComment(line: string): string {
  if (/^\s*#/.test(line)) return "";
  let quote: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i] as string;
    if (quote !== null) {
      if (c === quote) quote = null;
    } else if (c === '"' || c === "'") quote = c;
    else if (c === "#" && i > 0 && /[ \t]/.test(line[i - 1] as string)) return line.slice(0, i);
  }
  return line;
}

interface AssignedName {
  vendor: VendorId;
  keyName: string;
  name: string;
  /** The forms of a line that assign a value to `name`, each with the group that holds the value's start. */
  forms: { re: RegExp; fallback: boolean }[];
}

const ASSIGNED_CACHE = new WeakMap<KnowledgeBase, AssignedName[]>();

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The environment variables verified rows say a secret key is read from (KbKey.envVars), with the line forms that assign them. */
export function assignedNames(kb: KnowledgeBase): AssignedName[] {
  let out = ASSIGNED_CACHE.get(kb);
  if (out === undefined) {
    out = [];
    for (const v of kb.vendors) {
      for (const k of v.keys) {
        if (k.publicByDesign !== false) continue;
        for (const e of k.envVars ?? []) {
          if (e.status !== "verified-code" && e.status !== "verified-doc") continue;
          const n = escapeRe(e.name);
          out.push({
            vendor: v.vendor,
            keyName: k.name,
            name: e.name,
            forms: [
              { re: new RegExp(`(?<![A-Za-z0-9_\${])${n}[ \t]*=(?!=)[ \t]*`, "g"), fallback: false },
              { re: new RegExp(`^[ \t]*(?:-[ \t]+)?["']?${n}["']?[ \t]*:(?=[ \t]|$)[ \t]*`, "g"), fallback: false },
              { re: new RegExp(`^[ \t]*[Ee][Nn][Vv][ \t]+${n}[ \t]+(?=[^= \t])`, "g"), fallback: false },
              { re: new RegExp(`\\$\\{${n}:?[-=]`, "g"), fallback: true },
            ],
          });
        }
      }
    }
    ASSIGNED_CACHE.set(kb, out);
  }
  return out;
}

/** The value written at `start` of `line`: the quoted text, or the text up to a space (or `}` in a variable default). Null for none. */
function valueAt(line: string, start: number, inDefault: boolean): { start: number; text: string } | null {
  const q = line[start];
  let from = start;
  let text: string;
  if (q === '"' || q === "'") {
    from = start + 1;
    const end = line.indexOf(q, from);
    text = end === -1 ? line.slice(from) : line.slice(from, end);
  } else {
    const rest = line.slice(start);
    const end = rest.search(inDefault ? /[\s}"'`;]/ : /[\s"'`;]/);
    text = end === -1 ? rest : rest.slice(0, end);
  }
  text = text.trim();
  // No value: empty, another variable, a YAML block marker (the value is below), or a word for none.
  if (text === "" || text.startsWith("$") || /^[|>][-+0-9]*$/.test(text) || /^(?:null|~|undefined|none|nil|true|false)$/i.test(text)) return null;
  return { start: from + (line.slice(from).length - line.slice(from).trimStart().length), text };
}

/** Key facts of a key with no distinctive form, read where a line assigns it to its variable (KbKey.envVars). */
export function assignedEnvFacts(file: RelPath, lineNo: number, line: string, kb: KnowledgeBase): KeyStringFact[] {
  const out: KeyStringFact[] = [];
  const seen = new Set<string>();
  for (const a of assignedNames(kb)) {
    if (!line.includes(a.name)) continue;
    for (const form of a.forms) {
      form.re.lastIndex = 0;
      for (const m of line.matchAll(form.re)) {
        const v = valueAt(line, m.index + m[0].length, form.fallback);
        if (v === null) continue;
        const id = `${a.vendor}\0${a.keyName}\0${v.start}`;
        if (seen.has(id)) continue;
        seen.add(id);
        out.push({
          vendor: a.vendor,
          keyName: a.keyName,
          location: { file, startLine: lineNo, startColumn: v.start + 1, endLine: lineNo, endColumn: v.start + 1 + v.text.length },
          isEnvFallback: form.fallback,
          text: v.text,
          assignedTo: { kind: "env", name: a.name },
        });
      }
    }
  }
  return out;
}

/** Facts of one deployment file: its key lines only. */
export function collectDeployFacts(file: RelPath, text: string, kb: KnowledgeBase): FileFacts {
  const keyStrings: KeyStringFact[] = [];
  const patterns = keyPatterns(kb);
  const lines = text.split(/\r?\n/);
  for (const [i, raw] of lines.entries()) {
    if (raw.length > KEY_SCAN_LIMIT) continue;
    const line = withoutComment(raw);
    if (line.trim() === "") continue;
    for (const p of patterns) {
      p.inLine.lastIndex = 0;
      for (const m of line.matchAll(p.inLine)) {
        if (m[0].length === 0) continue;
        const end = m[0].search(TEXT_END);
        const matched = end === -1 ? m[0] : m[0].slice(0, end);
        if (matched === "") continue;
        const start = m.index;
        keyStrings.push({
          vendor: p.vendor,
          keyName: p.keyName,
          location: { file, startLine: i + 1, startColumn: start + 1, endLine: i + 1, endColumn: start + 1 + matched.length },
          isEnvFallback: VARIABLE_DEFAULT.test(line.slice(0, start)),
          text: matched,
          ...(line[start + matched.length] === "$" ? { continues: true as const } : {}),
        });
      }
    }
    keyStrings.push(...assignedEnvFacts(file, i + 1, line, kb));
  }
  keyStrings.sort((a, b) => compareLocations(a.location, b.location) || (a.vendor < b.vendor ? -1 : a.vendor > b.vendor ? 1 : 0) || (a.keyName < b.keyName ? -1 : a.keyName > b.keyName ? 1 : 0));
  return { file, imports: [], envReads: [], keyStrings, elements: [], snippetsInStrings: [], asts: [] };
}
