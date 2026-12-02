// Inline suppression comments.
//
// Contract:
// - A real comment (src/report/comments.ts: the parser's comment list for JavaScript and TypeScript,
//   HTML comments in markup, `#` in deployment files) whose text starts with the word (src/name.ts)
//   and reads `<word> <RULE-ID>[, <RULE-ID>...] -- <reason>` suppresses the findings of those rules
//   that start on the line it covers. The word inside a string, a template literal, JSX text, an
//   attribute or HTML text is not a comment and does nothing. In deployment files only `#` exists.
// - Which line (as ESLint's disable-line and disable-next-line): a comment that
//   shares its line with code covers that line only (a comment after code, or before code on the
//   same line); a comment alone on its line covers the next line that is not blank. A comment two
//   lines above, or above a blank line and another comment, covers nothing of the finding.
// - A comment without a reason (empty, only spaces, or only a placeholder such as `<reason>`),
//   without a rule id, or naming a rule that does not exist suppresses nothing and is listed in
//   `suppressed.invalid` with what is wrong (never silently dropped).
// - A suppressed finding stays in the report with status "suppressed" and the comment's reason and
//   place (the word's line and column); it never counts for --fail-on (cli/exit.ts), and the summary
//   counts it.
// - Reads only files that hold findings and contain the word, through the run's TargetFs.
//   Deterministic: findings keep their order; invalid comments are sorted by file, line and column.

import { SUPPRESSION_WORD } from "../name.ts";
import { classifyFile } from "../walk/walk.ts";
import { fileComments, type CommentForm, type CommentSpan } from "./comments.ts";
import { fixOptionFor } from "./assemble.ts";
import type { Finding, KnowledgeBase, RelPath, Rule, ScanReport, SourceLocation, TargetFs } from "../types.ts";

/** One suppression comment as written. */
export interface SuppressionComment {
  /** 1-based line and column of the comment's word. */
  line: number;
  column: number;
  endColumn: number;
  ruleIds: readonly string[];
  /** The reason after `--`, trimmed; null when there is none (or only a placeholder). */
  reason: string | null;
  /** Why the comment suppresses nothing; null when it is valid. */
  problem: string | null;
  /** The line whose findings it covers; null when there is none (a comment alone at the end of the file). */
  covers: number | null;
  /** The comment's own line range (for the terminal, to name an existing comment). */
  startLine: number;
  endLine: number;
}

const RULE_ID = /^[A-Z]{2}-\d{3}$/;
/** A reason that is only a placeholder, as the printed hint writes it: `<reason>`. */
const PLACEHOLDER = /^<[^<>]*>$/;

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The comment's text on one line: continuation lines of a block comment lose their leading `*`. */
function flatten(text: string): string {
  return text
    .split("\n")
    .map((l, i) => (i === 0 ? l : l.replace(/^\s*\*(?!\/)/, "")))
    .join(" ")
    .replace(/\r/g, "");
}

/** The line a comment covers: its own when code shares it, else the next line that is not blank. */
function coveredLine(c: CommentSpan, lines: readonly string[]): number | null {
  if (c.codeAfter) return c.end.line;
  if (c.codeBefore) return c.start.line;
  for (let n = c.end.line + 1; n <= lines.length; n++) if ((lines[n - 1] ?? "").trim() !== "") return n;
  return null;
}

/**
 * Every suppression comment in a file's text. `known`: the rule ids that exist (a comment naming
 * another is listed as invalid).
 */
export function parseSuppressions(file: RelPath, text: string, known: ReadonlySet<string>): SuppressionComment[] {
  if (!text.includes(SUPPRESSION_WORD)) return [];
  const out: SuppressionComment[] = [];
  const word = new RegExp(`^(\\s*)${escapeRe(SUPPRESSION_WORD)}(?![\\w-])`);
  const lines = text.split("\n");
  for (const c of fileComments(file, text)) {
    const m = word.exec(c.text);
    if (m === null) continue;
    const lead = m[1] ?? "";
    // The word's place: the comment's text start, moved over the spaces before it.
    const breaks = lead.split("\n");
    const line = c.textStart.line + breaks.length - 1;
    const col0 = breaks.length === 1 ? c.textStart.col0 + lead.length : (breaks[breaks.length - 1] ?? "").length;
    const rest = flatten(c.text.slice(m[0].length));
    const dash = rest.indexOf("--");
    const idsText = (dash === -1 ? rest : rest.slice(0, dash)).trim();
    const reasonText = dash === -1 ? "" : rest.slice(dash + 2).trim();
    const ruleIds = idsText === "" ? [] : idsText.split(/\s*,\s*/).filter((x) => x !== "");
    const placeholder = PLACEHOLDER.test(reasonText);
    const reason = reasonText === "" || placeholder ? null : reasonText;
    let problem: string | null = null;
    const bad = ruleIds.filter((id) => !RULE_ID.test(id) || !known.has(id));
    if (ruleIds.length === 0) problem = `no rule id after ${SUPPRESSION_WORD}`;
    else if (bad.length > 0) problem = `names no rule of this tool: ${bad.join(", ")}`;
    else if (placeholder) problem = `the reason is the placeholder ${reasonText}; write why the finding is intended after "--"`;
    else if (reason === null) problem = `no reason after "--" (write ${SUPPRESSION_WORD} ${ruleIds.join(", ")} -- <reason>)`;
    out.push({ line, column: col0 + 1, endColumn: col0 + 1 + SUPPRESSION_WORD.length, ruleIds, reason, problem, covers: coveredLine(c, lines), startLine: c.start.line, endLine: c.end.line });
  }
  return out;
}

