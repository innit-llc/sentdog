// Redaction of secret-shaped strings in evidence lines.
//
// Contract: every output format passes evidence text through redactEvidence. PostHog phx_ / phs_
// keys and the secret part of a DSN are replaced, using the knowledge base's key patterns, so the
// secret never reaches a SARIF upload. And every text a command that reads a target writes, in any
// format, to stdout, stderr or a file, passes as a whole through redactOutput (src/cli/main.ts): a
// field no renderer redacts (an init's key argument in the inventory JSON) cannot carry a key out.
//
// - The password part of any URL's user info (`https://public:secret@host/1`, the secret of an old
//   Sentry DSN) is replaced, whatever the knowledge base says.
// - Every key the knowledge base marks `publicByDesign: false` is replaced by its pattern, and, so
//   that a key of an unexpected length is not missed, by its literal prefix followed by 8 or more key
//   characters (the lengths are not verified). Redaction errs on the side of
//   hiding: an unverified pattern is still used here, because it only ever removes text.
// - A key with no distinctive form has no pattern: it is found by where it is assigned (an
//   environment variable the vendor's SDK reads, an init option that carries it;
//   src/facts/assigned.ts). Its value (`secrets`, from assignedSecretTexts and optionSecretTexts) is
//   replaced wherever it stands as a whole token (not inside a longer run of letters, digits or `_`),
//   in every line of every output. Every option row of such a key is read for this, verified or not:
//   a row decides a key fact only when verified, but hiding decides nothing.

import { keyPatternProblem } from "../kb/schema.ts";
import { looseSecretKeySource, unanchoredKeySource } from "../kb/lookup.ts";
import type { KnowledgeBase } from "../types.ts";

const MASK = "<redacted>";
const URL_PASSWORD = /\b([a-z][a-z0-9+.-]*:\/\/[^\s:@/"'`]+):([^\s@/"'`]+)@/gi;

interface Matcher {
  re: RegExp;
  keep: number;
}

const CACHE = new WeakMap<KnowledgeBase, Matcher[]>();

function matchersFor(kb: KnowledgeBase): Matcher[] {
  const cached = CACHE.get(kb);
  if (cached !== undefined) return cached;
  const out: Matcher[] = [];
  for (const vendor of kb.vendors) {
    for (const key of vendor.keys) {
      if (key.publicByDesign !== false || key.pattern === null) continue;
      const source = unanchoredKeySource(key.pattern);
      const loose = looseSecretKeySource(key);
      // A pattern that does not compile, or that can match an empty string (it would put the mask
      // between every two characters), is skipped; the loose matcher below still applies.
      if (keyPatternProblem(key.pattern) === null) out.push({ re: new RegExp(source, "g"), keep: loose?.prefix.length ?? 0 });
      if (loose !== null) out.push({ re: new RegExp(loose.source, "g"), keep: loose.prefix.length });
    }
  }
  CACHE.set(kb, out);
  return out;
}

const SECRET_CACHE = new WeakMap<readonly string[], RegExp | null>();

/** One expression for every assigned value, longest first, each as a whole token. */
function secretsMatcher(secrets: readonly string[]): RegExp | null {
  if (SECRET_CACHE.has(secrets)) return SECRET_CACHE.get(secrets) ?? null;
  const parts = [...new Set(secrets.filter((s) => s !== ""))].sort((a, b) => b.length - a.length).map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const re = parts.length === 0 ? null : new RegExp(`(?<![A-Za-z0-9_])(?:${parts.join("|")})(?![A-Za-z0-9_])`, "g");
  SECRET_CACHE.set(secrets, re);
  return re;
}

/** `secrets`: the values of keys found by where they are assigned (src/facts/assigned.ts), hidden wherever they stand. */
export function redactEvidence(line: string, kb: KnowledgeBase, secrets: readonly string[] = []): string {
  const values = secretsMatcher(secrets);
  let out = values === null ? line : line.replace(values, MASK);
  out = out.replace(URL_PASSWORD, `$1:${MASK}@`);
  for (const m of matchersFor(kb)) {
    out = out.replace(m.re, (match) => (match.length === 0 || match.includes(MASK) ? match : `${match.slice(0, m.keep)}${MASK}`));
  }
  return out;
}

const WRITTEN_FORMS = new WeakMap<readonly string[], readonly string[]>();

/** Each value, and the form JSON writes it in where that differs (a quote or backslash escaped): a JSON or SARIF text holds neither. */
function withWrittenForms(secrets: readonly string[]): readonly string[] {
  const kept = WRITTEN_FORMS.get(secrets);
  if (kept !== undefined) return kept;
  const out = [...secrets, ...secrets.map((s) => JSON.stringify(s).slice(1, -1)).filter((e) => !secrets.includes(e))];
  WRITTEN_FORMS.set(secrets, out);
  return out;
}

/**
 * The last step of every output path: the whole text a command writes (any format, any destination)
 * through the same redaction as a quoted line. A text already redacted is unchanged (a mask is never
 * masked again), so the renderers' own redaction and this one agree.
 */
export function redactOutput(text: string, kb: KnowledgeBase, secrets: readonly string[] = []): string {
  return redactEvidence(text, kb, withWrittenForms(secrets));
}
