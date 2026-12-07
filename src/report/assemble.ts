// From resolved init sites and rule hits to the report objects.
//
// Contract:
// - summarizeVendors: one VendorSummary per vendor found, sorted by vendor id.
// - notVisibleFromCode: the knowledge base's notVisibleFromCode for every vendor found.
// - buildFindings: applies the SDK-off and replay gates: a gate never removes
//   a finding; it caps the finding at "unresolved" and adds its evidence (Finding.gate and an
//   inference that says what was not proven), the init's open state (an SDK or recording whose state
//   is "unknown" caps every finding tied to the init, a call site's included, at "unresolved", with
//   what it rests on), reachability (not reached -> unresolved), the
//   configuration's rule overrides, --experimental (experimental rules and guesses from names), suppression
//   comments and the baseline, redaction and fingerprints;
//   one finding per rule, vendor and location (the strongest certainty, then the higher severity; the others'
//   facts are kept on it); sorted by file, line, column, rule id.

import { startConditions } from "../facts/conditions.ts";
import { vendorOf } from "../kb/lookup.ts";
import { weakest } from "../effective/certainty.ts";
import { CERTAINTY_ORDER } from "../types.ts";
import type {
  Certainty,
  Concern,
  ConditionFact,
  Destination,
  EffectiveSetting,
  FileFacts,
  Finding,
  FindingEdit,
  FindingGate,
  KbOption,
  KnowledgeBase,
  ProvenanceEntry,
  PackageVersion,
  PresentVendor,
  Reachability,
  ReportVendor,
  RelPath,
  ResolvedInit,
  ResolvedValue,
  Rule,
  RuleHit,
  SourceLocation,
  TargetFs,
  ToolConfig,
  KbSdkGate,
  VendorId,
  VendorSummary,
} from "../types.ts";
import { fingerprint } from "./fingerprint.ts";
import { certaintyLabel, concernLabel, vendorName } from "./labels.ts";
import { redactEvidence } from "./redact.ts";
import { classifyFile } from "../walk/walk.ts";
import { compareLocations } from "../facts/ast.ts";
import { spreadAlternatives } from "../resolve/resolve.ts";
import { isRuntimeHeld } from "../reach/reach.ts";
import { recordingOffWhy } from "../rules/core.ts";

/**
 * Concerns whose defaults apply to nearly everyone: listed in the header, never reported as findings
 * (first paragraph). Region and destination have their own column.
 */
export const HEADER_CONCERNS: readonly Concern[] = ["url.capture", "pii.ip", "consent.signals", "storage.persistence", "pii.defaults", "feedback.screenshot"];

export const REPLAY_RANK: Readonly<Record<VendorSummary["replay"], number>> = {
  possible: 0,
  "dashboard-dependent": 1,
  unknown: 2,
  impossible: 3,
  none: 4,
};

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function checkedOf(setting: EffectiveSetting): string | null {
  for (const p of setting.provenance) if (p.kind === "kb-default" || p.kind === "delivered-script") return p.checked;
  return null;
}

/** Header-only defaults of one init, each with its concern: concerns that are sent without the code asking for it. */
export function listedDefaultEntries(init: ResolvedInit): { concern: Concern; text: string }[] {
  const out: { concern: Concern; text: string }[] = [];
  for (const s of init.effective) {
    const own = HEADER_CONCERNS.includes(s.concern) && s.state !== "protected" && s.state !== "unknown" && s.decidedBy.winner !== "code" && s.decidedBy.winner !== "declared";
    if (own) {
      const label = s.state === "dashboard-dependent" ? certaintyLabel("dashboard") : certaintyLabel(s.certainty, checkedOf(s));
      out.push({ concern: s.concern, text: `${concernLabel(s.concern)} [${label}]` });
    } else if (s.listed !== undefined) {
      // A listed default (KbOption.listed), shown whatever the concern's own state.
      const l = s.listed;
      const label = l.state === "dashboard-dependent" ? certaintyLabel("dashboard") : certaintyLabel(l.certainty, checkedOf({ ...s, provenance: l.provenance }));
      out.push({ concern: s.concern, text: `${concernLabel(s.concern)} [${label}]` });
    }
    // A header item of its own (KbOption.listed `{ item }`), shown as its own text, written in code or not.
    for (const it of s.listedItems ?? []) {
      const label = it.state === "dashboard-dependent" ? certaintyLabel("dashboard") : certaintyLabel(it.certainty, checkedOf({ ...s, provenance: it.provenance }));
      out.push({ concern: s.concern, text: `${it.text} [${label}]` });
    }
  }
  return out;
}

function listedDefaults(init: ResolvedInit): string[] {
  return listedDefaultEntries(init).map((e) => e.text);
}

function versionKey(v: PackageVersion): string {
  return `${v.package}\0${v.version ?? ""}\0${JSON.stringify(v.source)}`;
}