function compareInvalid(a: { location: SourceLocation }, b: { location: SourceLocation }): number {
  const x = a.location;
  const y = b.location;
  if (x.file !== y.file) return x.file < y.file ? -1 : 1;
  return x.startLine - y.startLine || x.startColumn - y.startColumn;
}

/**
 * Applies the suppression comments of the files that hold findings: a finding of a rule a valid
 * comment names, starting on the line the comment covers, becomes "suppressed". A comment's reason
 * and the problem of an ignored comment are text from the scanned code, so they go through `redact`
 * (the redaction of quoted evidence) before any output format sees them.
 */
export function applySuppressions(findings: readonly Finding[], fs: TargetFs, ruleIds: readonly string[], redact: (text: string) => string): { findings: Finding[]; suppressed: ScanReport["suppressed"] } {
  const known = new Set(ruleIds);
  const byFile = new Map<RelPath, SuppressionComment[]>();
  const invalid: { location: SourceLocation; reason: string }[] = [];
  for (const file of [...new Set(findings.map((f) => f.location.file))].sort()) {
    const text = fs.readText(file);
    if (text === null) continue;
    const comments = parseSuppressions(file, text, known);
    if (comments.length === 0) continue;
    byFile.set(file, comments);
    for (const c of comments) {
      if (c.problem !== null) invalid.push({ location: { file, startLine: c.line, startColumn: c.column, endLine: c.line, endColumn: c.endColumn }, reason: redact(c.problem) });
    }
  }
  let count = 0;
  const out = findings.map((f): Finding => {
    const comments = byFile.get(f.location.file);
    if (comments === undefined || f.status !== "new") return f;
    const c = comments.find((x) => x.covers === f.location.startLine && x.problem === null && x.ruleIds.includes(f.ruleId));
    if (c === undefined || c.reason === null) return f;
    count += 1;
    const at: SourceLocation = { file: f.location.file, startLine: c.line, startColumn: c.column, endLine: c.line, endColumn: c.endColumn };
    return { ...f, status: "suppressed", suppression: { reason: redact(c.reason), location: at } };
  });
  return { findings: out, suppressed: { count, invalid: invalid.sort(compareInvalid) } };
}

/**
 * A Fix never undoes a suppression on its line: when the option a finding's Fix changes is one a
 * suppressed finding of the same vendor on the same line rests on (SR-030's "set maskAllText: true"
 * beside an accepted SR-001 at `maskAllText: false`), the Fix is the rule's neutral sentence and
 * says why that option is left as written, and there is no machine-applicable edit. Text and `edit`
 * only; status, certainty and counts are unchanged.
 */
export function keepSuppressedOptions(findings: readonly Finding[], kb: KnowledgeBase, rules: readonly Rule[]): Finding[] {
  const suppressed = findings.filter((f) => f.status === "suppressed");
  if (suppressed.length === 0) return [...findings];
  return findings.map((f): Finding => {
    if (f.status === "suppressed") return f;
    const rule = rules.find((r) => r.id === f.ruleId);
    const option = rule?.fix === undefined ? undefined : fixOptionFor(kb, f.vendor, f.concern, f.effective);
    if (rule?.fix === undefined || option?.fix === undefined) return f;
    const by = suppressed.filter(
      (s) => s.vendor === f.vendor && s.location.file === f.location.file && s.location.startLine === f.location.startLine && (s.effective?.exposedBy ?? []).includes(option.id),
    );
    const first = by[0];
    if (first === undefined) return f;
    const name = option.id.replace(/^(?:init|dashboard)\./, "").split(".").pop() ?? option.id;
    const change = option.fix.set === undefined ? `Changing ${name}` : `Setting ${name}: ${option.fix.set}`;
    const ids = [...new Set(by.map((s) => s.ruleId))].sort();
    const at = first.suppression?.location ?? first.location;
    return { ...f, remediation: `${rule.fix.neutral} ${change} would also do it, but the comment at ${at.file}:${at.startLine} accepts ${name} as written for ${ids.join(", ")}.`, edit: null };
  });
}

/** The comment that suppresses `ruleIds`, written in `form` (for the terminal's "If this is intended:" line). */
export function suppressionText(form: CommentForm, ruleIds: readonly string[]): string {
  const body = `${SUPPRESSION_WORD} ${ruleIds.join(", ")} -- <reason>`;
  switch (form) {
    case "hash":
      return `# ${body}`;
    case "jsx":
      return `{/* ${body} */}`;
    case "html":
      return `<!-- ${body} -->`;
    case "line":
      return `// ${body}`;
  }
}

/**
 * The comment from the file name and the line's text alone, when the file cannot be read (tests
 * that render without notes): `#` in a deployment file, `<!-- -->` for a markup line of a markup
 * file, else `//`. Never `{/* *\/}`, which only the syntax tree can place.
 */
export function suppressionComment(file: RelPath, lineText: string, ruleIds: readonly string[]): string {
  const kind = classifyFile(file);
  if (kind === "deploy") return suppressionText("hash", ruleIds);
  const markup = lineText.startsWith("<") && !(kind === "js" || kind === "jsx" || kind === "ts" || kind === "tsx");
  return suppressionText(markup ? "html" : "line", ruleIds);
}
