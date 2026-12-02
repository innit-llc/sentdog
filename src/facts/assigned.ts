// Key facts of keys with no distinctive form, read where code assigns them (KbKey.initOptions).
//
// Contract:
// - A key the knowledge base marks as not public by design, whose form no pattern can tell from other
//   text, is a key fact only where it is written at an init option that carries it (a verified
//   KbKey.initOptions row): a string literal (or the written start of a template literal) at that
//   option's path in the config of an init of one of the row's shapes, or at the init's key argument
//   when the path is empty. Never by the value's form alone; a value read from the environment
//   (`process.env.X`) is no literal and gives nothing. Deployment files are read by
//   src/facts/deploy.ts (KbKey.envVars).
// - The fact carries the value as `text` and `assignedTo`; it is never output: redaction hides every
//   such text in every output (assignedSecretTexts, src/report/redact.ts).
//
// Choices where the specification is silent:
// - An init found inside a string (a snippet in a string literal) gives no fact: its literals are not
//   the code's own.
// - A literal is read through every alternative of the option (`process.env.X || "literal"`): the
//   literal is the value whenever the variable is unset, so it is a fact (isEnvFallback).
// - Hiding is not deciding: the literal at every initOptions row of a key not public by design, of
//   any status and in any init of the row's shapes (one found inside a string too), is hidden in every
//   output (optionSecretTexts). Only a verified row gives a key fact.

import { readPath } from "../effective/value.ts";
import type { FileFacts, KeyStringFact, KnowledgeBase, ResolvedInit, ResolvedValue } from "../types.ts";
import { compareLocations } from "./ast.ts";

/** Key facts of the literals written at an init option that carries a secret key (KbKey.initOptions). */
export function assignedOptionFacts(inits: readonly ResolvedInit[], kb: KnowledgeBase): KeyStringFact[] {
  const out: KeyStringFact[] = [];
  const seen = new Set<string>();
  for (const v of kb.vendors) {
    for (const k of v.keys) {
      if (k.publicByDesign !== false) continue;
      for (const o of k.initOptions ?? []) {
        if (o.status !== "verified-code" && o.status !== "verified-doc") continue;
        for (const init of inits) {
          if (init.site.vendor !== v.vendor || init.site.inString || !o.shapes.includes(init.site.shapeId)) continue;
          const read = readOption(init, o.path);
          const fallback = read.leaves.length + read.blockers.length > 1;
          for (const leaf of read.leaves) {
            const written = writtenText(leaf);
            if (written === null) continue;
            const l = leaf.origin.at;
            const id = `${v.vendor}\0${k.name}\0${l.file}\0${l.startLine}\0${l.startColumn}`;
            if (seen.has(id)) continue;
            seen.add(id);
            out.push({
              vendor: v.vendor,
              keyName: k.name,
              location: l,
              isEnvFallback: fallback,
              text: written.text,
              assignedTo: { kind: "option", path: o.path },
              ...(written.continues ? { continues: true as const } : {}),
            });
          }
        }
      }
    }
  }
  return out;
}

/** What an init writes at an option's path; an empty path is the init's key argument. */
function readOption(init: ResolvedInit, path: readonly string[]): ReturnType<typeof readPath> {
  return path.length === 0 ? readPath(init.site.key, []) : readPath(init.site.config, path);
}

/**
 * The text written at every option the knowledge base names as carrying a key that is not public by
 * design (KbKey.initOptions), whatever the row's status: hidden in every output, never a key fact.
 * Every init of the row's shapes is read, one found inside a string too (hiding only removes text).
 */
export function optionSecretTexts(inits: readonly ResolvedInit[], kb: KnowledgeBase): string[] {
  const out = new Set<string>();
  for (const v of kb.vendors) {
    for (const k of v.keys) {
      if (k.publicByDesign !== false) continue;
      for (const o of k.initOptions ?? []) {
        for (const init of inits) {
          if (init.site.vendor !== v.vendor || !o.shapes.includes(init.site.shapeId)) continue;
          for (const leaf of readOption(init, o.path).leaves) {
            const text = writtenText(leaf)?.text.trim();
            if (text !== undefined && text !== "") out.add(text);
          }
        }
      }
    }
  }
  return [...out].sort((a, b) => b.length - a.length || (a < b ? -1 : a > b ? 1 : 0));
}

/** The text a leaf writes: a string literal's value, or a template literal's written start (`continues` when an expression follows it). */
function writtenText(leaf: ResolvedValue): { text: string; continues: boolean } | null {
  if (leaf.kind === "literal") return typeof leaf.value === "string" && leaf.value !== "" ? { text: leaf.value, continues: false } : null;
  if (leaf.kind === "template") {
    const first = leaf.quasis[0] ?? "";
    if (leaf.expressions.length === 0) return first === "" ? null : { text: first, continues: false };
    return first === "" ? null : { text: first, continues: true };
  }
  return null;
}

/** The files' facts with the assigned key facts added to the file each is written in (sorted as facts are). */
export function withAssignedFacts(facts: readonly FileFacts[], extra: readonly KeyStringFact[]): FileFacts[] {
  if (extra.length === 0) return [...facts];
  const byFile = new Map<string, KeyStringFact[]>();
  for (const k of extra) {
    const list = byFile.get(k.location.file) ?? [];
    list.push(k);
    byFile.set(k.location.file, list);
  }
  // A literal read through an import from a file the facts do not hold still gives its fact (never dropped).
  const missing = [...byFile.keys()].filter((file) => !facts.some((f) => f.file === file)).sort();
  const all: FileFacts[] = [...facts, ...missing.map((file) => ({ file, imports: [], envReads: [], keyStrings: [], elements: [], snippetsInStrings: [], asts: [] }) as FileFacts)];
  return all.map((f) => {
    const add = byFile.get(f.file);
    if (add === undefined) return f;
    const have = new Set(f.keyStrings.map((k) => `${k.vendor}\0${k.keyName}\0${k.location.startLine}\0${k.location.startColumn}`));
    const fresh = add.filter((k) => !have.has(`${k.vendor}\0${k.keyName}\0${k.location.startLine}\0${k.location.startColumn}`));
    if (fresh.length === 0) return f;
    const keyStrings = [...f.keyStrings, ...fresh].sort((a, b) => compareLocations(a.location, b.location) || (a.vendor < b.vendor ? -1 : a.vendor > b.vendor ? 1 : 0) || (a.keyName < b.keyName ? -1 : a.keyName > b.keyName ? 1 : 0));
    return { ...f, keyStrings };
  });
}

/** The values of every assigned key fact (KeyStringFact.assignedTo), longest first: redaction hides each in every output. */
export function assignedSecretTexts(facts: readonly FileFacts[]): string[] {
  const out = new Set<string>();
  for (const f of facts) for (const k of f.keyStrings) if (k.assignedTo !== undefined && k.text !== undefined && k.text.trim() !== "") out.add(k.text.trim());
  return [...out].sort((a, b) => b.length - a.length || (a < b ? -1 : a > b ? 1 : 0));
}
