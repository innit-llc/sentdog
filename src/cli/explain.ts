// `explain <rule>` and `kb show <vendor> [--option <id>]`.
// Both read only the bundled rules and knowledge base: no target, no network. English only; no statute
// text, no legal-conclusion words.

import { UsageError } from "../errors.ts";
import { loadKnowledgeBase } from "../kb/load.ts";
import { concernLabel, vendorName } from "../report/labels.ts";
import type { Style } from "../report/style.ts";
import { RULES, ruleById } from "../rules/index.ts";
import type { KbEvidence, KbOption, KbVendor, KnowledgeBase, Rule, VendorId } from "../types.ts";
import { ruleConcerns } from "../types.ts";

function sourceOf(e: KbEvidence): string {
  if (e.kind === "tarball") return `${e.package}@${e.version} ${e.file}${e.line === null ? " (searched, not found)" : `:${e.line}`}`;
  if (e.kind === "doc") return `${e.url} (retrieved ${e.retrieved})`;
  return `${e.url}${e.line === undefined ? "" : `:${e.line}`} (retrieved ${e.retrieved})`;
}

/** The text of a source as the knowledge base records it: the line found, the passage quoted, or what was searched for and not found. */
function evidenceTextOf(e: KbEvidence): string {
  if (e.kind === "doc") return `quote: ${e.quote}`;
  if (e.kind === "tarball" && e.line === null) return `searched for: ${e.excerpt}`;
  return `excerpt: ${e.excerpt}`;
}

/** The official documentation pages the knowledge base cites for a concern, per vendor. */
function docsFor(kb: KnowledgeBase, concern: KbOption["concern"]): { vendor: VendorId; urls: string[] }[] {
  const out: { vendor: VendorId; urls: string[] }[] = [];
  for (const v of kb.vendors) {
    const urls = new Set<string>();
    for (const o of v.options) {
      if (o.concern !== concern) continue;
      for (const e of [...o.dashboard.evidence, ...o.defaults.flatMap((d) => d.evidence)]) if (e.kind === "doc") urls.add(e.url);
    }
    if (urls.size > 0) out.push({ vendor: v.vendor, urls: [...urls].sort() });
  }
  return out;
}

/**
 * The fix, never mixing vendors: a rule with per-vendor fixes gives its vendor-neutral sentence,
 * then each vendor's own change from the knowledge base (an option with evidence); another rule
 * gives its remediation.
 */
function howToFix(rule: Rule, kb: KnowledgeBase): string[] {
  if (rule.fix === undefined) return [`  ${rule.remediation}`];
  const out = [`  ${rule.fix.neutral}`];
  for (const v of kb.vendors) {
    const fixes = [...new Set(v.options.filter((o) => ruleConcerns(rule).includes(o.concern) && o.fix !== undefined).map((o) => o.fix?.do as string))].sort();
    if (fixes.length > 0) out.push(`  ${vendorName(v.vendor)}: ${fixes.join("; ")}`);
  }
  return out;
}

export function renderExplain(ruleId: string, style: Style, kb: KnowledgeBase = loadKnowledgeBase()): string {
  const rule = ruleById(ruleId);
  if (rule === null) throw new UsageError(`unknown rule "${ruleId}" (rules: ${RULES.map((r) => r.id).join(", ")})`);
  const lines = [
    `${style.bold(rule.id)}  ${style.bold(rule.title)}`,
    style.dim(`severity: ${rule.severity} · concern: ${rule.concern} (${concernLabel(rule.concern)})${rule.experimental ? " · experimental: shown only with --experimental, never fails CI" : ""}`),
    "",
    style.cyan("What it looks at"),
    `  ${rule.looksAt}`,
    style.cyan("Why it matters"),
    `  ${rule.why}`,
    style.cyan("How to fix"),
    ...howToFix(rule, kb),
  ];
  const docs = docsFor(kb, rule.concern);
  if (docs.length > 0) {
    lines.push(style.cyan("Vendor documentation"));
    for (const d of docs) for (const u of d.urls) lines.push(`  ${vendorName(d.vendor)}: ${u}`);
  }
  lines.push("", style.dim("Certainty: findings fail CI only when the value is set in code or is the SDK default of the version in use."), "");
  return lines.join("\n");
}

