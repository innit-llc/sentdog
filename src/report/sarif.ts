// SARIF 2.1.0 output.
//
// Contract:
// - One run. `tool.driver` names the tool and its version and lists the run's rules (the rules that
//   ran, sorted by id), each with the short and full description, help (text and Markdown) and the
//   default level that GitHub code scanning requires.
// - One result per finding, in the report's order. `level` is the finding's severity (error, warning, note)
//   only for a finding that counts for CI as the exit code counts it:
//   status "new", certainty "code" or "sdk-default", not an experimental rule, not OW-001. Every
//   other finding is "note" — not proven from code, suppressed, known from the baseline — so GitHub's
//   code-scanning check never fails where the exit code is 0, whether or not GitHub reads
//   `suppressions` and `baselineState` (the parent's SARIF-level decision). The severity,
//   certainty, status, vendor, concern and fingerprint are in `properties`. Kind is the default.
// - The location: target-relative URI under `%SRCROOT%`, 1-based start and end lines and columns,
//   the end column exclusive (UTF-16 code units, `columnKind`). `partialFingerprints` carries
//   `primaryLocationLineHash`, computed as GitHub's codeql-action computes it (./line-hash.ts), from
//   the file as it is on disk.
// - A suppressed finding carries `suppressions` (in source, accepted, the comment's reason and
//   place); with a baseline, a new finding is `baselineState` "new" and a known one "unchanged".
// - A finding with a machine-applicable edit carries it as `fixes` (one replacement).
// - No snippet of code: the message is built from the finding's statements and passes through the
//   redaction of secret-shaped strings, so a key never reaches an upload.
// - A scan with no entry point (ScanReport.noEntryPoint) says so in the run's one invocation, as a
//   warning tool notification.
// - Deterministic: fixed key order, no time, no absolute path.

import { NEVER_COUNTED } from "../cli/exit.ts";
import { canFailCi } from "../effective/certainty.ts";
import { loadKnowledgeBase } from "../kb/load.ts";
import { TOOL_NAME, TOOL_VERSION } from "../name.ts";
import type { Finding, RelPath, Rule, ScanReport, Severity, SourceLocation } from "../types.ts";
import { ruleConcerns } from "../types.ts";
import { certaintyWord, vendorName } from "./labels.ts";
import { judgedVendors, presentVendors } from "./assemble.ts";
import { hashText, lineHashes } from "./line-hash.ts";
import { redactEvidence } from "./redact.ts";

export const SARIF_SCHEMA = "https://docs.oasis-open.org/sarif/sarif/v2.1.0/errata01/os/schemas/sarif-schema-2.1.0.json";
const SRCROOT = "%SRCROOT%";

export interface SarifOptions {
  /** The rules that ran (experimental ones only with --experimental). */
  rules: readonly Rule[];
  /** The bytes of a target file for the line hashes, through the read boundary; null when not readable. */
  readBytes(file: RelPath): Uint8Array | null;
  /** The scan compared the findings with a baseline file (results then carry baselineState). */
  baseline: boolean;
}

function uri(file: string): string {
  return file.split("/").map(encodeURIComponent).join("/");
}

function region(l: SourceLocation): Record<string, number> {
  const endLine = Math.max(l.endLine, l.startLine);
  const endColumn = endLine === l.startLine ? Math.max(l.endColumn, l.startColumn) : Math.max(l.endColumn, 1);
  return { startLine: l.startLine, startColumn: l.startColumn, endLine, endColumn };
}

function physical(l: SourceLocation): Record<string, unknown> {
  return { artifactLocation: { uri: uri(l.file), uriBaseId: SRCROOT }, region: region(l) };
}

function sentence(s: string): string {
  const t = s.trim();
  return t === "" || /[.!?]$/.test(t) ? t : `${t}.`;
}

function nonEmpty(s: string | undefined, fallback: string): string {
  return s !== undefined && s.trim() !== "" ? s.trim() : fallback;
}

/** The finding's statement: the non-asserting title when it is not proven from code, as the terminal shows it. */
function message(f: Finding, rule: Rule | undefined): string {
  const proven = canFailCi(f.certainty);
  const title = proven ? f.title : (rule?.checkTitle ?? f.title);
  const parts = [`${vendorName(f.vendor)}: ${title} [${certaintyWord(f.certainty)}].`];
  for (const fact of f.message.facts) parts.push(sentence(fact));
  for (const i of f.message.inferences) if (!canFailCi(i.certainty)) parts.push(sentence(`Not proven from code: ${i.text}`));
  if (f.remediation.trim() !== "") parts.push(sentence(`Fix: ${f.remediation}`));
  return parts.filter((p) => p !== "").join(" ");
}

function ruleDescriptor(rule: Rule): Record<string, unknown> {
  const short = nonEmpty(rule.title, rule.id);
  const full = nonEmpty(rule.looksAt, short);
  const why = nonEmpty(rule.why, full);
  const fix = rule.remediation.trim();
  const explain = `${TOOL_NAME} explain ${rule.id}`;
  const text = [why, ...(fix === "" ? [] : [`Fix: ${fix}`]), `More: ${explain}`].join("\n\n");
  const markdown = [why, ...(fix === "" ? [] : [`**Fix:** ${fix}`]), `More: \`${explain}\``].join("\n\n");
  const tags = [...ruleConcerns(rule), ...(rule.experimental ? ["experimental"] : [])];
  return {
    id: rule.id,
    shortDescription: { text: short },
    fullDescription: { text: full },
    help: { text, markdown },
    defaultConfiguration: { level: rule.severity },
    properties: { tags },
  };
}

