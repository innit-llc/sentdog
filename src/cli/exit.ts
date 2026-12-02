// Exit codes.
//
// 1 when at least one finding counts for CI: status "new" (not suppressed, not in the baseline),
// certainty "code" or "sdk-default", severity at or above --fail-on, not an experimental rule, and
// not OW-001 (never counted in the first release). Otherwise 0. Tool failures are 2 (main.ts).

import { canFailCi } from "../effective/certainty.ts";
import type { Finding, Rule, Severity } from "../types.ts";
import type { FailOn } from "./args.ts";

export const EXIT_OK = 0;
export const EXIT_FINDINGS = 1;
export const EXIT_TOOL_FAILURE = 2;

const SEVERITY_RANK: Readonly<Record<Severity, number>> = { error: 3, warning: 2, note: 1 };

/** Rule ids never counted for the exit code in the first release, whatever --fail-on says. */
export const NEVER_COUNTED: ReadonlySet<string> = new Set(["OW-001"]);

export function countsForCi(finding: Finding, failOn: FailOn, rules: readonly Rule[]): boolean {
  if (failOn === "never") return false;
  if (finding.status !== "new") return false;
  if (!canFailCi(finding.certainty)) return false;
  if (NEVER_COUNTED.has(finding.ruleId)) return false;
  if (rules.some((r) => r.id === finding.ruleId && r.experimental)) return false;
  return SEVERITY_RANK[finding.severity] >= SEVERITY_RANK[failOn];
}

export function exitCodeFor(findings: readonly Finding[], failOn: FailOn, rules: readonly Rule[]): number {
  return findings.some((f) => countsForCi(f, failOn, rules)) ? EXIT_FINDINGS : EXIT_OK;
}