function destinationKey(d: Destination): string {
  return `${d.kind}\0${d.region}\0${d.host ?? ""}\0${d.conditional === true ? "conditional" : ""}`;
}

export function summarizeVendors(
  inits: readonly ResolvedInit[],
  kb: KnowledgeBase,
  withoutInit: ReadonlyMap<VendorId, readonly SourceLocation[]> = new Map(),
): VendorSummary[] {
  const byVendor = new Map<VendorId, ResolvedInit[]>();
  for (const init of inits) {
    const list = byVendor.get(init.site.vendor) ?? [];
    list.push(init);
    byVendor.set(init.site.vendor, list);
  }
  const out: VendorSummary[] = [];
  for (const vendor of [...new Set([...byVendor.keys(), ...withoutInit.keys()])].sort(cmp)) {
    const list = byVendor.get(vendor) ?? [];
    const usedAt = withoutInit.get(vendor);
    if (list.length === 0 && usedAt !== undefined) {
      const at = [...usedAt].sort(compareLocations).filter((l, i, a) => i === 0 || compareLocations(l, a[i - 1] as SourceLocation) !== 0);
      out.push({ vendor, judged: true, packages: [], initSites: [], replay: "unknown", destinations: [], startsAtLoad: null, listedDefaults: [], usedWithoutInit: at });
      continue;
    }
    const packages = new Map<string, PackageVersion>();
    for (const i of list) if (i.version !== null) packages.set(versionKey(i.version), i.version);
    const destinations = new Map<string, Destination>();
    for (const i of list) if (!i.site.inString) destinations.set(destinationKey(i.destination), i.destination);
    const hasReplay = (vendorOf(kb, vendor)?.options ?? []).some((o) => o.concern.startsWith("replay."));
    let replay: VendorSummary["replay"] = hasReplay ? "impossible" : "none";
    if (hasReplay) {
      for (const i of list) if (REPLAY_RANK[i.enablement.replay] < REPLAY_RANK[replay]) replay = i.enablement.replay;
    }
    const starts = list.filter((i) => !i.site.inString).map((i) => i.enablement.startsAtLoad);
    const startsAtLoad = starts.some((s) => s === true) ? true : starts.length > 0 && starts.every((s) => s === false) ? false : null;
    // The same two readings as each init's own line: not known while the SDK appears off, else a condition.
    const open = new Set(list.filter((i) => !i.site.inString && i.enablement.startsAtLoad === null).map((i) => (i.enablement.sdk === "disabled" ? "not-known" : "condition")));
    const startsAtLoadOpen: VendorSummary["startsAtLoadOpen"] = open.size > 1 ? "both" : open.has("not-known") ? "not-known" : open.has("condition") ? "condition" : undefined;
    out.push({
      vendor,
      judged: true,
      packages: [...packages.entries()].sort((a, b) => cmp(a[0], b[0])).map(([, v]) => v),
      initSites: list.map((i) => i.site.id).sort(cmp),
      replay,
      destinations: [...destinations.entries()].sort((a, b) => cmp(a[0], b[0])).map(([, d]) => d),
      startsAtLoad,
      ...(startsAtLoad === null && startsAtLoadOpen !== undefined ? { startsAtLoadOpen } : {}),
      listedDefaults: [...new Set(list.flatMap(listedDefaults))].sort(cmp),
    });
  }
  return out;
}

/**
 * The judged vendors and the products only seen, in one list sorted by vendor id. A vendor is
 * listed once: when it is judged and also seen in forms its judged file does not read, those forms
 * are named on the judged entry (alsoUsedNotJudged), not as a second entry.
 */
export function withPresentVendors(judged: readonly VendorSummary[], present: readonly PresentVendor[]): ReportVendor[] {
  const extra = new Map(present.map((p) => [p.vendor, p.evidence]));
  const merged = judged.map((v): VendorSummary => {
    const forms = extra.get(v.vendor);
    return forms === undefined || forms.length === 0 ? v : { ...v, alsoUsedNotJudged: forms };
  });
  const ids = new Set<string>(judged.map((v) => v.vendor));
  return [...merged, ...present.filter((p) => !ids.has(p.vendor))].sort((a, b) => cmp(a.vendor, b.vendor));
}

/** The judged vendors of a report's vendor list. */
export function judgedVendors(list: readonly ReportVendor[]): VendorSummary[] {
  return list.filter((v): v is VendorSummary => v.judged);
}

/** The products of a report's vendor list that are seen but not judged in this version. */
export function presentVendors(list: readonly ReportVendor[]): PresentVendor[] {
  return list.filter((v): v is PresentVendor => !v.judged);
}

export function notVisibleFromCode(
  vendors: readonly VendorId[],
  kb: KnowledgeBase,
): { vendor: VendorId; items: string[] }[] {
  const out: { vendor: VendorId; items: string[] }[] = [];
  for (const vendor of [...new Set(vendors)].sort(cmp)) {
    const v = vendorOf(kb, vendor);
    if (v === null || v.notVisibleFromCode.length === 0) continue;
    out.push({ vendor, items: [...v.notVisibleFromCode] });
  }
  return out;
}

