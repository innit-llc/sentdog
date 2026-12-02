// What the terminal reads besides the report (display only, never in JSON, SARIF or Markdown): a
// source line to quote, with key-shaped strings redacted, and who imports a file the scan did not
// show to be used, and which suppression comment fits above a line. Nothing here decides a finding
// or a count.

import type { KnowledgeBase, RelPath, TargetFs, WalkedFile } from "../types.ts";
import { importersForDisplay } from "../reach/reach.ts";
import { commentFormAbove, insideAt, literalSpans, type CommentForm, type LiteralSpan } from "./comments.ts";
import { redactEvidence } from "./redact.ts";
import { parseSuppressions, type SuppressionComment } from "./suppress.ts";

export interface TerminalNotes {
  kb: KnowledgeBase;
  /** The trimmed source line, redacted; null when the file cannot be read or has no such line. */
  line(file: RelPath, line: number): string | null;
  importers(file: RelPath): readonly { file: RelPath; line: number | null; lazy: boolean }[];
  /** The comment form that can stand on its own line above `line` (null: none can); undefined when the file cannot be read. */
  commentForm(file: RelPath, line: number): CommentForm | null | undefined;
  /** The valid suppression comments that cover `line` (an id can be added to one of them). */
  suppressionsAt(file: RelPath, line: number): readonly SuppressionComment[];
  /** The text `line` starts inside of (a template literal, a block comment, ...), where a line inserted above would land; null when none or the file cannot be read. */
  insideAt(file: RelPath, line: number): LiteralSpan | null;
}

/** `ruleIds`: the ids of the tool's rules (a suppression comment naming another is not valid). */
/** `secrets`: the values of keys found by where they are assigned (src/facts/assigned.ts), hidden in every line shown. */
export function createTerminalNotes(fs: TargetFs, files: readonly WalkedFile[], kb: KnowledgeBase, ruleIds: readonly string[] = [], secrets: readonly string[] = []): TerminalNotes {
  const texts = new Map<RelPath, string[] | null>();
  const forms = new Map<string, CommentForm | null | undefined>();
  const comments = new Map<RelPath, SuppressionComment[]>();
  const literals = new Map<RelPath, LiteralSpan[]>();
  const known = new Set(ruleIds);
  return {
    kb,
    line(file, line) {
      if (!texts.has(file)) texts.set(file, fs.readText(file)?.split("\n") ?? null);
      const text = texts.get(file)?.[line - 1];
      return text === undefined ? null : redactEvidence(text.trim(), kb, secrets);
    },
    importers: (file) => importersForDisplay(fs, files, file),
    commentForm(file, line) {
      const key = `${file}\0${line}`;
      if (!forms.has(key)) {
        const text = fs.readText(file);
        forms.set(key, text === null ? undefined : commentFormAbove(file, text, line));
      }
      return forms.get(key);
    },
    suppressionsAt(file, line) {
      if (!comments.has(file)) comments.set(file, parseSuppressions(file, fs.readText(file) ?? "", known));
      return (comments.get(file) ?? []).filter((c) => c.problem === null && c.covers === line);
    },
    insideAt(file, line) {
      if (!literals.has(file)) {
        const text = fs.readText(file);
        literals.set(file, text === null ? [] : literalSpans(file, text));
      }
      return insideAt(literals.get(file) ?? [], line);
    },
  };
}