/** A rule for a finding whose rule is not in the run's list (never in a normal run): built from the finding. */
function findingRule(f: Finding): Rule {
  return { id: f.ruleId, title: f.title, concern: f.concern, severity: f.severity, experimental: false, looksAt: "", why: "", remediation: "", evaluate: () => [] };
}

/** The SARIF level of a result: its severity when it counts for CI (see the contract above), else "note". */
export function resultLevel(f: Finding, rule: Rule | undefined): Severity {
  if (f.status !== "new" || !canFailCi(f.certainty) || NEVER_COUNTED.has(f.ruleId) || rule?.experimental === true) return "note";
  return f.severity;
}

export function renderSarif(report: ScanReport, options: SarifOptions): string {
  const byId = new Map<string, Rule>();
  for (const r of options.rules) byId.set(r.id, r);
  for (const f of report.findings) if (!byId.has(f.ruleId)) byId.set(f.ruleId, findingRule(f));
  const rules = [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const index = new Map(rules.map((r, i) => [r.id, i]));
  const kb = loadKnowledgeBase();

  const hashes = new Map<string, string[] | null>();
  const hashOf = (l: SourceLocation): string | null => {
    let list = hashes.get(l.file);
    if (list === undefined) {
      const bytes = options.readBytes(l.file);
      list = bytes === null ? null : lineHashes(hashText(bytes));
      hashes.set(l.file, list);
    }
    return list?.[l.startLine - 1] ?? null;
  };

  const results = report.findings.map((f) => {
    const rule = byId.get(f.ruleId);
    const hash = hashOf(f.location);
    const result: Record<string, unknown> = {
      ruleId: f.ruleId,
      ruleIndex: index.get(f.ruleId),
      level: resultLevel(f, rule),
      message: { text: redactEvidence(message(f, rule), kb) },
      locations: [{ physicalLocation: physical(f.location) }],
      partialFingerprints: hash === null ? {} : { primaryLocationLineHash: hash },
    };
    if (f.relatedLocations !== undefined && f.relatedLocations.length > 0) {
      result["relatedLocations"] = f.relatedLocations.map((r, i) => ({ id: i + 1, physicalLocation: physical(r.location), message: { text: sentence(r.message) } }));
    }
    if (f.status === "suppressed" && f.suppression !== null) {
      result["suppressions"] = [{ kind: "inSource", status: "accepted", justification: redactEvidence(f.suppression.reason, kb), location: { physicalLocation: physical(f.suppression.location) } }];
    }
    if (options.baseline && f.status !== "suppressed") result["baselineState"] = f.status === "known" ? "unchanged" : "new";
    if (f.edit !== null) {
      result["fixes"] = [
        {
          description: { text: nonEmpty(f.remediation, `Replace ${f.edit.written} with ${f.edit.replacement}`) },
          artifactChanges: [{ artifactLocation: { uri: uri(f.edit.location.file), uriBaseId: SRCROOT }, replacements: [{ deletedRegion: region(f.edit.location), insertedContent: { text: f.edit.replacement } }] }],
        },
      ];
    }
    result["properties"] = { severity: f.severity, certainty: f.certainty, status: f.status, vendor: f.vendor, concern: f.concern, fingerprint: f.fingerprint };
    return result;
  });

  const notJudged = presentVendors(report.vendors).map((v) => ({ id: v.vendor, name: v.name }));
  // Judged vendors also used in forms their judged file does not read (listed once, as judged).
  const formsNotJudged = judgedVendors(report.vendors)
    .filter((v) => (v.alsoUsedNotJudged ?? []).length > 0)
    .map((v) => ({ id: v.vendor, name: vendorName(v.vendor), forms: (v.alsoUsedNotJudged ?? []).map((e) => ({ kind: e.kind, item: e.item })) }));
  const log = {
    $schema: SARIF_SCHEMA,
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: TOOL_NAME,
            semanticVersion: TOOL_VERSION,
            rules: rules.map(ruleDescriptor),
            properties: { knowledgeBaseChecked: report.tool.kbChecked },
          },
        },
        // No entry point found: a warning notification of the run (ScanReport.noEntryPoint).
        ...(report.noEntryPoint === undefined
          ? {}
          : { invocations: [{ executionSuccessful: true, toolExecutionNotifications: [{ descriptor: { id: "no-entry-point" }, level: "warning", message: { text: report.noEntryPoint } }] }] }),
        columnKind: "utf16CodeUnits",
        results,
        properties: {
          filesListed: report.files.listed,
          filesRead: report.files.read,
          filesNotRead: report.filesNotRead.length,
          suppressed: report.suppressed.count,
          invalidSuppressionComments: report.suppressed.invalid.length,
          // Products seen but not judged in this version (only when there are any, so a report without
          // them is unchanged).
          ...(notJudged.length > 0 ? { vendorsNotJudged: notJudged } : {}),
          ...(formsNotJudged.length > 0 ? { vendorFormsNotJudged: formsNotJudged } : {}),
          // --resolve-remote: what was fetched for each PostHog setup (the key masked), or why not
          // (only when the feature is on).
          ...(report.remote === undefined ? {} : { projectSettings: report.remote.map((r) => ({ ...r })) }),
          // Replay settings the scan could not tell from code: neither a result nor cleared (only when
          // there are any).
          ...(report.couldNotTell !== undefined && report.couldNotTell.length > 0
            ? { couldNotTell: report.couldNotTell.map((u) => ({ vendor: u.vendor, file: u.location.file, line: u.location.startLine, settings: u.settings.map((x) => ({ concern: x.concern, ruleIds: [...x.ruleIds], ...(x.reported === true ? { reported: true } : {}) })) })) }
            : {}),
        },
      },
    ],
  };
  return `${JSON.stringify(log, null, 2)}\n`;
}