/**
 * The knowledge-base option whose `fix` a finding's Fix line names: the option that exposes the
 * concern, else another exposing option, else any option of the concern with a fix that exists at the
 * finding's init shape (an option kept at other shapes, KbOption.shapes, is not one the code at this
 * site can set: Braintrust's `noTraceIO` belongs to `wrapTraced`, not to `wrapOpenAI`).
 */
export function fixOptionFor(kb: KnowledgeBase, vendor: VendorId, concern: Concern, effective: EffectiveSetting | null): KbOption | undefined {
  const options = vendorOf(kb, vendor)?.options ?? [];
  const exposed = (effective?.exposedBy ?? []).map((id) => options.find((o) => o.id === id));
  const atSite = (o: KbOption): boolean => effective === null || o.shapes === undefined || effective.options.includes(o.id);
  return exposed.find((o) => o?.fix !== undefined && o.concern === concern) ?? exposed.find((o) => o?.fix !== undefined) ?? options.find((o) => o.concern === concern && o.fix !== undefined && atSite(o));
}

/**
 * The Fix sentence for one finding: the vendor's own change when the knowledge base records one
 * with evidence for the option that exposes the concern (else any option of the concern), then the
 * rule's tail; without one, the rule's vendor-neutral sentence.
 */
export function remediationFor(rule: Rule | undefined, kb: KnowledgeBase, vendor: VendorId, concern: Concern, effective: EffectiveSetting | null, preloadShape: string | null = null): string {
  if (rule === undefined) return "";
  if (rule.fix === undefined) return rule.remediation;
  const option = fixOptionFor(kb, vendor, concern, effective);
  if (option?.fix === undefined) return rule.fix.neutral;
  let text = option.fix.do;
  // A preload is a module named on a script or deployment line, where no option can be
  // written. The Fix names the option only where code can hold it: at another init shape of the
  // option, set up in code instead of the preload; with no such shape, the neutral sentence.
  if (preloadShape !== null) {
    const shapes = vendorOf(kb, vendor)?.initShapes ?? [];
    const inCode = shapes.filter((s) => s.id !== preloadShape && s.match?.kind !== "preload" && (option.shapes === undefined || option.shapes.includes(s.id)));
    if (inCode.length === 0) return rule.fix.neutral;
    text = `set ${vendorName(vendor)} up in code instead of preloading it (a script line cannot hold the setting) and ${text} there`;
  }
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}${rule.fix.tail === undefined ? "" : `; ${rule.fix.tail}`}.`;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * The machine-applicable form of a finding's Fix (JSON only): the option the Fix names exposes the
 * concern, is written once, as a literal on one line directly after its own key in code (not read
 * through a name from elsewhere), and its fix gives the value to write. Otherwise null.
 */
export function editFor(rule: Rule | undefined, kb: KnowledgeBase, hit: Pick<RuleHit, "vendor" | "concern" | "effective">, lineAt: (file: RelPath, line: number) => string): FindingEdit | null {
  if (rule?.fix === undefined || hit.effective === null) return null;
  const option = fixOptionFor(kb, hit.vendor, hit.concern, hit.effective);
  const set = option?.fix?.set;
  if (option === undefined || set === undefined || !(hit.effective.exposedBy ?? []).includes(option.id)) return null;
  const written = hit.effective.provenance.filter((p): p is Extract<ProvenanceEntry, { kind: "code" }> => p.kind === "code" && p.absent !== true && p.optionId === option.id);
  const only = written.length === 1 ? (written[0] as Extract<ProvenanceEntry, { kind: "code" }>) : null;
  if (only === null || only.via.length > 0 || only.location.startLine !== only.location.endLine) return null;
  const at = only.location;
  const line = lineAt(at.file, at.startLine);
  const text = line.slice(at.startColumn - 1, at.endColumn - 1);
  if (!LITERAL.test(text) || text === set) return null;
  const name = option.id.split(".").pop() ?? option.id;
  if (!new RegExp(`(?:^|[\\s{,])["']?${escapeRe(name)}["']?\\s*:\\s*$`).test(line.slice(0, at.startColumn - 1))) return null;
  return { location: at, written: text, replacement: set };
}

export interface BuildFindingsInput {
  hits: readonly RuleHit[];
  inits: readonly ResolvedInit[];
  facts: readonly FileFacts[];
  fs: TargetFs;
  kb: KnowledgeBase;
  config: ToolConfig;
  experimental: boolean;
  /** The rules that produced the hits (title, remediation, experimental flag). */
  rules?: readonly Rule[];
  /** Reachability of a file that is not an init file (call-based rules). */
  reach?: (file: RelPath) => Reachability;
  /** A package's version for a file, from its nearest manifest and lockfile (a call tied to no init). */
  versionOf?: (file: RelPath, packageName: string) => PackageVersion | null;
  /** Dotenv files a .gitignore lists (WalkedFile.gitIgnored): whether they are committed is not visible. */
  gitIgnored?: ReadonlySet<RelPath>;
  /** The values of keys found by where they are assigned (src/facts/assigned.ts): hidden in every evidence line and fact. */
  secrets?: readonly string[];
}

const NOT_COMPUTED: Reachability = { status: "unknown", entry: null, chain: [], reason: "reachability was not computed for this file" };
export const DEPLOYMENT_FILE: Reachability = { status: "not-reached", entry: null, chain: [], reason: "a deployment file: the build or the deployment reads it, nothing imports it" };
export const GITIGNORED_FILE: Reachability = { status: "unknown", entry: null, chain: [], reason: "listed in .gitignore: whether it is committed, and so read by a build or a deployment, is not visible from the files" };

function docsFor(kb: KnowledgeBase, vendor: VendorId, setting: EffectiveSetting | null): string[] {
  if (setting === null) return [];
  const v = vendorOf(kb, vendor);
  const urls = new Set<string>();
  for (const id of setting.options) {
    const option = v?.options.find((o) => o.id === id);
    for (const e of [...(option?.dashboard.evidence ?? []), ...(option?.defaults.flatMap((d) => d.evidence) ?? [])]) {
      if (e.kind === "doc") urls.add(e.url);
    }
  }
  return [...urls].sort(cmp);
}

/**
 * The gate a hit's init is under, or null: the SDK appears off in code (every concern but
 * key.embedded, SH-003), or recording appears not to happen (replay concerns). A gate never removes
 * the finding: it caps it at "unresolved" and carries the gate's evidence.
 */
/**
 * Whether the tied init leaves open what a finding of `hit` depends on: the SDK may or may not run
 * (enablement "unknown"), or, for a replay concern, recording may or may not happen. A key in a file
 * (key.embedded, SH-003) is a fact of that file and is never capped this way.
 */
export function openByInit(hit: Pick<RuleHit, "concern" | "ruleId">, init: ResolvedInit | null): boolean {
  if (init === null || init.site.inString) return false;
  if (hit.concern === "key.embedded" || hit.ruleId === "SH-003") return false;
  return init.enablement.sdk === "unknown" || (hit.concern.startsWith("replay.") && init.enablement.replay === "unknown");
}

/**
 * The most a finding tied to `init` may claim: "unresolved" when a gate bears on it (the SDK or
 * recording appears off) or when the init leaves the SDK's or recording's state open (openByInit);
 * otherwise no cap ("code"). The same cap applies to every finding of the init, the init's own and a
 * call site's alike: a call-site finding is never more certain than the init it is tied to.
 */
export function initCap(hit: Pick<RuleHit, "concern" | "ruleId">, init: ResolvedInit | null): Certainty {
  return gateOf(hit, init) !== null || openByInit(hit, init) ? "unresolved" : "code";
}

export function gateOf(hit: Pick<RuleHit, "concern" | "ruleId">, init: ResolvedInit | null): FindingGate | null {
  if (init === null || init.site.inString) return null;
  if (init.enablement.sdk === "disabled" && hit.concern !== "key.embedded" && hit.ruleId !== "SH-003") return { state: "sdk-appears-off", evidence: init.enablement.provenance };
  if (hit.concern.startsWith("replay.") && init.enablement.replay === "impossible") return { state: "recording-appears-off", evidence: init.enablement.provenance };
  return null;
}

/** Where a gate's evidence is, for people: code lines first, then declared values and defaults. */
export function gateEvidenceText(list: readonly ProvenanceEntry[]): string {
  const parts: string[] = [];
  for (const p of list) {
    if (p.kind === "code") parts.push(p.absent === true ? `no call found for ${p.optionId}` : `${p.optionId} at ${p.location.file}:${p.location.startLine}`);
    else if (p.kind === "declared") parts.push(`${p.key} at ${p.configFile}:${p.line}`);
    else if (p.kind === "kb-default") parts.push(`${p.optionId} default ${JSON.stringify(p.value)}`);
  }
  const unique = [...new Set(parts)];
  return unique.length > 3 ? `${unique.slice(0, 3).join("; ")}; +${unique.length - 3} more` : unique.join("; ");
}

/**
 * The part an "unknown" rests on, for people: an element the knowledge base does not name first
 * (closed world), else the first unresolved part.
 */
export function openPart(list: readonly ProvenanceEntry[], skip: ReadonlySet<string> = new Set()): Extract<ProvenanceEntry, { kind: "unresolved" }> | undefined {
  const all = list.filter((p): p is Extract<ProvenanceEntry, { kind: "unresolved" }> => p.kind === "unresolved");
  const open = all.some((p) => !skip.has(p.text)) ? all.filter((p) => !skip.has(p.text)) : all;
  return open.find((p) => p.reason.includes("does not name")) ?? open[0];
}

/**
 * The notes of switches that only stop recording (`off switch <option>`), for a vendor: not why the
 * SDK's own state is open (a recording switch is no reason for the SDK's own state).
 */
function recordingOnlySwitches(kb: KnowledgeBase, vendor: VendorId): Set<string> {
  const text = (g: KbSdkGate): string => `off switch ${"argument" in g.target ? "the key" : g.target.option}`;
  const gates = vendorOf(kb, vendor)?.sdkGates ?? [];
  const sdk = new Set(gates.filter((g) => g.scope === "sdk").map(text));
  return new Set(gates.filter((g) => g.scope !== "sdk").map(text).filter((t) => !sdk.has(t)));
}

/** Recording off in the project settings, as fetched with --resolve-remote, when that is what a gate rests on. */
export function remoteRecordingOff(list: readonly ProvenanceEntry[]): Extract<ProvenanceEntry, { kind: "remote" }> | undefined {
  return list.find((p): p is Extract<ProvenanceEntry, { kind: "remote" }> => p.kind === "remote" && p.recordingOff === true);
}

/** The inference a gate adds to a finding: what appears off, where, and that it is not proven. */
export function gateInference(gate: FindingGate): string {
  const off = gate.state === "recording-appears-off" ? remoteRecordingOff(gate.evidence) : undefined;
  if (off !== undefined) return `Recording off in the project${recordingOffWhy(off)} (fetched ${off.fetchedAt}); the project settings can turn it on with no change to the code`;
  const where = gateEvidenceText(gate.evidence);
  // Recording off as the configuration declares the project's settings (declared.dashboard).
  if (gate.state === "recording-appears-off" && gate.evidence.length > 0 && gate.evidence.every((p) => p.kind === "declared")) {
    return `Recording off in the project as declared (${where}); the project settings can turn it on with no change to the code`;
  }
  const at = where === "" ? "" : ` (${where})`;
  return gate.state === "sdk-appears-off"
    ? `The SDK appears to be switched off in code${at}; not proven: code the scan cannot tie (another file, an opt-in call) can turn it on`
    : `Recording appears to be off in code${at}; not proven: a start call or an integration added elsewhere can turn it on`;
}

function within(at: { file: RelPath; startLine: number; startColumn: number }, range: { file: RelPath; startLine: number; startColumn: number; endLine: number; endColumn: number }): boolean {
  if (at.file !== range.file) return false;
  const afterStart = at.startLine > range.startLine || (at.startLine === range.startLine && at.startColumn >= range.startColumn);
  const beforeEnd = at.startLine < range.endLine || (at.startLine === range.endLine && at.startColumn < range.endColumn);
  return afterStart && beforeEnd;
}

/**
 * The off switches of the SDK written as a value known only at run time (Enablement.sdk
 * "conditional"): shown as conditions of every finding of the init but a key's, with the written
 * expression (`enabled: process.env.NODE_ENV !== "development"` reads "only when process.env.NODE_ENV
 * !== ..."). A switch that is off at a truthy value reads "only when this is false". Only an
 * expression written in the init's own call is shown this way. Run 1 defect: the expression was in the
 * inventory only.
 */
function switchConditions(init: ResolvedInit | null, kb: KnowledgeBase, sourceOf: (from: SourceLocation, to: SourceLocation) => string): ConditionFact[] {
  if (init === null || init.enablement.sdk !== "conditional") return [];
  const gates = (vendorOf(kb, init.site.vendor)?.sdkGates ?? []).filter((g) => g.scope === "sdk" && "option" in g.target);
  const byOption = new Map<string, SourceLocation[]>();
  for (const p of init.enablement.provenance) {
    if (p.kind !== "code" || p.absent === true) continue;
    const id = p.optionId.split(" is written")[0] as string;
    if (!gates.some((g) => "option" in g.target && g.target.option === id)) continue;
    byOption.set(id, [...(byOption.get(id) ?? []), p.location]);
  }
  const out: ConditionFact[] = [];
  for (const [id, places] of [...byOption.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const file = places[0]?.file;
    const same = places.filter((l) => l.file === file);
    const from = [...same].sort((a, b) => a.startLine - b.startLine || a.startColumn - b.startColumn)[0];
    const to = [...same].sort((a, b) => b.endLine - a.endLine || b.endColumn - a.endColumn)[0];
    if (from === undefined || to === undefined) continue;
    // Only an expression written in the init's own call: a value read through names elsewhere is
    // shown by the inventory and by the conditions around the init, not cut out of other lines.
    if (!within(from, init.site.location) || !within(to, init.site.location) || same.length !== places.length) continue;
    const text = sourceOf(from, to).replace(/\s+/g, " ").trim();
    if (text === "") continue;
    // A literal is no run-time condition: written before an unknown spread of its object, the switch
    // is open because the spread may change it, so the spread is the condition (once for every
    // switch it shadows).
    const spreads = LITERAL.test(text) ? laterSpreads(init, from) : [];
    if (spreads.length > 0) {
      for (const at of spreads) {
        const shown = `...${sourceOf(at, at).replace(/\s+/g, " ").trim()}`;
        if (!out.some((c) => c.text === shown && c.location.startLine === at.startLine && c.location.startColumn === at.startColumn)) out.push({ kind: "if", text: shown.length > 120 ? `${shown.slice(0, 117)}...` : shown, location: at });
      }
      continue;
    }
    const offWhenTruthy = gates.some((g) => "option" in g.target && g.target.option === id && g.when.some((w) => w.op === "equals" && w.value === true));
    out.push({ kind: offWhenTruthy ? "else" : "if", text: text.length > 120 ? `${text.slice(0, 117)}...` : text, location: { ...from, endLine: to.endLine, endColumn: to.endColumn } });
  }
  return out;
}

/** A JavaScript literal as written (a boolean, null, a number, a string without substitutions). */
const LITERAL = /^(?:true|false|null|undefined|-?\d[\w.+-]*|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`[^`$\\]*`)$/;

/**
 * Where in the init's call the unknown spreads are written that may replace the value written at
 * `valueAt` (spreads of the same object, after it, its key not written again after them).
 */
function laterSpreads(init: ResolvedInit, valueAt: SourceLocation): SourceLocation[] {
  const same = (a: SourceLocation, b: SourceLocation): boolean => a.file === b.file && a.startLine === b.startLine && a.startColumn === b.startColumn;
  const after = (a: SourceLocation): boolean => a.startLine > valueAt.startLine || (a.startLine === valueAt.startLine && a.startColumn > valueAt.startColumn);
  const find = (v: ResolvedValue | null, depth: number): SourceLocation[] | null => {
    if (v === null || v.kind !== "object" || depth > 16) return null;
    const prop = v.properties.find((p) => same(p.value.origin.at, valueAt));
    if (prop !== undefined) {
      if ((v.overrides ?? []).includes(prop.key)) return [];
      return v.opaque.flatMap((o) => {
        if (spreadAlternatives(o) !== null) return [];
        const at = [o.origin.at, ...o.origin.via].find((l) => within(l, init.site.location));
        return at !== undefined && after(at) ? [at] : [];
      });
    }
    for (const p of v.properties) {
      const r = find(p.value, depth + 1);
      if (r !== null) return r;
    }
    return null;
  };
  return find(init.site.config, 0) ?? [];
}

/**
 * The init's conditions, then those of the integrations a finding's values are written in when such
 * an integration is in the list only under a test (a spread of alternatives of arrays). Shown only;
 * certainty is never read from them.
 */
function findingConditions(init: ResolvedInit | null, hit: RuleHit, switches: readonly ConditionFact[] = []): readonly ConditionFact[] {
  if (init === null) return [];
  const start = startConditions(init.site);
  const own = [...start, ...switches.filter((c) => !start.some((e) => e.text === c.text))];
  const places = [hit.location, ...(hit.effective?.provenance ?? []).flatMap((p) => (p.kind === "code" && p.absent !== true ? [p.location] : []))];
  const extra: ConditionFact[] = [];
  const add = (c: ConditionFact): void => {
    const same = (e: ConditionFact): boolean => e.kind === c.kind && e.text === c.text && e.location.file === c.location.file && e.location.startLine === c.location.startLine && e.location.startColumn === c.location.startColumn;
    if (!extra.some(same) && !own.some(same)) extra.push(c);
  };
  for (const call of init.site.integrations) {
    if (call.conditions === undefined || call.conditions.length === 0) continue;
    if (!places.some((at) => within(at, call.origin.at))) continue;
    for (const c of call.conditions) add(c);
  }
  // A finding placed at a value written in an alternative of a conditional spread in the config is
  // shown under that alternative's test (as for arrays). A finding placed elsewhere (at the init) may hold in
  // either alternative: none is shown.
  for (const branch of spreadBranches(init.site.config)) if (within(hit.location, branch.at)) for (const c of branch.conditions) add(c);
  return extra.length === 0 ? own : [...own, ...extra];
}

/**
 * The alternatives of the conditional spreads in a config (`...(c ? { a } : { b })`, `...(c && { a })`),
 * each with the tests it is spread under, outermost first: the first alternative of a ternary when its
 * test holds, the second when it does not, the right operand of `&&` when its left one holds.
 */
function spreadBranches(v: ResolvedValue | null, under: readonly ConditionFact[] = [], out: { at: SourceLocation; conditions: readonly ConditionFact[] }[] = [], depth = 0): { at: SourceLocation; conditions: readonly ConditionFact[] }[] {
  if (v === null || depth > 32) return out;
  if (v.kind === "object") {
    for (const p of v.properties) spreadBranches(p.value, under, out, depth + 1);
    for (const o of v.opaque) {
      const alternatives = spreadAlternatives(o);
      if (alternatives === null || o.kind !== "one-of") continue;
      const kinds: (ConditionFact["kind"] | null)[] = o.operator === "?:" ? ["ternary", "else"] : [null, "logical-and"];
      alternatives.forEach((a, i) => {
        const kind = kinds[i] ?? null;
        if (a === null) return;
        const conditions = kind === null ? under : [...under, { kind, text: o.testText, location: o.origin.at }];
        branchesOf(a, conditions, out, depth + 1);
      });
    }
  }
  return out;
}

function branchesOf(a: ResolvedValue, conditions: readonly ConditionFact[], out: { at: SourceLocation; conditions: readonly ConditionFact[] }[], depth: number): void {
  const nested = spreadAlternatives(a);
  if (nested !== null && a.kind === "one-of") {
    const kinds: (ConditionFact["kind"] | null)[] = a.operator === "?:" ? ["ternary", "else"] : [null, "logical-and"];
    nested.forEach((x, i) => {
      const kind = kinds[i] ?? null;
      if (x !== null) branchesOf(x, kind === null ? conditions : [...conditions, { kind, text: a.testText, location: a.origin.at }], out, depth + 1);
    });
    return;
  }
  if (conditions.length > 0) out.push({ at: a.origin.at, conditions });
  spreadBranches(a, conditions, out, depth);
}

const SEVERITY_RANK: Record<Finding["severity"], number> = { error: 0, warning: 1, note: 2 };

/**
 * One finding per rule, vendor and location (the same written value reached from two inits, two
 * calls passing one written object): the strongest certainty, then the higher severity, then the
 * first; the facts of the others are added to it, so every call line stays shown.
 */
function oneAtEachLocation(list: readonly Finding[]): Finding[] {
  const groups = new Map<string, Finding[]>();
  for (const f of list) {
    const k = `${f.ruleId}\0${f.vendor}\0${f.concern}\0${f.location.file}\0${f.location.startLine}\0${f.location.startColumn}`;
    const g = groups.get(k);
    if (g === undefined) groups.set(k, [f]);
    else g.push(f);
  }
  const out: Finding[] = [];
  for (const g of groups.values()) {
    const rank = (f: Finding): number => CERTAINTY_ORDER.indexOf(f.certainty) * 10 + SEVERITY_RANK[f.severity];
    const best = g.reduce((a, b) => (rank(b) < rank(a) ? b : a));
    if (g.length === 1) {
      out.push(best);
      continue;
    }
    const facts = [...best.message.facts];
    for (const f of g) for (const t of f.message.facts) if (!facts.includes(t)) facts.push(t);
    out.push({ ...best, message: { ...best.message, facts } });
  }
  return out;
}

/** The SDK a finding is about: its init's, else the package of the untied call it sits at (RuleHit.package). */
function sdkOf(init: ResolvedInit | null, hit: RuleHit, input: BuildFindingsInput): Finding["sdk"] {
  if (init !== null || hit.package === undefined) return { package: init?.site.package ?? null, version: init?.version?.version ?? null, versionSource: init?.version?.source ?? null };
  const version = input.versionOf?.(hit.location.file, hit.package) ?? null;
  return { package: hit.package, version: version?.version ?? null, versionSource: version?.source ?? null };
}

export function buildFindings(input: BuildFindingsInput): Finding[] {
  const rules = input.rules ?? [];
  const lines = new Map<RelPath, readonly string[]>();
  const lineAt = (file: RelPath, line: number): string => {
    let all = lines.get(file);
    if (all === undefined) {
      all = (input.fs.readText(file) ?? "").split(/\r?\n/);
      lines.set(file, all);
    }
    return all[line - 1] ?? "";
  };
  const sourceOf = (from: SourceLocation, to: SourceLocation): string => {
    const parts: string[] = [];
    for (let n = from.startLine; n <= to.endLine; n++) {
      const line = lineAt(from.file, n);
      parts.push(line.slice(n === from.startLine ? from.startColumn - 1 : 0, n === to.endLine ? to.endColumn - 1 : undefined));
    }
    return parts.join(" ");
  };
  const out: Finding[] = [];
  for (const hit of input.hits) {
    const rule = rules.find((r) => r.id === hit.ruleId);
    if (rule?.experimental === true && !input.experimental) continue;
    // A guess from names ("heuristic") is shown only with --experimental, whichever rule made it.
    if (hit.certainty === "heuristic" && !input.experimental) continue;
    const override = input.config.rules[hit.ruleId];
    if (override?.value === "off") continue;
    const init = hit.initId === null ? null : (input.inits.find((i) => i.site.id === hit.initId) ?? null);
    if (init !== null && init.site.inString) continue;
    // A gate (the SDK or recording appears off in code) never removes a finding; it caps it at
    // "unresolved" and says what it rests on.
    const gate = gateOf(hit, init);
    // A key in a deployment file (SH-002, SH-003) is read by the build or the deployment, never
    // imported: reach does not apply to it, and it keeps its certainty.
    const deployKey = init === null && hit.concern === "key.embedded" && classifyFile(hit.location.file) === "deploy";
    // A call site tied to an init in another file reads its own file's reach (the tie already needs an
    // entry that loads that file); the init's is shown beside it (AJ1 D2). Not when the init itself is held
    // because the function its entry's framework calls may never run it (isRuntimeHeld): then nothing the call
    // records may be sent, and the init's reach, with its reason, decides.
    const callElsewhere = hit.callSite === true && init !== null && !deployKey && hit.location.file !== init.site.location.file && !isRuntimeHeld(init.reachability);
    const callReach = callElsewhere ? (input.reach?.(hit.location.file) ?? null) : null;
    // A dotenv file a .gitignore lists may be a local copy that is never committed (WalkedFile.gitIgnored).
    const ignoredDeploy = deployKey && input.gitIgnored?.has(hit.location.file) === true;
    const reachability = ignoredDeploy ? GITIGNORED_FILE : deployKey ? DEPLOYMENT_FILE : (callReach ?? init?.reachability ?? input.reach?.(hit.location.file) ?? NOT_COMPUTED);
    const reached = reachability.status === "reached" || (deployKey && !ignoredDeploy);
    // A hit tied to no init is never capped by a gate, so it never fails CI; a key in a file
    // (key.embedded) is a fact of that file and keeps its certainty.
    const untied = hit.initId === null && hit.concern !== "key.embedded";
    // An init that leaves the SDK's (or recording's) state open caps every finding tied to it, a call
    // site's as its own.
    const unknown = gate === null && openByInit(hit, init);
    const certainty = reached && !untied ? weakest(hit.certainty, initCap(hit, init)) : weakest(hit.certainty, "unresolved");
    const lineText = lineAt(hit.location.file, hit.location.startLine);
    const inferences = [...hit.message.inferences];
    if (gate !== null) inferences.push({ text: gateInference(gate), certainty: "unresolved" });
    else if (init !== null) {
      // Closed world: say what an "unknown" rests on (the element the scan did not recognise).
      const open = openPart(init.enablement.provenance, init.enablement.sdk === "unknown" ? recordingOnlySwitches(input.kb, init.site.vendor) : undefined);
      if (unknown && open !== undefined) {
        const what = init.enablement.sdk === "unknown" ? "whether the SDK runs" : "whether recording happens";
        inferences.push({ text: `Could not tell ${what}: ${open.text} at ${open.location.file}:${open.location.startLine} (${open.reason})`, certainty: "unresolved" });
      }
    }
    if (!reached) inferences.push({ text: reachability.reason ?? "the file could not be shown to be used", certainty: "unresolved" });
    else if (untied && gate === null && hit.certainty !== weakest(hit.certainty, "unresolved")) inferences.push({ text: "not tied to an init found in this project", certainty: "unresolved" });
    out.push({
      ruleId: hit.ruleId,
      title: rule?.title ?? hit.ruleId,
      severity: override === undefined ? hit.severity : (override.value as Finding["severity"]),
      certainty,
      vendor: hit.vendor,
      concern: hit.concern,
      sdk: sdkOf(init, hit, input),
      location: hit.location,
      ...(hit.relatedLocations === undefined || hit.relatedLocations.length === 0 ? {} : { relatedLocations: hit.relatedLocations }),
      evidence: redactEvidence(lineText.trim(), input.kb, input.secrets),
      effective: hit.effective,
      enablement: init?.enablement ?? null,
      gate,
      conditions: findingConditions(init, hit, hit.concern === "key.embedded" ? [] : switchConditions(init, input.kb, sourceOf)),
      reachability,
      ...(callReach !== null && init !== null ? { initReachability: init.reachability } : {}),
      fingerprint: fingerprint(hit.ruleId, hit.location.file, lineText),
      message: { facts: hit.message.facts.map((f) => redactEvidence(f, input.kb, input.secrets)), inferences: inferences.map((i) => ({ ...i, text: redactEvidence(i.text, input.kb, input.secrets) })) },
      remediation: remediationFor(rule, input.kb, hit.vendor, hit.concern, hit.effective, init?.site.preload !== undefined ? init.site.shapeId : null),
      edit: editFor(rule, input.kb, hit, lineAt),
      docs: docsFor(input.kb, hit.vendor, hit.effective),
      destination: init?.destination ?? { kind: "unknown", region: "unknown", host: null },
      status: "new",
      suppression: null,
    });
  }
  return oneAtEachLocation(out).sort(
    (a, b) =>
      cmp(a.location.file, b.location.file) ||
      a.location.startLine - b.location.startLine ||
      a.location.startColumn - b.location.startColumn ||
      cmp(a.ruleId, b.ruleId) ||
      cmp(a.fingerprint, b.fingerprint),
  );
}
