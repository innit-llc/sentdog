// Markdown output for pull-request comments.
//
// Contract:
// - The body is the terminal report itself (the same renderer, without colour and without the
//   elapsed time), in a fenced block, so the comment says exactly what the CI log says and keeps its
//   indentation. A heading above it gives the outcome (what fails CI and the exit code).
// - Below it, the two parts the terminal shows only with --verbose or in JSON (round 4):
//   the suppressed findings with each comment's reason and place, and the machine-applicable edits
//   (one line per edit; findings that share one edit share the line). A suppressed finding's own
//   edit is never offered: the comment accepts the setting it would change.
// - A scan with no entry point (ScanReport.noEntryPoint) says so under the heading, as the terminal
//   report's second line does.
// - Text that comes from the scanned code or from a comment (paths, written values, reasons) is in
//   code spans, so a comment can never turn into Markdown, HTML or a mention in the pull request.
// - Deterministic: no time, no colour, no absolute path.

import { TOOL_NAME } from "../name.ts";
import type { Finding, ScanReport } from "../types.ts";
import { SEVERITY_WORDS, vendorName } from "./labels.ts";
import { presentVendors } from "./assemble.ts";
import { scriptLabel } from "../presence/presence.ts";

export interface MarkdownOptions {
  /** The terminal report for the same run, rendered without colour and without the elapsed time. */
  terminal: string;
  /** How many findings fail CI and the exit code, as the CLI computes them. */
  failing: number;
  exitCode: number;
}

/** A code span that holds `text` whatever backticks it contains; line breaks become spaces. */
export function codeSpan(text: string): string {
  const t = text.replace(/\r\n|\r|\n/g, " ");
  const runs = t.match(/`+/g) ?? [];
  const n = Math.max(0, ...runs.map((r) => r.length)) + 1;
  const fence = "`".repeat(n);
  const pad = t.startsWith("`") || t.endsWith("`") || (t.startsWith(" ") && t.endsWith(" ") && t.trim() !== "") ? " " : "";
  return `${fence}${pad}${t}${pad}${fence}`;
}

/** A fence longer than any run of backticks at the start of a line in `text` (at least three). */
function fenceFor(text: string): string {
  const runs = text.match(/^ {0,3}`{3,}/gm) ?? [];
  const n = Math.max(2, ...runs.map((r) => r.trim().length)) + 1;
  return "`".repeat(n);
}

function place(l: { file: string; startLine: number }): string {
  return `${l.file}:${l.startLine}`;
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

function suppressedLines(findings: readonly Finding[]): string[] {
  const list = findings.filter((f) => f.status === "suppressed" && f.suppression !== null);
  if (list.length === 0) return [];
  const lines = [`#### Suppressed by a comment (${list.length})`, ""];
  for (const f of list) {
    const s = f.suppression as NonNullable<Finding["suppression"]>;
    lines.push(`- ${codeSpan(f.ruleId)} ${SEVERITY_WORDS[f.severity]} · ${vendorName(f.vendor)}: ${f.title} · ${codeSpan(place(f.location))} · reason: ${codeSpan(s.reason)} (comment at ${codeSpan(place(s.location))})`);
  }
  return [...lines, ""];
}

function editLines(findings: readonly Finding[]): string[] {
  const groups = new Map<string, { f: Finding; ids: string[] }>();
  for (const f of findings) {
    if (f.edit === null || f.status === "suppressed") continue;
    const e = f.edit;
    const key = `${e.location.file}\0${e.location.startLine}\0${e.location.startColumn}\0${e.location.endLine}\0${e.location.endColumn}\0${e.written}\0${e.replacement}`;
    const g = groups.get(key);
    if (g === undefined) groups.set(key, { f, ids: [f.ruleId] });
    else if (!g.ids.includes(f.ruleId)) g.ids.push(f.ruleId);
  }
  if (groups.size === 0) return [];
  const lines = [`#### Edits that can be applied as they are (${groups.size})`, ""];
  for (const { f, ids } of groups.values()) {
    const e = f.edit as NonNullable<Finding["edit"]>;
    const at = `${e.location.file}:${e.location.startLine}:${e.location.startColumn}`;
    lines.push(`- ${codeSpan(at)}: replace ${codeSpan(e.written)} with ${codeSpan(e.replacement)} (${ids.map(codeSpan).join(", ")})`);
  }
  return [...lines, ""];
}

/** The products seen but not judged in this version (names from the presence list; places in code spans). */
function presentLines(report: ScanReport): string[] {
  const list = presentVendors(report.vendors);
  if (list.length === 0) return [];
  const lines = [`#### Also used, not judged in this version (${list.length})`, ""];
  for (const v of list) {
    const first = v.evidence[0];
    const item = first === undefined ? "" : first.kind === "script" ? scriptLabel(first.item) : first.item;
    lines.push(`- ${v.name}${first === undefined ? "" : ` · ${first.kind} ${codeSpan(item)} at ${codeSpan(place(first.location))}`}${v.evidence.length > 1 ? ` (+${v.evidence.length - 1} more)` : ""}`);
  }
  return [...lines, ""];
}

export function renderMarkdown(report: ScanReport, options: MarkdownOptions): string {
  const outcome = options.failing === 0 ? "nothing fails CI" : `${plural(options.failing, "finding")} ${options.failing === 1 ? "fails" : "fail"} CI`;
  const body = options.terminal.endsWith("\n") ? options.terminal : `${options.terminal}\n`;
  const fence = fenceFor(body);
  return [
    `### ${TOOL_NAME}: ${outcome} · exit ${options.exitCode}`,
    "",
    ...(report.noEntryPoint === undefined ? [] : [`**${report.noEntryPoint}**`, ""]),
    `${fence}text`,
    `${body}${fence}`,
    "",
    ...presentLines(report),
    ...suppressedLines(report.findings),
    ...editLines(report.findings),
  ].join("\n");
}
