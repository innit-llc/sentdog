// Baselines.
//
// `baseline --out <file>` records the fingerprints of the findings of a scan; `scan --baseline
// <file>` marks a finding whose fingerprint is recorded as "known": it is still reported and never
// counts for CI. Recording on the pull request's base branch leaves only the findings it adds.
//
// Contract:
// - What is recorded: every finding with status "new". A suppressed finding is not recorded (its
//   comment already accepts it; if the comment is removed later, the finding is new again), and a
//   suppressed finding stays suppressed when a baseline is applied (the suppressed count is
//   computed before and is never changed here).
// - A fingerprint is recorded once per finding that has it, so two findings with the same rule,
//   file and line text are two entries: a third identical line added later is still new. Applied in
//   the report's order, the first findings of a fingerprint take the recorded entries.
// - The file is JSON with a fixed key order and sorted entries (fingerprint, then rule id, then
//   file); no time and no version of the tool, so recording twice gives the same bytes. Rule id and
//   file are there for the reader of a diff; only the fingerprint is compared.
// - A file that is not this format is a usage error (exit 2), never "nothing known".

import { ConfigError } from "../errors.ts";
import { TOOL_NAME } from "../name.ts";
import type { Finding, ScanReport } from "../types.ts";

export const BASELINE_VERSION = 1;

interface Entry {
  fingerprint: string;
  ruleId: string;
  file: string;
}

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function renderBaseline(report: Pick<ScanReport, "findings">): string {
  const entries: Entry[] = report.findings
    .filter((f) => f.status === "new")
    .map((f) => ({ fingerprint: f.fingerprint, ruleId: f.ruleId, file: f.location.file }))
    .sort((a, b) => cmp(a.fingerprint, b.fingerprint) || cmp(a.ruleId, b.ruleId) || cmp(a.file, b.file));
  return `${JSON.stringify({ tool: TOOL_NAME, baselineVersion: BASELINE_VERSION, findings: entries }, null, 2)}\n`;
}

/** The recorded fingerprints and how many findings had each. `display` names the file in errors. */
export function parseBaseline(text: string, display: string): Map<string, number> {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new ConfigError(display, null, "the baseline file is not valid JSON");
  }
  const fail = (what: string): never => {
    throw new ConfigError(display, null, `not a ${TOOL_NAME} baseline file: ${what} (write one with "${TOOL_NAME} baseline --out <file>")`);
  };
  if (typeof data !== "object" || data === null || Array.isArray(data)) return fail("expected an object");
  const o = data as Record<string, unknown>;
  if (o["tool"] !== TOOL_NAME) return fail(`"tool" must be "${TOOL_NAME}"`);
  if (o["baselineVersion"] !== BASELINE_VERSION) return fail(`"baselineVersion" must be ${BASELINE_VERSION}`);
  const list = o["findings"];
  if (!Array.isArray(list)) return fail('"findings" must be a list');
  const counts = new Map<string, number>();
  for (const e of list) {
    const fp = typeof e === "object" && e !== null ? (e as Record<string, unknown>)["fingerprint"] : undefined;
    if (typeof fp !== "string" || !/^fp_[0-9a-f]{16}$/.test(fp)) return fail('every entry needs a "fingerprint" like fp_0123456789abcdef');
    counts.set(fp, (counts.get(fp) ?? 0) + 1);
  }
  return counts;
}

/** Marks recorded findings "known"; suppressed findings and everything else are unchanged. */
export function applyBaseline(findings: readonly Finding[], recorded: ReadonlyMap<string, number>): Finding[] {
  const left = new Map(recorded);
  return findings.map((f) => {
    if (f.status !== "new") return f;
    const n = left.get(f.fingerprint) ?? 0;
    if (n === 0) return f;
    left.set(f.fingerprint, n - 1);
    return { ...f, status: "known" };
  });
}