function vendorFor(kb: KnowledgeBase, id: string): KbVendor {
  const v = kb.vendors.find((x) => x.vendor === id.trim().toLowerCase());
  if (v === undefined) throw new UsageError(`unknown vendor "${id}" (vendors: ${kb.vendors.map((x) => x.vendor).join(", ")})`);
  return v;
}

export function renderKbShow(vendorId: string, optionId: string | null, style: Style, kb: KnowledgeBase = loadKnowledgeBase()): string {
  const v = vendorFor(kb, vendorId);
  const lines: string[] = [];
  if (optionId === null) {
    lines.push(`${style.bold(vendorName(v.vendor))} ${style.dim(`(${v.vendor}) · knowledge base checked ${v.checked}`)}`);
    lines.push(style.cyan("Packages"));
    for (const p of v.packages) lines.push(`  ${p.name}  ${style.dim(`${p.role}, latest checked ${p.latest}`)}`);
    lines.push(style.cyan("Options"), style.dim("  id  concern  default rows (status)"));
    for (const o of [...v.options].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
      const rows = o.defaults.map((d) => `${d.versions}: ${d.status}`).join("; ");
      lines.push(`  ${o.id}  ${style.dim(o.concern)}  ${rows === "" ? style.dim("no default row") : rows}`);
    }
    lines.push("", style.dim(`Details of one option: kb show ${v.vendor} --option <id>`), "");
    return lines.join("\n");
  }
  const o = v.options.find((x) => x.id === optionId);
  if (o === undefined) throw new UsageError(`unknown option "${optionId}" for ${v.vendor} (see: kb show ${v.vendor})`);
  lines.push(`${style.bold(`${vendorName(v.vendor)} ${o.id}`)}  ${style.dim(`${o.concern} (${concernLabel(o.concern)})`)}`);
  lines.push(`  where: ${o.where}`, `  type: ${o.type}`, `  effect: ${o.effect}`);
  if (o.notes !== undefined) lines.push(`  notes: ${o.notes}`);
  if (o.risky !== undefined) lines.push(`  risky when: ${o.risky.length === 0 ? "never" : o.risky.map((r) => ("value" in r ? `${r.op} ${JSON.stringify(r.value)}` : r.op)).join(" or ")}`);
  if (o.activatedBy !== undefined) lines.push(`  matters only when set: ${o.activatedBy.join(", ")}`);
  lines.push(style.cyan("Defaults"));
  if (o.defaults.length === 0) lines.push(style.dim("  no default row"));
  for (const d of o.defaults) {
    const status = d.status === "unverified" ? style.yellow(d.status) : style.green(d.status);
    lines.push(`  ${d.versions}  ${JSON.stringify(d.value)}  ${status}  ${style.dim(`checked ${d.checkedVersions.join(", ") || "-"}`)}`);
    for (const e of d.evidence) lines.push(style.dim(`    source: ${sourceOf(e)}`), style.dim(`      ${evidenceTextOf(e)}`));
    if (d.notes !== undefined) lines.push(style.dim(`    note: ${d.notes}`));
  }
  lines.push(style.cyan("Dashboard"));
  lines.push(`  can set: ${o.dashboard.canSet ? "yes" : "no"} · who decides: ${o.dashboard.rule?.kind ?? "not recorded"}${o.dashboard.rule?.ifOption === undefined ? "" : ` (${o.dashboard.rule.ifOption})`}`);
  lines.push(`  ${o.dashboard.precedence}`);
  for (const e of o.dashboard.evidence) lines.push(style.dim(`    source: ${sourceOf(e)}`), style.dim(`      ${evidenceTextOf(e)}`));
  lines.push("");
  return lines.join("\n");
}
