// Terminal output.
//
// Contract (scan):
// - Header: tool, version, knowledge-base check date, files listed and read, "offline"; the elapsed
//   time only when RenderContext.elapsedMs is set (a terminal), so piped output is deterministic.
//   Then the one-line verdict (what fails CI, below the threshold, to check, suppressed, the exit
//   code), printed again at the bottom because CI logs are read from the end.
// - Per vendor: its inits outside test files, replay, where it sends, when it starts and the
//   defaults that apply to everyone, said once. No column alignment anywhere: every line
//   is an indent and text, so a narrow terminal (80 columns) or a CI log that wraps it still reads.
// - Findings in three groups: "Fail CI"; "Below the CI threshold" (proven from code, not counted:
//   below --fail-on, in the baseline, an experimental rule); "To check" (not proven from code).
//   Inside each: severity, then path. Severity is high, medium or low and is never merged with
//   certainty; red only for what fails CI.
// - A finding: the title line (marker, severity, vendor and title, certainty, rule id; a finding to
//   check uses the rule's checkTitle, which does not assert the outcome); the path on its own line;
//   the written code; what is sent and to whom, with the condition when it is not certain;
//   "Unclear because:" for a finding to check; Fix; "If this is intended:" with the exact
//   suppression comment, on a finding that fails CI (every finding with --verbose; the others share
//   one line at the end). Findings of one vendor on one line that the same Fix covers are one block.
// - Round 4: the sample rates are said once, on the vendor heading; the one start condition shown is
//   the check that decides; a default statement names the setups it holds for; user-facing words are
//   "set up" and "setup call", not "init" or "link".
// - Findings in test, story, mock, fixture and example files, suppressed findings, files not read and
//   the settings code cannot see are count lines with the flag that lists them.
// - --verbose adds the reasoning under each finding (facts, inferences, conditions) and the lists.
//   Display only: the findings, the counts and the exit code are the same with or without it;
//   JSON keeps everything.
// - English only, no legal-conclusion words.
// - `inventory` adds, per init, what the SDK sends for each concern the knowledge base covers.

import { canFailCi } from "../effective/certainty.ts";
import type {
  ConditionFact,
  Destination,
  EffectiveSetting,
  FileNotRead,
  FileNotReadReason,
  Finding,
  InventoryReport,
  ProvenanceEntry,
  Reachability,
  RenderContext,
  ResolvedInit,
  Rule,
  ScanReport,
  Severity,
  SourceLocation,
  PresenceEvidence,
  VendorId,
  VendorSummary,
} from "../types.ts";
import { NEVER_COUNTED, countsForCi } from "../cli/exit.ts";
import { scriptLabel } from "../presence/presence.ts";
import { DEPLOYMENT_FILE, GITIGNORED_FILE, REPLAY_RANK, remoteRecordingOff, fixOptionFor, gateEvidenceText, judgedVendors, listedDefaultEntries, openPart, presentVendors } from "./assemble.ts";
import { suppressionComment, suppressionText } from "./suppress.ts";
import type { FailOn } from "../cli/args.ts";
import {
  SEVERITY_WORDS,
  certaintyWord,
  concernLabel,
  destinationLabel,
  groupDigits,
  plainText,
  replayLabel,
  stateLabel,
  vendorName,
  versionLabel,
} from "./labels.ts";
import { createStyle, type Style } from "./style.ts";
import { conditionWording, startConditions } from "../facts/conditions.ts";
import { isTestLikePath } from "../reach/reach.ts";
import { recordingOffWhy, remoteFact } from "../rules/core.ts";
import { RECORDING_OFF } from "../remote/plan.ts";
import { INTEGRATION_ONLY, testLikeKind, untoldSettings } from "./untold.ts";
import { CONFIG_FILE_NAME, SUPPRESSION_WORD, TOOL_NAME } from "../name.ts";
import { locatorVersion, readLocator, writtenRateAsRead } from "../effective/effective.ts";
import { locationOf } from "../effective/value.ts";
import { vendorOf } from "../kb/lookup.ts";
import type { TerminalNotes } from "./notes.ts";
import type { Concern, KbVendor, KnowledgeBase, ResolvedValue } from "../types.ts";

export interface PrettyOptions {
  /** For "fails CI"; default "error", as `scan` itself. */
  failOn?: FailOn;
  rules?: readonly Rule[];
  /** --verbose: the reasoning under each finding, and the lists the default view counts. */
  verbose?: boolean;
  /**
   * The run's inits (display only): the vendor lines leave the inits in test files out of the list
   * and show the conditions their findings share. Without them the vendor lines use the summaries.
   */
  inits?: readonly ResolvedInit[];
  /** Source lines to quote and who imports a file (display only). */
  notes?: TerminalNotes;
  /** Without --resolve-remote: the PostHog setups (InitSite.id) it could settle (src/remote/plan.ts couldSettle), for the closing hint. */
  remoteSettleable?: ReadonlySet<string>;
  /** The knowledge base, where no notes give it (the inventory): a "latest" version's date is its vendor's own. */
  kb?: KnowledgeBase;
}

function pad(s: string, width: number): string {
  return s.length >= width ? s : s + " ".repeat(width - s.length);
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${groupDigits(n)} ${n === 1 ? one : many}`;
}

function place(l: { file: string; startLine: number }): string {
  return `${l.file}:${l.startLine}`;
}

/** The finding's other places on its path line: " · sent by the identify call at src/a.ts:12". */
function relatedText(f: Finding, st: Style): string {
  return (f.relatedLocations ?? []).map((r) => ` · ${r.message.charAt(0).toLowerCase()}${r.message.slice(1)} at ${st.cyan(place(r.location))}`).join("");
}

function header(report: ScanReport | InventoryReport, ctx: RenderContext, st: Style): string {
  const parts = [
    st.bold(`${report.tool.name} ${report.tool.version}`),
    `knowledge base checked ${report.tool.kbChecked}`,
    `${plural(report.files.listed, "file")}, ${groupDigits(report.files.read)} read as code`,
  ];
  if (ctx.elapsedMs !== null) parts.push(`${(ctx.elapsedMs / 1000).toFixed(1)} s`);
  const remote = "remote" in report ? report.remote : undefined;
  if (remote === undefined) parts.push(st.green("offline"));
  else parts.push(st.cyan(`PostHog project settings fetched for ${remote.filter((r) => r.fetched).length} of ${plural(remote.length, "setup")}`));
  return parts.join(st.dim(" · "));
}

/** A finding raised by fetched settings: when they were fetched, and how the project limits recording, if it does. */
function fetchedNote(f: Finding): string | null {
  const all = [...(f.effective?.provenance ?? []), ...(f.enablement?.provenance ?? [])].filter((p): p is Extract<ProvenanceEntry, { kind: "remote" }> => p.kind === "remote" && p.recordingOff !== true);
  const first = all[0];
  if (first === undefined) return null;
  const limits = all.find((p) => p.limits !== undefined)?.limits;
  return `fetched ${first.fetchedAt}${limits === undefined ? "" : `; the project records only some sessions (${limits.join(", ")}), and each one it records carries this`}.`;
}

/** --resolve-remote: what was fetched for each setup, from where (the key masked), and what it said; or why not. */
function remoteLines(report: ScanReport, st: Style): string[] {
  if (report.remote === undefined) return [];
  if (report.remote.length === 0) return ["", st.bold("Project settings (--resolve-remote)"), "  No PostHog web setup found: nothing was fetched."];
  return [
    "",
    st.bold("Project settings (--resolve-remote)"),
    ...report.remote.map((r) =>
      r.fetched
        ? `  ${vendorName(r.vendor)} set up at ${st.cyan(r.setup)} · fetched ${r.fetchedAt ?? ""} from ${r.url ?? ""} · ${r.result === RECORDING_OFF ? st.green(r.result) : st.yellow(r.result)}`
        : `  ${vendorName(r.vendor)} set up at ${st.cyan(r.setup)} · not fetched: ${r.result}; its replay findings stay "${certaintyWord("dashboard")}"`,
    ),
  ];
}

/**
 * Without --resolve-remote: PostHog replay findings that depend on the project settings, where a
 * setup writes its project key (or names its variable). Reads only what the scan found.
 */
function remoteHint(report: ScanReport, inits: readonly ResolvedInit[] | undefined, settleable: ReadonlySet<string>, st: Style): string[] {
  if (report.remote !== undefined || inits === undefined) return [];
  const settled = new Set(inits.filter((i) => settleable.has(i.site.id)));
  const cx: Ctx = { notes: undefined, inits };
  const n = report.findings.filter((f) => {
    const init = initOf(f, cx);
    return init !== null && settled.has(init) && f.concern.startsWith("replay.") && f.certainty === "dashboard" && f.status !== "suppressed";
  }).length;
  if (n === 0) return [];
  const setupWord = settled.size === 1 ? "the setup" : "setups";
  return [st.dim(`${plural(n, "PostHog replay finding")} of ${setupWord} whose key the scan can read ${n === 1 ? "depends" : "depend"} on the project settings: --resolve-remote fetches those settings with the public project key and can settle ${n === 1 ? "it" : "them"}.`)];
}

/** An init id is `vendor:file:line:column`; shown as `file:line`. */
function initPlace(id: string): string {
  const parts = id.split(":");
  return `${parts.slice(1, -2).join(":")}:${parts[parts.length - 2] ?? ""}`;
}

function listed(places: readonly string[]): string {
  return places.length <= 2 ? places.join(", ") : `${places.slice(0, 2).join(", ")} and ${places.length - 2} more`;
}

interface VendorView {
  /** Init places outside test-like files. */
  places: string[];
  /** Inits in test-like files, counted, never listed. */
  inTests: number;
  replay: VendorSummary["replay"];
  destinations: readonly Destination[];
  starts: string;
  /** Several inits outside test files: per init its place, then what it records and where it sends, then when it starts. */
  perInit: { place: string; facts: string; starts: string }[];
  /** One init: its written sample rates. */
  rates: string | null;
  /** One init: where it sends, tunnel path named. */
  dest: string | null;
  /** One init: its replay text ("replay: on (20 % of sessions)", "replay: no recorder set up in code"). */
  replayText?: string | null;
  /** Calls and integrations the scan could not link to an init, each named with its place. */
  unlinked: string[];
  /** The inits outside test files, not in a string (empty when the report has no inits). */
  live: readonly ResolvedInit[];
  kv: KbVendor | null;
}

function startsText(startsAtLoad: boolean | null, open: VendorSummary["startsAtLoadOpen"], conditions: readonly string[]): string {
  // "As soon as its code runs", not "at page load": a server SDK has no page.
  if (conditions.length > 0) return `starts when its code runs, ${conditions.join(" and ")}`;
  if (startsAtLoad === true) return "starts as soon as its code runs";
  if (startsAtLoad === false) return "does not start when its code runs (a later call starts it)";
  if (open === "not-known") return "whether it starts when its code runs is unclear from code (the SDK appears off in code)";
  if (open === "both") return "starts only under a condition for one setup; unclear from code for another";
  if (open === "condition") return "starts only under a condition";
  return "whether it starts when its code runs is unclear from code";
}

// ---------------------------------------------------------------------------------------------
// what an init's own code says (display only): sample rates, a tunnel path, hooks, partial selectors

function kbVendor(notes: TerminalNotes | undefined, vendor: VendorId): KbVendor | null {
  return notes === undefined ? null : vendorOf(notes.kb, vendor);
}

/** The written values of one option for an init (config, integrations, key; not later calls). */
function written(init: ResolvedInit, v: KbVendor, optionId: string): { property: string; value: ResolvedValue }[] {
  const option = v.options.find((o) => o.id === optionId);
  const out: { property: string; value: ResolvedValue }[] = [];
  for (const loc of option?.locate ?? []) {
    const r = readLocator(init.site, v, loc, locatorVersion(init.key));
    if (r === null || r.place === "later-call" || r.presence === true) continue;
    const property = "property" in loc ? loc.property.join(".") : optionId;
    for (const value of [...r.read.leaves, ...r.read.blockers]) out.push({ property, value });
  }
  return out;
}

/** A sample rate as a percentage: a share (0..1) times 100, or a value the option already gives as a percentage. */
function percent(n: number, unit: "share" | "percentage" = "share"): string {
  return `${Number((unit === "percentage" ? n : n * 100).toFixed(1))} %`;
}

/**
 * The unit of a sample-rate option, from its knowledge-base type ("percentage 0-100" or "number 0..1").
 * The one option typed as a percentage, Datadog's sessionReplaySampleRate, samples among the sessions
 * the SDK tracks (`@datadog/browser-rum-core` 7.19.0 esm/domain/sessionReplayState.mjs:11 takes it as a
 * child rate of sessionSampleRate), so it is said as a share of tracked sessions.
 */
function rateUnit(type: string | undefined): "share" | "percentage" {
  return /percentage|0-100/i.test(type ?? "") ? "percentage" : "share";
}

/**
 * R-facts: the replay sample rates written in code ("20 % of sessions, 100 % of sessions with an error"),
 * as the SDK reads them (writtenRateAsRead): a rate it takes nothing from (a version that does not read
 * the code's rate, a value it discards for the project's) is not said as the share of sessions.
 */
function sampleRates(init: ResolvedInit, v: KbVendor | null): string | null {
  if (v === null) return null;
  const parts: string[] = [];
  for (const o of v.options.filter((x) => x.concern === "replay.enabled" && /samplerate$/i.test(x.id))) {
    const unit = rateUnit(o.type);
    for (const w of written(init, v, o.id)) {
      const onError = /error/i.test(w.property);
      const what = onError ? "of sessions with an error" : unit === "percentage" ? "of tracked sessions" : "of sessions";
      const read = writtenRateAsRead(init.key, o, w.value);
      if (read === null) continue;
      const n = read ?? (w.value.kind === "literal" && typeof w.value.value === "number" ? w.value.value : null);
      parts.push(n !== null ? `${percent(n, unit)} ${what}` : `a share ${what} set at run time (${place(locationOf(w.value))})`);
    }
  }
  const unique = [...new Set(parts)];
  return unique.length === 0 ? null : joinList(unique);
}

/** A literal string the init writes for an option, with its place. */
function literalOf(init: ResolvedInit, v: KbVendor | null, optionId: string): { text: string; at: SourceLocation } | null {
  if (v === null) return null;
  const all = written(init, v, optionId);
  const only = all.length === 1 ? (all[0] as { value: ResolvedValue }).value : null;
  return only !== null && only.kind === "literal" && typeof only.value === "string" ? { text: only.value, at: locationOf(only) } : null;
}

/** Where an init sends, with a tunnel path written in code named (the final host is not in code). */
function destinationText(init: ResolvedInit, v: KbVendor | null): string {
  const d = init.destination;
  if (d.kind === "other-host" && d.host === null && v !== null) {
    for (const o of v.options.filter((x) => x.concern === "transport.proxy")) {
      const t = literalOf(init, v, o.id);
      if (t !== null && t.text.startsWith("/")) return `${t.text} on the app's own site (where it forwards to is not in code)`;
    }
  }
  return destinationLabel(d, init.site.vendor);
}

const TEST_KINDS: ReadonlySet<ConditionFact["kind"]> = new Set(["if", "else", "ternary", "logical-and", "logical-or", "nullish", "early-return", "switch-case", "jsx-conditional"]);

/**
 * An init's conditions in the order the terminal names them: the checks that decide first (one that
 * tests a key, a DSN or a token before the others), the enclosing function or callback after them,
 * so the one condition shown by default is a check, not a function name.
 */
function decidingFirst(conditions: readonly ConditionFact[]): ConditionFact[] {
  const rank = (c: ConditionFact): number => (TEST_KINDS.has(c.kind) ? (/key|dsn|token/i.test(c.text) ? 0 : 1) : 2);
  return conditions.map((c, n) => ({ c, n })).sort((a, b) => rank(a.c) - rank(b.c) || a.n - b.n).map((x) => x.c);
}

function initStarts(i: ResolvedInit, verbose: boolean): string {
  const e = i.enablement;
  const open = e.startsAtLoad === null ? (e.sdk === "disabled" ? "not-known" : "condition") : undefined;
  const conds = e.startsAtLoad === false || open === "not-known" ? [] : decidingFirst(startConditions(i.site)).map((c) => `${conditionWording(c)} (${place(c.location)})`);
  const shown = verbose || conds.length <= 1 ? conds : [...conds.slice(0, 1), `${conds.length - 1} more condition${conds.length - 1 === 1 ? "" : "s"} (--verbose)`];
  return startsText(e.startsAtLoad, open, shown);
}

/**
 * Recording off in the project's settings, as a setup line says it: fetched (with the time it was
 * fetched) or declared (where); null where code, or nothing at all, makes it appear off. Declared
 * only when every entry it rests on is a declared project value (a rate of 0 written in code is code).
 */
function projectOffText(e: ResolvedInit["enablement"], v: KbVendor | null): string | null {
  if (e.replay !== "impossible") return null;
  const fetched = remoteRecordingOff(e.provenance);
  if (fetched !== undefined) return `recording off in the project${recordingOffWhy(fetched)} (fetched ${fetched.fetchedAt})`;
  const declared = e.provenance.filter((p): p is Extract<ProvenanceEntry, { kind: "declared" }> => p.kind === "declared");
  if (declared.length === 0 || declared.length !== e.provenance.length) return null;
  const rate = v?.options.find((o) => o.dashboard.combine?.off !== undefined && declared.some((p) => p.key.endsWith(`.${o.id}`)));
  const why = rate === undefined ? "" : `: a sample rate of ${JSON.stringify(rate.dashboard.combine?.off)}`;
  return `recording off in the project${why} as declared (${plainText(gateEvidenceText(e.provenance))})`;
}

/**
 * An init's replay, in words that are true of what code shows: "appears off in code" only when code
 * writes a switch, a rate or a declared value that turns it off; with no recorder written for the
 * init (no replay integration, no start call: a server SDK, or a client that never adds one) it is
 * "no recorder set up in code".
 */
function initReplayText(i: ResolvedInit, rates: string | null, v: KbVendor | null): string {
  const e = i.enablement;
  const inProject = projectOffText(e, v);
  if (inProject !== null) return `replay: ${inProject}`;
  if (e.replay === "impossible" && e.sdk !== "disabled" && v !== null) {
    const switches = new Set(v.options.filter((o) => o.concern === "replay.enabled").map((o) => o.id));
    const written = e.provenance.some((p) => (p.kind === "code" && p.absent !== true && switches.has(p.optionId)) || p.kind === "declared" || p.kind === "remote");
    const noRecorder = e.provenance.some((p) => p.kind === "code" && (p.absent === true || p.optionId === "integrations"));
    if (!written && noRecorder) return "replay: no recorder set up in code";
  }
  // Unclear only because of code the scan cannot judge (an integration it does not know, one built
  // where its config cannot be read, a call tied to no init), for a vendor whose recorder is an
  // integration or a start call, and none is written for this init: said like the line above, with
  // why it stays unclear.
  if (e.replay === "unknown" && e.sdk !== "disabled" && v !== null) {
    const recorderOptions = new Set(v.options.filter((o) => o.concern.startsWith("replay.") && (o.locate ?? []).some((l) => l.in === "integration" || l.in === "later-call")).map((o) => o.id));
    const separate = v.options.some((o) => o.concern.startsWith("replay.") && (o.locate ?? []).some((l) => l.in === "integration"));
    const recorder = e.provenance.some((p) => (p.kind === "code" && p.absent !== true && recorderOptions.has(p.optionId)) || p.kind === "declared" || p.kind === "remote");
    if (separate && !recorder && e.provenance.some((p) => p.kind === "unresolved")) return "replay: no recorder found in code (code the scan cannot judge may add one)";
  }
  return `replay: ${replayLabel(e.replay)}${rates === null || e.replay === "impossible" ? "" : ` (${rates})`}`;
}

function vendorView(v: VendorSummary, inits: readonly ResolvedInit[] | undefined, verbose: boolean, notes?: TerminalNotes): VendorView {
  if (inits === undefined) {
    const all = v.initSites.map(initPlace);
    const places = all.filter((p) => !isTestLikePath(p.slice(0, p.lastIndexOf(":"))));
    return { places, inTests: all.length - places.length, replay: v.replay, destinations: v.destinations, starts: startsText(v.startsAtLoad, v.startsAtLoadOpen, []), perInit: [], rates: null, dest: null, replayText: null, unlinked: [], live: [], kv: null };
  }
  const all = inits.filter((i) => i.site.vendor === v.vendor);
  // An integration the scan could not link to an init is said as what it is, never listed as an
  // init: "replayIntegration(...) at x.ts:2".
  const integrationOf = (i: ResolvedInit): Extract<ProvenanceEntry, { kind: "unresolved" }> | undefined =>
    i.enablement.provenance.find((p): p is Extract<ProvenanceEntry, { kind: "unresolved" }> => p.kind === "unresolved" && p.reason.startsWith(INTEGRATION_ONLY));
  const unlinked = all
    .filter((i) => (i.site.untiedCall === true || integrationOf(i) !== undefined) && testLikeKind(i.reachability) === null)
    .map((i) => {
      const integration = i.site.untiedCall === true ? undefined : integrationOf(i);
      return integration === undefined ? `a call at ${place(i.site.location)}` : `${integration.text} at ${place(i.site.location)}`;
    });
  const mine = all.filter((i) => i.site.untiedCall !== true && integrationOf(i) === undefined);
  const shipped = mine.filter((i) => testLikeKind(i.reachability) === null);
  const live = shipped.filter((i) => !i.site.inString);
  const kv = kbVendor(notes, v.vendor);
  let replay: VendorSummary["replay"] = v.replay;
  if (v.replay !== "none") {
    replay = "impossible";
    for (const i of live) if (REPLAY_RANK[i.enablement.replay] < REPLAY_RANK[replay]) replay = i.enablement.replay;
    if (live.length === 0) replay = v.replay;
  }
  const destinations = new Map<string, Destination>();
  for (const i of live) destinations.set(JSON.stringify(i.destination), i.destination);
  const starts = live.map((i) => i.enablement.startsAtLoad);
  const startsAtLoad = starts.some((s) => s === true) ? true : starts.length > 0 && starts.every((s) => s === false) ? false : null;
  const openKinds = new Set(live.filter((i) => i.enablement.startsAtLoad === null).map((i) => (i.enablement.sdk === "disabled" ? "not-known" : "condition")));
  const open: VendorSummary["startsAtLoadOpen"] = openKinds.size > 1 ? "both" : openKinds.has("not-known") ? "not-known" : openKinds.has("condition") ? "condition" : undefined;
  // The conditions an init runs under are said once, here, when one init carries the vendor.
  const only = live.length === 1 ? (live[0] as ResolvedInit) : null;
  const conds = only === null || startsAtLoad === false || open === "not-known" ? [] : decidingFirst(startConditions(only.site)).map((c) => `${conditionWording(c)} (${place(c.location)})`);
  const shown = verbose || conds.length <= 2 ? conds : [...conds.slice(0, 2), `${conds.length - 2} more condition${conds.length - 2 === 1 ? "" : "s"} (--verbose)`];
  const perInit =
    live.length <= 1
      ? []
      : live.map((i) => ({
          place: place(i.site.location),
          // An ad tag has no replay (no replay setting in the knowledge base): no replay text.
          facts: [...(kv !== null && !kv.options.some((o) => o.concern.startsWith("replay.")) ? [] : [initReplayText(i, sampleRates(i, kv), kv)]), `sends to: ${destinationText(i, kv)}`].join(" · "),
          starts: initStarts(i, verbose),
        }));
  return {
    places: shipped.map((i) => place(i.site.location)),
    inTests: mine.length - shipped.length,
    replay,
    destinations: live.length === 0 ? v.destinations : [...destinations.values()],
    starts: startsText(startsAtLoad, open, shown),
    perInit,
    rates: only === null || only.enablement.replay === "impossible" ? null : sampleRates(only, kv),
    replayText: only === null ? null : initReplayText(only, only.enablement.replay === "impossible" ? null : sampleRates(only, kv), kv),
    dest: only === null ? null : destinationText(only, kv),
    unlinked,
    live,
    kv,
  };
}

/**
 * One "where the code leaves the default" statement, true of the setups it names: a setup whose
 * code writes another option of the same concern (PostHog's cookieless_mode beside the storage
 * default) does not leave that default, so the statement names the setups it holds for and the
 * options the others write; null when it holds for none of them. Unchanged without inits.
 */
function defaultFor(text: string, view: VendorView): string | null {
  if (view.live.length === 0 || view.kv === null) return text;
  const kv = view.kv;
  const key = text.replace(/\s*\[[^\]]*\]$/, "");
  const having = view.live.flatMap((i) => listedDefaultEntries(i).filter((e) => plainText(e.text).replace(/\s*\[[^\]]*\]$/, "") === key).map((e) => ({ i, concern: e.concern })));
  if (having.length === 0) return text;
  const writes = (i: ResolvedInit, concern: string): string[] => [...new Set(kv.options.filter((o) => o.concern === concern).flatMap((o) => written(i, kv, o.id).map((w) => w.property)))];
  const holds = having.filter((h) => writes(h.i, h.concern).length === 0).map((h) => h.i);
  const writers = having.filter((h) => writes(h.i, h.concern).length > 0);
  if (holds.length === 0) return null;
  if (holds.length === view.live.length) return text;
  const names = [...new Set(writers.flatMap((h) => writes(h.i, h.concern)))];
  const others = writers.length === 0 ? "" : `; ${listed(writers.map((h) => place(h.i.site.location)))} ${writers.length === 1 ? "writes" : "write"} ${joinList(names)}`;
  return `${text} (for the setup${holds.length === 1 ? "" : "s"} at ${listed(holds.map((i) => place(i.site.location)))}${others})`;
}

/**
 * The version and where it came from. A "latest" version is the latest as of the vendor's own check date, the one its
 * lookup reads defaults at (lookupDefault); the header's date (the newest row of any vendor) without the knowledge base.
 */
function packagesText(v: VendorSummary, kbChecked: string, kb: KnowledgeBase | undefined): string {
  if (v.packages.length === 0) return "version unknown";
  const asOf = (kb === undefined ? undefined : vendorOf(kb, v.vendor)?.checked) ?? kbChecked;
  return [...new Set(v.packages.map((p) => versionLabel(p, asOf)))].join(", ");
}

const PRESENCE_WORDS: Readonly<Record<PresenceEvidence["kind"], string>> = { dependency: "dependency", import: "imported", script: "script", call: "called" };

/** The places of presence evidence on one line: the first, or every one with --verbose, and how many more. */
function presenceWhere(evidence: readonly PresenceEvidence[], verbose: boolean, st: Style): string {
  const shown = verbose ? evidence : evidence.slice(0, 1);
  const more = evidence.length - shown.length;
  const where = shown.map((e) => `${PRESENCE_WORDS[e.kind]} ${e.kind === "script" ? scriptLabel(e.item) : e.item} (${place(e.location)})`).join(st.dim(" · "));
  return `${where}${more > 0 ? st.dim(` · +${groupDigits(more)} more`) : ""}`;
}

/** A judged vendor's forms its judged file does not read, on one line under the vendor (the vendor is listed once). */
function alsoUsedLine(v: VendorSummary, verbose: boolean, st: Style): string[] {
  const forms = v.alsoUsedNotJudged ?? [];
  return forms.length === 0 ? [] : [`  ${st.dim("also used, not judged in this version:")} ${presenceWhere(forms, verbose, st)}`];
}

/** The products the release lists but does not judge in this version, one line each (every place with --verbose). */
function presentLines(report: ScanReport | InventoryReport, verbose: boolean, st: Style): string[] {
  const present = presentVendors(report.vendors);
  if (present.length === 0) return [];
  const out = ["", st.bold(`Also used, not judged in this version (${groupDigits(present.length)})`) + st.dim(" · shown only; nothing is checked for these")];
  for (const v of present) out.push(`  ${st.bold(v.name)}  ${presenceWhere(v.evidence, verbose, st)}`);
  return out;
}

function vendorLines(report: ScanReport | InventoryReport, inits: readonly ResolvedInit[] | undefined, verbose: boolean, st: Style, notes?: TerminalNotes, kb: KnowledgeBase | undefined = notes?.kb): string[] {
  const judged = judgedVendors(report.vendors);
  if (judged.length === 0) return [st.dim("No SDK initialisation was found."), ...presentLines(report, verbose, st)];
  const out: string[] = [];
  // No column alignment: every line is an indent and text, so it reads the same when a narrow
  // terminal or a CI log wraps it.
  for (const v of judged) {
    const name = st.bold(vendorName(v.vendor));
    const used = v.usedWithoutInit ?? [];
    if (used.length > 0) {
      out.push(`${name}  ${st.dim(`used at ${listed(used.map(place))}; no setup call found in the code`)}`, ...alsoUsedLine(v, verbose, st));
      continue;
    }
    const view = vendorView(v, inits, verbose, notes);
    const tests = view.inTests === 0 ? "" : ` (+${view.inTests} in test files)`;
    const where = view.places.length === 0 ? (view.inTests === 0 ? "no setup call found" : `set up only in test files (${view.inTests})`) : `set up at ${listed(view.places)}${tests}`;
    const several = view.perInit.length > 0;
    out.push(`${name}  ${[packagesText(v, report.tool.kbChecked, kb), several ? `set up in ${view.perInit.length} places${tests}` : where].join(st.dim(" · "))}`);
    if (view.places.length > 0 && !several) {
      const replay = view.replayText ?? `replay: ${replayLabel(view.replay)}${view.rates === null ? "" : ` (${view.rates})`}`;
      const coloured = view.replay === "possible" ? st.yellow(replay) : view.replay === "dashboard-dependent" ? st.cyan(replay) : replay;
      const dest = `sends to: ${view.dest ?? (view.destinations.length === 0 ? "not known from code" : view.destinations.map((d) => destinationLabel(d, v.vendor)).join(", "))}`;
      // A product with no replay setting in the knowledge base (AI telemetry) has no replay line.
      const kv = kbVendor(notes, v.vendor);
      const noReplay = kv !== null && !kv.options.some((o) => o.concern.startsWith("replay."));
      out.push(noReplay ? `  ${dest}` : `  ${coloured}${st.dim(" · ")}${dest}`, `  ${st.dim(view.starts)}`);
    }
    if (several) for (const i of view.perInit) out.push(`  ${st.cyan(i.place)}`, `    ${i.facts}`, `    ${st.dim(i.starts)}`);
    if (view.unlinked.length > 0) out.push(`  ${st.dim(`not tied to a setup call: ${listed(view.unlinked)}`)}`);
    if (view.places.length > 0 && v.listedDefaults.length > 0) {
      // One statement once, however many places its default comes from (the first certainty kept).
      const seen = new Set<string>();
      const defaults = v.listedDefaults.map(plainText).filter((d) => {
        const k = d.replace(/\s*\[[^\]]*\]$/, "");
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
      const shown = defaults.map((d) => defaultFor(d, view)).filter((d): d is string => d !== null);
      if (shown.length > 0) out.push(`  ${st.dim(`where the code leaves the default: ${shown.join("; ")}`)}`);
    }
    out.push(...alsoUsedLine(v, verbose, st));
  }
  return [...out, ...presentLines(report, verbose, st)];
}

// ---------------------------------------------------------------------------------------------
// findings

type Group = "fails" | "proven" | "check";

const MARK: Readonly<Record<Group, string>> = { fails: "✖", proven: "!", check: "?" };
const SEVERITY_ORDER: Readonly<Record<Severity, number>> = { error: 0, warning: 1, note: 2 };

/** Why a finding proven from code does not fail CI, in the title line. */
function notFailingWhy(f: Finding, failOn: FailOn, rules: readonly Rule[]): string {
  if (f.status === "known") return "in the baseline";
  if (NEVER_COUNTED.has(f.ruleId)) return "not counted in this release";
  if (rules.some((r) => r.id === f.ruleId && r.experimental)) return "experimental rule";
  if (failOn === "never") return "--fail-on never";
  return `below --fail-on ${SEVERITY_WORDS[failOn]}`;
}

function within(at: SourceLocation, range: SourceLocation): boolean {
  if (at.file !== range.file) return false;
  const after = at.startLine > range.startLine || (at.startLine === range.startLine && at.startColumn >= range.startColumn);
  const before = at.startLine < range.endLine || (at.startLine === range.endLine && at.startColumn <= range.endColumn);
  return after && before;
}

/** A knowledge-base option id as code shows it: the init's and the dashboard's own namespace left out. */
function optionName(id: string): string {
  return id.replace(/^(?:init|dashboard)\./, "");
}

function namesOf(effective: EffectiveSetting | null, kinds: readonly ProvenanceEntry["kind"][]): string {
  const names = [...new Set((effective?.provenance ?? []).filter((p) => kinds.includes(p.kind)).map((p) => ("optionId" in p ? optionName(p.optionId) : "")).filter((n) => n !== ""))];
  return names.length <= 3 ? names.join(", ") : `${names.slice(0, 3).join(", ")} and ${names.length - 3} more`;
}

/** A call tied only to an integration of its vendor, no init: the integration's open part. */
function integrationOnly(f: Finding): Extract<ProvenanceEntry, { kind: "unresolved" }> | null {
  if (f.enablement === null || f.concern === "key.embedded") return null;
  const p = f.enablement.provenance.find((e): e is Extract<ProvenanceEntry, { kind: "unresolved" }> => e.kind === "unresolved" && e.reason.startsWith(INTEGRATION_ONLY));
  return p ?? null;
}

/** What the Check and Sends lines read besides the finding (display only). */
interface Ctx {
  notes: TerminalNotes | undefined;
  inits: readonly ResolvedInit[];
}

/** The init a finding belongs to: the one whose enablement it carries (the same object, never a copy). */
function initOf(f: Finding, ctx: Ctx): ResolvedInit | null {
  return f.enablement === null ? null : (ctx.inits.find((i) => i.enablement === f.enablement) ?? null);
}

function shortCode(text: string): string {
  const t = text.replace(/,$/, "");
  return t.length > 90 ? `${t.slice(0, 87)}...` : t;
}

/** A written value, quoted from its line when the line names it ("disable_session_recording: true (x.ts:54)"). */
function quoted(ctx: Ctx, at: SourceLocation, name: string): string {
  const text = ctx.notes?.line(at.file, at.startLine) ?? null;
  return text !== null && name !== "" && text.includes(name) ? `${shortCode(text)} (${place(at)})` : `${name === "" ? "a value" : name} at ${place(at)}`;
}

/** The parts of a gate in code words, the key left out of a recording gate (it is no reason recording is off). */
function gateParts(list: readonly ProvenanceEntry[], recording: boolean, ctx: Ctx): string {
  const parts: string[] = [];
  for (const p of list) {
    if (p.kind === "code") {
      if (p.optionId === "key" && recording) continue;
      if (p.absent === true) parts.push(`no ${optionName(p.optionId)} call found`);
      else parts.push(p.optionId === "key" ? `the key read at ${place(p.location)}` : quoted(ctx, p.location, optionName(p.optionId).split(".").pop() ?? ""));
    } else if (p.kind === "declared") parts.push(`${p.key} at ${p.configFile}:${p.line}`);
    else if (p.kind === "kb-default") parts.push(`${optionName(p.optionId)} defaults to ${JSON.stringify(p.value)}`);
  }
  const unique = [...new Set(parts)];
  return unique.length > 3 ? `${unique.slice(0, 3).join("; ")} and ${unique.length - 3} more` : unique.join("; ");
}

const LAZY_PREFIX = "loaded only through a dynamic import";

/**
 * Why the scan cannot tell whether the finding's file runs, said as what it found (who imports it,
 * at which line), as the clause after "Unclear because:".
 */
function reachCheck(f: Finding, ctx: Ctx): string {
  const file = f.location.file;
  const r = f.reachability;
  const importers = ctx.notes?.importers(file) ?? [];
  const at = (i: { file: string; line: number | null }): string => (i.line === null ? i.file : `${i.file}:${i.line}`);
  const more = (n: number): string => (n > 1 ? ` (and ${n - 1} more)` : "");
  const so = "so the scan cannot tell whether this code runs";
  if (r.reason?.startsWith(LAZY_PREFIX) === true) {
    const lazy = importers.filter((i) => i.lazy);
    const first = lazy[0];
    if (first !== undefined) {
      const text = first.line === null ? null : (ctx.notes?.line(first.file, first.line) ?? null);
      const how = text?.includes("import(") === true ? "a dynamic import" : text?.includes("require(") === true ? "a require() inside a function or a condition" : "an import that runs only when some code runs";
      return `${file} is loaded only by ${how} at ${at(first)}${more(lazy.length)}, so the scan cannot tell when, or whether, this code runs.`;
    }
    return `every path the scan found from an entry point to ${file} loads only when some code runs, or goes through an import the scan could not confirm, ${so}.`;
  }
  if (r.reason === "not imported from any entry point") {
    const first = importers[0];
    if (first === undefined) return `no file the scan read imports ${file}, and it is not an entry point the scan recognises, ${so}.`;
    return `${file} is imported at ${at(first)}${more(importers.length)}, but no entry point the scan recognises loads ${importers.length === 1 ? "that file" : "those files"}, ${so}.`;
  }
  return `the scan could not tell whether ${file} runs in the app: ${r.reason ?? "it could not show that the file is used"}.`;
}

/** Another reason's text as a clause after "Unclear because:" (a capital at the start lowered unless it starts a name). */
function clause(text: string): string {
  return /^[A-Z][a-z]/.test(text) ? `${text.charAt(0).toLowerCase()}${text.slice(1)}` : text;
}

/** The init the scan could not link a call to: the vendor's init in the same file, when there is one. */
function unlinked(f: Finding, what: string, ctx: Ctx): string {
  const vendor = vendorName(f.vendor);
  // Only a real init: never the finding's own site, a call linked to none, or an integration linked to none.
  const own = initOf(f, ctx);
  const integrationSite = (i: ResolvedInit): boolean => i.enablement.provenance.some((p) => p.kind === "unresolved" && p.reason.startsWith(INTEGRATION_ONLY));
  const real = ctx.inits.filter((i) => i !== own && i.site.vendor === f.vendor && i.site.untiedCall !== true && !i.site.inString && !integrationSite(i));
  const same = real.find((i) => i.site.location.file === f.location.file);
  // A setup in another file that may also run with this code (a second candidate) is named beside it: one of
  // the call's own package first (an instance another package builds is often no candidate: tieCandidates).
  const elsewhere = same === undefined ? [] : real.filter((i) => i.site.location.file !== f.location.file);
  const other = elsewhere.find((i) => f.sdk.package !== null && i.site.package === f.sdk.package) ?? elsewhere[0];
  const near =
    same === undefined
      ? " found in this project"
      : other === undefined
        ? ` (it found one in the same file, at ${place(same.site.location)}, but could not follow this code to it)`
        : ` (it found one in the same file, at ${place(same.site.location)}, and another at ${place(other.site.location)} that may also run with this code)`;
  return `the scan could not tie ${what} to a ${vendor} setup call${near}; that setup decides whether it is sent.`;
}

/** Tool words in the reasons the effective settings give, in plain words. */
function plainReason(text: string): string {
  return plainText(text)
    .replace(/\(this switch was not checked for this kind of init\)/g, "(the scan has not checked how this kind of setup reads it)")
    .replace(/this switch was not checked for this kind of init/g, "the scan has not checked how this kind of setup reads it")
    .replace(/\bnot tied to\b/g, "not linked to")
    .replace(/\btied\b/g, "linked");
}

/** The replay switches an init writes (concern replay.enabled), quoted, for a finding that depends on the dashboard. */
function replaySwitches(f: Finding, ctx: Ctx): string {
  const v = kbVendor(ctx.notes, f.vendor);
  const ids = new Set((v?.options ?? []).filter((o) => o.concern === "replay.enabled").map((o) => o.id));
  const parts: string[] = [];
  for (const p of f.enablement?.provenance ?? []) {
    if (p.kind === "code" && p.absent !== true && ids.has(p.optionId)) parts.push(quoted(ctx, p.location, optionName(p.optionId).split(".").pop() ?? ""));
    if (p.kind === "unresolved" && [...ids].some((id) => p.text.includes(optionName(id)))) {
      const name = [...ids].map(optionName).find((n) => p.text.includes(n)) ?? "";
      parts.push(quoted(ctx, p.location, name.split(".").pop() ?? ""));
    }
  }
  return [...new Set(parts)].join("; ");
}

/**
 * For a finding that is not certain: the condition after the verb of its "Sends" line and what
 * decides it, said as what the scan found or did not find, with file:line. The first reason that
 * lowered it, in the order buildFindings applies them: the SDK or recording appearing off, the file
 * not shown to be used, a call linked to no init, the init's state left open; then the setting's
 * own certainty.
 */
function uncertainty(f: Finding, ctx: Ctx): { cond: string; check: string } {
  const vendor = vendorName(f.vendor);
  if (f.gate !== null) {
    const recording = f.gate.state !== "sdk-appears-off";
    const off = recording ? remoteRecordingOff(f.gate.evidence) : undefined;
    if (off !== undefined) return { cond: "if recording is turned on in the project", check: `recording off in the project${recordingOffWhy(off)} (fetched ${off.fetchedAt}); the ${vendor} project settings can turn it on with no change to the code.` };
    if (recording && f.gate.evidence.length > 0 && f.gate.evidence.every((p) => p.kind === "declared")) {
      return { cond: "if recording is turned on in the project", check: `recording off in the project as declared (${gateEvidenceText(f.gate.evidence)}); the ${vendor} project settings can turn it on with no change to the code.` };
    }
    const parts = gateParts(f.gate.evidence, recording, ctx);
    const at = parts === "" ? "" : `: ${parts}`;
    return recording
      ? { cond: "if recording is turned on", check: `recording appears off in code${at}, but code the scan cannot see can turn it on.` }
      : { cond: "if the SDK is switched on", check: `the SDK appears switched off in code${at}, but code the scan cannot see can switch it on.` };
  }
  const r = f.reachability;
  if (r.reason === GITIGNORED_FILE.reason) return { cond: "if this file is committed", check: `${f.location.file} is ${r.reason}.` };
  if (r.status !== "reached" && r.reason !== DEPLOYMENT_FILE.reason) {
    const e = f.enablement;
    const also = f.concern.startsWith("replay.") && e !== null && e.replay === "unknown" ? openText(e.provenance, ctx, f) : "";
    return { cond: "if this file runs in the app", check: `${reachCheck(f, ctx)}${also === "" ? "" : ` Whether recording happens is also unclear: ${also}.`}` };
  }
  const untiedCall = `if ${vendor} is set up for this code`;
  if (f.enablement === null && f.concern !== "key.embedded") return { cond: untiedCall, check: unlinked(f, "this code", ctx) };
  const integration = integrationOnly(f);
  if (integration !== null) {
    const what = within(f.location, integration.location) ? `this ${integration.text}` : "this code";
    return { cond: untiedCall, check: unlinked(f, what, ctx) };
  }
  const e = f.enablement;
  if (e !== null && f.concern !== "key.embedded" && f.ruleId !== "SH-003") {
    const sdkOpen = e.sdk === "unknown";
    if (sdkOpen || (f.concern.startsWith("replay.") && e.replay === "unknown")) {
      const detail = openText(e.provenance, ctx, f);
      const what = sdkOpen ? "the SDK runs" : "recording happens";
      return { cond: sdkOpen ? "if the SDK runs" : "if recording runs", check: `the scan cannot tell whether ${what}${detail === "" ? "" : `: ${detail}`}.` };
    }
  }
  // What the scan could not settle says why better than a default statement beside it (U2-UNKNOWNVALUE:
  // a value it could not read, shown with the default that holds if that value leaves it unset).
  const atCertainty = f.message.inferences.filter((i) => i.certainty === f.certainty);
  const openTexts = new Set((f.effective?.provenance ?? []).flatMap((p) => (p.kind === "unresolved" ? [`${p.text} at ${p.location.file}:${p.location.startLine}: ${p.reason}`] : [])));
  const own = atCertainty.find((i) => openTexts.has(i.text)) ?? atCertainty[0];
  switch (f.certainty) {
    case "dashboard": {
      const replayOff = f.concern.startsWith("replay.") && e?.replay === "dashboard-dependent";
      if (replayOff) {
        const sw = replaySwitches(f, ctx);
        return {
          cond: "if replay is on",
          check:
            sw === ""
              ? `session replay is turned on or off in the ${vendor} project settings, which the scan cannot see; the code neither turns recording on nor off.`
              : `session replay is turned on or off in the ${vendor} project settings, which the scan cannot see, and ${sw} also decides whether it records.`,
        };
      }
      const names = namesOf(f.effective, ["dashboard"]);
      return { cond: `unless the ${vendor} project settings change it`, check: names === "" && own !== undefined ? `${clause(plainReason(own.text))}.` : `the ${vendor} project settings can change this${names === "" ? "" : ` (${names})`}, and the scan cannot see them.` };
    }
    case "vendor-default": {
      const names = namesOf(f.effective, ["delivered-script", "kb-default"]);
      return { cond: "if the vendor's default applies", check: own !== undefined ? `${clause(plainReason(own.text))}.` : `the defaults ${vendor} delivers${names === "" ? "" : ` (${names})`} decide this, and ${vendor} can change them.` };
    }
    case "heuristic":
      return { cond: "if the names mean what they say", check: own !== undefined ? `${clause(plainReason(own.text))}.` : "the finding rests on names in the code only." };
    default: {
      if (own !== undefined) return { cond: "if confirmed", check: `${clause(plainReason(own.text))}.` };
      const open = openPart(f.effective?.provenance ?? []);
      return { cond: "if confirmed", check: open === undefined ? "the code does not settle it; --verbose shows how the scan got here." : `${clause(plainReason(`${open.text} at ${place(open.location)} (${open.reason})`))}.` };
    }
  }
}

/**
 * What an open SDK or recording state rests on, in plain words: the switch quoted from its line when
 * code writes it, the kind of setup named, and a start call of the vendor the scan could not link.
 */
function openText(provenance: readonly ProvenanceEntry[], ctx: Ctx, f?: Finding): string {
  const open = openPart(provenance);
  if (open === undefined) return "";
  const init = f === undefined ? null : initOf(f, ctx);
  const setup = init === null ? "this kind of setup" : DELIVERY_SETUP[init.site.delivery];
  const name = /switch (\S+)/.exec(plainText(open.text))?.[1] ?? "";
  const code = name === "" ? undefined : provenance.find((p): p is Extract<ProvenanceEntry, { kind: "code" }> => p.kind === "code" && p.absent !== true && optionName(p.optionId).endsWith(name));
  const reason = plainReason(open.reason).replace("this kind of setup", setup);
  const written = code === undefined ? null : quoted(ctx, code.location, name.split(".").pop() ?? name);
  // A start call of this vendor that the scan could not link to an init (a later call tied to none).
  const v = f === undefined ? null : kbVendor(ctx.notes, f.vendor);
  const startMethods = new Set((v?.options ?? []).filter((o) => o.concern === "replay.enabled").flatMap((o) => (o.locate ?? []).flatMap((l) => (l.in === "later-call" ? [l.method] : []))));
  const starts = f === undefined ? [] : ctx.inits.filter((i) => i.site.vendor === f.vendor && i.site.untiedCall === true && i.site.laterCalls.some((c) => startMethods.has(c.method) && !/^stop/i.test(c.method)));
  void starts;
  const isStart = (c: { method: string }): boolean => startMethods.has(c.method) && !/^stop/i.test(c.method);
  const s0 = starts[0];
  const call = s0?.site.laterCalls.find(isStart);
  if (written !== null && s0 !== undefined && call !== undefined) return `${written} is written; ${call.method}() at ${place(s0.site.location)} may turn it on, and the scan could not tie that call to this setup`;
  return written !== null ? `${written} is written, and ${reason}` : plainReason(`${open.text} at ${place(open.location)} (${reason})`);
}

/** How an init is delivered, as the kind of setup a reason names. */
const DELIVERY_SETUP: Readonly<Record<ResolvedInit["site"]["delivery"], string>> = {
  npm: "this kind of setup",
  "cdn-versioned": "a script from the vendor's CDN",
  "cdn-latest": "a script from the vendor's CDN",
  snippet: "the vendor's snippet",
  "loader-script": "the vendor's Loader Script",
};

/** Hooks the knowledge base records (verified) and the concerns their effect text says they reach. */
const HOOK_REACH: Readonly<Record<string, (c: Concern) => boolean>> = {
  beforeSend: (c) => !c.startsWith("replay."),
  beforeAddRecordingEvent: (c) => c === "replay.console" || c.startsWith("replay.network."),
  before_send: () => true,
  property_denylist: (c) => !c.startsWith("replay."),
};

/** "a beforeSend hook at x.ts:9 may remove or change this data; the scan does not run it" */
function hookText(f: Finding, init: ResolvedInit | null, v: KbVendor | null): string | null {
  if (init === null || v === null || init.site.untiedCall === true) return null;
  for (const h of v.scrubbingHooks) {
    const reach = HOOK_REACH[h.name];
    if (h.status === "unverified" || reach === undefined || !reach(f.concern)) continue;
    const configs = [init.site.config, ...init.site.integrations.map((c) => c.args[0] ?? null)];
    for (const c of configs) {
      if (c === null || c.kind !== "object") continue;
      const prop = c.properties.find((x) => x.key === h.name);
      if (prop !== undefined) return `a ${h.name} hook at ${place(prop.keyAt)} may remove data; the scan does not run it`;
    }
  }
  return null;
}

/** For default collection (pii.defaults): the parts the request-data settings in code turn off. */
const REQUEST_PARTS: readonly { key: string; text: string }[] = [
  { key: "ip", text: "IP addresses" },
  { key: "cookies", text: "cookies" },
  { key: "headers", text: "request headers" },
];

function turnedOff(init: ResolvedInit | null, v: KbVendor | null): { parts: string[]; at: SourceLocation } | null {
  if (init === null || v === null) return null;
  const option = v.options.find((o) => o.concern === "event.payload" && o.id === "requestData.include");
  if (option === undefined) return null;
  const off: string[] = [];
  let at: SourceLocation | null = null;
  for (const w of written(init, v, option.id)) {
    if (w.value.kind !== "object") continue;
    for (const part of REQUEST_PARTS) {
      const p = w.value.properties.find((x) => x.key === part.key);
      if (p !== undefined && p.value.kind === "literal" && p.value.value === false) {
        off.push(part.text);
        at ??= p.keyAt;
      }
    }
  }
  return at === null ? null : { parts: [...new Set(off)], at };
}

function joinList(items: readonly string[]): string {
  return items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** The facts in code that change how much a finding sends (R-facts). */
function sendsFacts(f: Finding, ctx: Ctx): { text: string | null; extra: string[]; hook: string | null } {
  const init = initOf(f, ctx);
  const v = kbVendor(ctx.notes, f.vendor);
  const extra: string[] = [];
  let text: string | null = null;
  // KbOption.sends: the option's own sentence where the rule's would misname the holder, and the
  // clause saying what the vendor does with the value before it leaves the page.
  if (v !== null) {
    const sends = (f.effective?.exposedBy ?? []).map((id) => v.options.find((o) => o.id === id)?.sends).filter((x) => x !== undefined);
    text = sends.map((x) => x.sentence).find((t) => t !== undefined) ?? null;
    for (const x of sends) if (x.clause !== undefined && !extra.includes(x.clause)) extra.push(x.clause);
  }
  if (init !== null && v !== null && f.concern.startsWith("replay.")) {
    // The sample rates are said once, on the vendor heading.
    for (const id of f.effective?.exposedBy ?? []) {
      // Only a selector or a class names the part it masks; a level (defaultPrivacyLevel: 'allow') does not.
      if (!/(?:selector|class)$/i.test(id)) continue;
      const t = literalOf(init, v, id);
      if (t === null || t.text.trim() === "") continue;
      const sel = t.text.length > 60 ? `${t.text.slice(0, 57)}...` : t.text;
      if (f.concern === "replay.text") extra.push(`masks only '${sel}'; other text is recorded`);
      if (f.concern === "replay.media") extra.push(`blocks only '${sel}'; other images and media are recorded`);
    }
    // A setting of the same name for automatic event capture does not reach replays (the knowledge
    // base files it under autocapture.*, not replay.*): said, so a reader does not dismiss the finding.
    const twin = `autocapture.${f.concern.slice("replay.".length)}`;
    for (const o of v.options.filter((x) => x.concern === twin && /mask/i.test(x.id))) {
      for (const w of written(init, v, o.id)) {
        const val = w.value.kind === "literal" ? `: ${JSON.stringify(w.value.value)}` : "";
        extra.push(`${w.property}${val} (${place(locationOf(w.value))}) does not count: it is the setting for automatic event capture, not for replays`);
      }
    }
    // An option of another concern decides this one (Sentry's maskAllText also covers attributes).
    for (const id of f.effective?.exposedBy ?? []) {
      const o = v.options.find((x) => x.id === id);
      if (o !== undefined && o.concern !== f.concern && f.concern === "replay.attributes") extra.push(`in this version ${optionName(id).split(".").pop() ?? id} also decides whether attributes are masked`);
    }
  }
  if (f.concern === "pii.defaults") {
    const off = turnedOff(init, v);
    if (off !== null) {
      // requestData.include is read on a server: the request parts are those of the requests it handles.
      const withEvents = ["user details", ...(off.parts.includes("IP addresses") ? [] : ["IP addresses"])];
      const ofRequests = ["cookies", "headers"].filter((p) => !off.parts.includes(p === "headers" ? "request headers" : p));
      const requests = ofRequests.length === 0 ? "" : `, and the ${joinList(ofRequests)} of the requests it handles,`;
      text = `Sends ${joinList(withEvents)} with its events${requests} to {vendor} (${joinList(off.parts)} turned off at ${place(off.at)})`;
    }
  }
  return { text, extra, hook: hookText(f, init, v) };
}

/** `hookShared`: the init's group says the hook once, so the line leaves it out. */
function sendsLine(f: Finding, group: Group, rules: readonly Rule[], cond: string | null, ctx: Ctx, hookShared = false): string | null {
  const facts = sendsFacts(f, ctx);
  const text = facts.text ?? rules.find((r) => r.id === f.ruleId)?.sends;
  if (text === undefined) return null;
  const line = text.replaceAll("{vendor}", vendorName(f.vendor));
  const extra = [...facts.extra, ...(facts.hook === null || hookShared ? [] : [facts.hook])];
  const tail = extra.length === 0 ? "" : `; ${extra.join("; ")}`;
  if (group !== "check" || cond === null) return `${line}${tail}.`;
  const space = line.indexOf(" ");
  return space === -1 ? `${line}, ${cond}${tail}.` : `${line.slice(0, space)}, ${cond}: ${line.slice(space + 1)}${tail}.`;
}

/** The reasoning --verbose adds under a finding: facts, inferences with their certainty, conditions, in plain words. */
function reasoning(f: Finding, st: Style): string[] {
  const out: string[] = [];
  const integration = integrationOnly(f);
  const callOnIntegration = integration !== null && !within(f.location, integration.location);
  for (const fact of f.message.facts) out.push(plainReason(fact));
  for (const inf of f.message.inferences) {
    // An integration is never named as if it were the init a call is tied to.
    const text =
      callOnIntegration && inf.text.startsWith("Could not tell whether")
        ? `not linked to an init found in this project; the nearest ${vendorName(f.vendor)} code, ${integration.text} at ${place(integration.location)}, is an integration, not an init`
        : plainReason(inf.text);
    out.push(`${text} [${certaintyWord(inf.certainty)}]`);
  }
  for (const c of f.conditions) out.push(`${conditionWording(c)} (${place(c.location)})`);
  return [...new Set(out)].map((l) => st.dim(`    ${l}`));
}

/** The title a finding shows: a finding not proven from code does not assert the outcome (rule checkTitle). */
function titleOf(f: Finding, group: Group, rules: readonly Rule[]): string {
  const title = group === "check" ? (rules.find((r) => r.id === f.ruleId)?.checkTitle ?? f.title) : f.title;
  return `${vendorName(f.vendor)}: ${title}`;
}

/** The title line: marker, severity, vendor and title, then certainty, a reason it does not fail CI other than the threshold, and the rule id. */
function titleLine(f: Finding, group: Group, why: string, rules: readonly Rule[], st: Style): string {
  const colour = group === "fails" ? st.red : group === "proven" ? st.yellow : st.cyan;
  const tail = [certaintyWord(f.certainty), ...(why === "" ? [] : [why]), f.ruleId].join(" · ");
  return `${colour(st.bold(`${MARK[group]} ${pad(SEVERITY_WORDS[f.severity], 6)}`))}  ${st.bold(titleOf(f, group, rules))}  ${st.dim(tail)}`;
}

/** The written code, cut to a length that fits a narrow terminal. */
function codeText(evidence: string): string {
  return evidence.length > 100 ? `${evidence.slice(0, 97)}...` : evidence;
}

/** A block: one finding, and the findings of other rules on its line that the same Fix covers. */
interface Block {
  f: Finding;
  group: Group;
  why: string;
  also: { f: Finding; group: Group }[];
}

const GROUP_WORDS: Readonly<Record<Group, string>> = { fails: "fails CI", proven: "below the CI threshold", check: "to check" };

interface BlockOptions {
  rules: readonly Rule[];
  verbose: boolean;
  st: Style;
  ctx: Ctx;
  /** The init's group prints the Unclear because line once. */
  sharedCheck?: boolean;
  /** The init's group prints the hook once. */
  hookShared?: boolean;
}

function findingBlock(b: Block, o: BlockOptions): string[] {
  const { f, group } = b;
  const { st, ctx, rules } = o;
  const out = [titleLine(f, group, b.why, rules, st).trimEnd(), `  ${st.cyan(place(f.location))}${relatedText(f, st)}`, `  ${codeText(f.evidence)}`];
  const u = group === "check" ? uncertainty(f, ctx) : null;
  const sends = sendsLine(f, group, rules, u?.cond ?? null, ctx, o.hookShared === true);
  if (sends !== null) out.push(`  ${sends}`);
  for (const a of b.also) {
    const decides = sendsFacts(a.f, ctx).extra.filter((e) => e.includes("also decides"));
    const where = a.group === group ? "" : `, ${GROUP_WORDS[a.group]}`;
    out.push(`  Also on this line: ${a.f.ruleId} (${SEVERITY_WORDS[a.f.severity]}${where}) ${titleOf(a.f, a.group, rules).replace(/^[^:]+: /, "")}${decides.length === 0 ? "" : `; ${decides.join("; ")}`}; the same Fix covers it.`);
  }
  if (u !== null && o.sharedCheck !== true) out.push(`  ${st.cyan("Unclear because:")} ${u.check}`);
  // A finding that can fail CI and rests on a fetched setting says when it was fetched, whatever its
  // label (a fetched setting combined with a verified default is as certain as that default).
  const fetched = canFailCi(f.certainty) ? fetchedNote(f) : null;
  if (fetched !== null) out.push(`  ${st.cyan("Project setting:")} ${fetched}`);
  if (f.remediation !== "") out.push(`  ${st.green("Fix:")} ${fixText(f, rules, ctx)}`);
  // The exact comment on a finding that fails CI, and on every finding with --verbose; the others
  // share one line at the end.
  if (group === "fails" || o.verbose) out.push(`  ${st.dim("If this is intended:")} ${st.dim(hintText(f, [f.ruleId, ...b.also.map((a) => a.f.ruleId)], ctx))}`);
  if (o.verbose) {
    const why = reasoning(f, st);
    if (why.length > 0) out.push(st.dim("  How the scan got here:"), ...why);
  }
  return out;
}

/**
 * The Fix as printed: when the option the Fix sets is written in code as an object that also turns
 * other things on (`capture_performance: { web_vitals: true, network_timing: true }`), setting the
 * whole option replaces those too, so the rule's narrower change comes first and what the whole-option
 * change also drops is said. Otherwise the finding's own Fix.
 */
function fixText(f: Finding, rules: readonly Rule[], ctx: Ctx): string {
  const rule = rules.find((r) => r.id === f.ruleId);
  const tail = rule?.fix?.tail;
  const init = initOf(f, ctx);
  const v = kbVendor(ctx.notes, f.vendor);
  if (tail === undefined || init === null || v === null || ctx.notes === undefined) return f.remediation;
  const option = fixOptionFor(ctx.notes.kb, f.vendor, f.concern, f.effective);
  const fix = option?.fix;
  if (option === undefined || fix?.set === undefined) return f.remediation;
  const cap = (t: string): string => `${t.charAt(0).toUpperCase()}${t.slice(1)}`;
  if (f.remediation !== `${cap(fix.do)}; ${tail}.`) return f.remediation;
  const risky = new Set((option.risky ?? []).flatMap((r) => (r.op === "member-equals" ? [r.path.join(".")] : [])));
  const objects = written(init, v, option.id).flatMap((w) => (w.value.kind === "object" ? [w.value] : []));
  const only = objects.length === 1 ? objects[0] : undefined;
  if (only === undefined || risky.size === 0) return f.remediation;
  const others = only.properties.filter((p) => !risky.has(p.key) && p.value.kind === "literal" && p.value.value === true).map((p) => `${p.key}: true`);
  if (others.length === 0) return f.remediation;
  const name = option.id.replace(/^(?:init|dashboard)\./, "").split(".").pop() ?? option.id;
  return `${cap(tail.replace(/^or /, ""))}, which keeps ${joinList(others)} as written; or ${fix.do}, which replaces the whole ${name} object, ${joinList(others)} included.`;
}

/**
 * How to accept a finding on purpose: the comment that fits above its line (from the syntax tree:
 * `{/* *\/}` only in the children of a JSX element), or the id to add to the suppression comment that
 * already covers the line. When no comment can be written above the line, the rule can be turned off
 * in the configuration file instead: inside a start tag, in a file with no comments, or when the line
 * starts inside text the file keeps (a multi-line template literal, block or HTML comment,
 * <textarea>, Vue `{{ }}`, YAML block scalar, ...), where an inserted line would change that text.
 * A comment above the line where that text starts covers that line (S1), never this later one.
 */
function hintText(f: Finding, ids: readonly string[], ctx: Ctx): string {
  const { file, startLine } = f.location;
  const existing = ctx.notes?.suppressionsAt(file, startLine)[0];
  const missing = existing === undefined ? [] : ids.filter((id) => !existing.ruleIds.includes(id));
  if (existing !== undefined && missing.length > 0) return `add ${missing.join(", ")} to the ${SUPPRESSION_WORD} comment at ${file}:${existing.line}`;
  const off = `to turn ${joinList(ids)} off for the whole project instead, set "rules": { ${ids.map((id) => `"${id}": "off"`).join(", ")} } in ${CONFIG_FILE_NAME}`;
  const inside = ctx.notes?.insideAt(file, startLine) ?? null;
  if (inside !== null) return `a comment cannot go above this line: it starts inside ${inside.what} that begins at line ${inside.start.line}, and a line added there would change that text; ${off}`;
  const form = ctx.notes?.commentForm(file, startLine);
  if (form === null) return `no comment can stand on a line of its own above this one (it is inside a tag, or the file has no comments); ${off}`;
  return `add ${form === undefined ? suppressionComment(file, f.evidence, ids) : suppressionText(form, ids)} on the line above`;
}

/** The one line a finding shows in its own group when the block of another finding on its line covers it. */
function coveredLine(f: Finding, group: Group, by: Block, rules: readonly Rule[], st: Style): string {
  const colour = group === "fails" ? st.red : group === "proven" ? st.yellow : st.cyan;
  const tail = `${certaintyWord(f.certainty)} · ${f.ruleId} · same line and Fix as ${by.f.ruleId} under ${GROUP_WORDS[by.group]} (${place(f.location)})`;
  return `${colour(st.bold(`${MARK[group]} ${pad(SEVERITY_WORDS[f.severity], 6)}`))}  ${st.bold(titleOf(f, group, rules))}  ${st.dim(tail)}`;
}

const NOT_READ_WORDS: Readonly<Record<FileNotReadReason, string>> = {
  "syntax-error": "syntax error",
  "unsupported-language": "language not parsed",
  unreadable: "could not be read",
  "outside-target": "outside the target folder",
  "too-large": "too large to parse",
  "not-utf8": "not UTF-8 text",
};

function commonFolder(files: readonly string[]): string {
  const dirs = files.map((f) => f.split("/").slice(0, -1));
  const first = dirs[0] ?? [];
  let n = 0;
  while (n < first.length && dirs.every((d) => d[n] === first[n])) n++;
  return first.slice(0, n).join("/");
}

function extensionOf(file: string): string {
  const base = file.slice(file.lastIndexOf("/") + 1);
  const dot = base.lastIndexOf(".");
  return dot <= 0 ? "" : base.slice(dot);
}

/** One line per reason, with the count, the common folder and, for one kind of file, its extension; the list with --verbose. */
function notReadLines(list: readonly FileNotRead[], verbose: boolean, st: Style): string[] {
  if (list.length === 0) return [];
  const byReason = new Map<FileNotReadReason, FileNotRead[]>();
  for (const f of list) byReason.set(f.reason, [...(byReason.get(f.reason) ?? []), f]);
  const out: string[] = [];
  for (const [reason, items] of [...byReason.entries()].sort((a, b) => b[1].length - a[1].length || (a[0] < b[0] ? -1 : 1))) {
    const files = [...new Set(items.map((i) => i.file))];
    const lead = st.bold("Files not read:");
    if (files.length === 1) {
      out.push(`${lead} ${files[0]} (${(items[0] as FileNotRead).detail})`);
      continue;
    }
    const exts = new Map<string, number>();
    for (const f of files) exts.set(extensionOf(f), (exts.get(extensionOf(f)) ?? 0) + 1);
    const ext = exts.size === 1 && !exts.has("") ? ` ${[...exts.keys()][0]}` : "";
    // Several kinds of file: the three most common extensions, so the line still says what was left out.
    const top = [...exts.entries()].filter(([e]) => e !== "").sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 3);
    const rest = files.length - top.reduce((n, [, c]) => n + c, 0);
    const kinds = ext !== "" || top.length === 0 ? "" : `: ${[...top.map(([e, c]) => `${groupDigits(c)} ${e}`), ...(rest > 0 ? [`${groupDigits(rest)} other`] : [])].join(", ")}`;
    const folder = commonFolder(files);
    out.push(`${lead} ${groupDigits(files.length)}${ext} files${folder === "" ? "" : ` under ${folder}/`}${kinds} (${NOT_READ_WORDS[reason]})${verbose ? "" : st.dim("  (list: --verbose)")}`);
    if (verbose) {
      const width = Math.min(60, Math.max(...items.map((i) => i.file.length)));
      for (const i of items) out.push(`  ${pad(i.file, width)}  ${st.dim(i.detail)}`);
    }
  }
  return out;
}

const TEST_KIND_TEXT: Readonly<Record<"test" | "example", string>> = {
  test: "Test, story and mock files",
  example: "Example, demo and docs folders",
};

export function renderPrettyScan(report: ScanReport, ctx: RenderContext, options: PrettyOptions = {}): string {
  const st = createStyle(ctx.color);
  const failOn = options.failOn ?? "error";
  const rules = options.rules ?? [];
  const verbose = options.verbose === true;
  const cx: Ctx = { notes: options.notes, inits: options.inits ?? [] };

  const groups: Record<Group, { f: Finding; why: string }[]> = { fails: [], proven: [], check: [] };
  const inTests: Record<"test" | "example", Finding[]> = { test: [], example: [] };
  const suppressed: Finding[] = [];
  for (const f of report.findings) {
    if (f.status === "suppressed") {
      suppressed.push(f);
      continue;
    }
    const counts = countsForCi(f, failOn, rules);
    const kind = counts ? null : testLikeKind(f.reachability);
    if (kind !== null) inTests[kind].push(f);
    else if (counts) groups.fails.push({ f, why: "" });
    else if (canFailCi(f.certainty)) groups.proven.push({ f, why: notFailingWhy(f, failOn, rules) });
    else groups.check.push({ f, why: "" });
  }
  const order = (a: { f: Finding }, b: { f: Finding }): number =>
    SEVERITY_ORDER[a.f.severity] - SEVERITY_ORDER[b.f.severity] ||
    (a.f.location.file < b.f.location.file ? -1 : a.f.location.file > b.f.location.file ? 1 : 0) ||
    a.f.location.startLine - b.f.location.startLine ||
    a.f.location.startColumn - b.f.location.startColumn ||
    (a.f.ruleId < b.f.ruleId ? -1 : a.f.ruleId > b.f.ruleId ? 1 : 0);
  for (const g of Object.values(groups)) g.sort(order);

  // One block for the findings of one vendor on one line that the same Fix covers (SR-001 and
  // SR-030 at `maskAllText: false`): the first, in group then severity order, holds the block; one
  // in another group is a single line there, so every group's count stays what it shows.
  const blockOf = new Map<Finding, Block>();
  const coveredBy = new Map<Finding, Block>();
  const byKey = new Map<string, Block>();
  const fixKey = (f: Finding): string => {
    const option = cx.notes === undefined ? undefined : fixOptionFor(cx.notes.kb, f.vendor, f.concern, f.effective);
    return option?.fix !== undefined ? `option ${option.id}` : `text ${f.remediation}`;
  };
  for (const g of ["fails", "proven", "check"] as const) {
    for (const x of groups[g]) {
      const key = x.f.remediation === "" ? null : `${x.f.vendor}\0${x.f.location.file}\0${x.f.location.startLine}\0${fixKey(x.f)}`;
      const held = key === null ? undefined : byKey.get(key);
      if (held !== undefined) {
        held.also.push({ f: x.f, group: g });
        coveredBy.set(x.f, held);
        continue;
      }
      // The threshold is said by the group's heading; another reason (baseline, experimental) by the title line.
      const block: Block = { f: x.f, group: g, why: g === "proven" && !x.why.startsWith("below --fail-on") ? x.why : "", also: [] };
      blockOf.set(x.f, block);
      if (key !== null) byKey.set(key, block);
    }
  }
  const opts: BlockOptions = { rules, verbose, st, ctx: cx };

  const bySeverity = (list: readonly { f: Finding }[]): string =>
    (["error", "warning", "note"] as const)
      .map((s) => [s, list.filter((x) => x.f.severity === s).length] as const)
      .filter(([, n]) => n > 0)
      .map(([s, n]) => `${groupDigits(n)} ${SEVERITY_WORDS[s]}`)
      .join(", ");
  const exit = groups.fails.length > 0 ? 1 : 0;
  // The verdict, printed first and again last (CI logs are read from the end).
  const nf = groups.fails.length;
  const verdict = [
    nf > 0 ? st.red(st.bold(`${groupDigits(nf)} ${nf === 1 ? "finding fails" : "findings fail"} CI (${bySeverity(groups.fails)})`)) : st.green("Nothing fails CI"),
    ...(groups.proven.length > 0 ? [`${groupDigits(groups.proven.length)} below the CI threshold`] : []),
    ...(groups.check.length > 0 ? [`${groupDigits(groups.check.length)} to check`] : []),
    ...(suppressed.length > 0 ? [`${groupDigits(suppressed.length)} suppressed`] : []),
    `exit ${exit}`,
  ].join(st.dim(" · "));
  // No entry point: said on the second line, before the verdict it explains.
  const lines: string[] = [header(report, ctx, st), ...(report.noEntryPoint === undefined ? [] : [st.yellow(report.noEntryPoint)]), verdict, "", ...vendorLines(report, options.inits, verbose, st, options.notes), ...remoteLines(report, st)];

  const threshold = failOn === "never" ? "--fail-on never" : `at --fail-on ${SEVERITY_WORDS[failOn]}`;
  const headings: Record<Group, string> = {
    fails: st.red(st.bold(`Fail CI (${groupDigits(groups.fails.length)})`)),
    proven: st.yellow(st.bold(`Below the CI threshold (${groupDigits(groups.proven.length)})`)) + st.dim(` · proven from code; does not fail CI ${threshold}`),
    check: st.cyan(st.bold(`To check (${groupDigits(groups.check.length)})`)) + st.dim(" · not proven from code; never fails CI"),
  };
  const testCount = inTests.test.length + inTests.example.length;
  // A setting the scan could not tell gives no finding either way: named, never "No findings.".
  // One whose risky default stands unless code the scan could not read changes it is reported (to
  // check) and named under its own heading.
  const untold = untoldSettings(report.findings, cx.inits, rules);
  const untoldList = (pick: (u: (typeof untold)[number]) => Concern[]): { init: ResolvedInit; labels: string[] }[] =>
    untold.map((u) => ({ init: u.init, labels: pick(u).map(concernLabel) })).filter((u) => u.labels.length > 0);
  const notTold = untoldList((u) => u.concerns.filter((c) => !u.reported.includes(c)));
  const toldByDefault = untoldList((u) => u.reported);
  const untoldLine = (u: { init: ResolvedInit; labels: string[] }): string => `  ${vendorName(u.init.site.vendor)} set up at ${st.cyan(place(u.init.site.location))}: ${u.labels.join(", ")}`;
  const notToldLines = [
    ...(notTold.length === 0 ? [] : [st.bold(`Could not tell from code, so neither reported nor cleared (${TOOL_NAME} inventory shows why):`), ...notTold.map(untoldLine)]),
    ...(toldByDefault.length === 0 ? [] : [st.bold(`Could not tell from code, so reported to check because the default is risky (${TOOL_NAME} inventory shows why):`), ...toldByDefault.map(untoldLine)]),
  ];
  if (groups.fails.length + groups.proven.length + groups.check.length === 0) {
    if (notToldLines.length > 0) lines.push("", ...notToldLines);
    else lines.push("", st.green(testCount > 0 ? "No findings outside test, story, mock and example files." : "No findings."));
  }
  for (const g of ["fails", "proven"] as const) {
    if (groups[g].length === 0) continue;
    lines.push("", headings[g]);
    let first = true;
    for (const x of groups[g]) {
      const block = blockOf.get(x.f);
      const by = coveredBy.get(x.f);
      if (block === undefined && (by === undefined || by.group === g)) continue;
      if (!first) lines.push("");
      first = false;
      lines.push(...(block !== undefined ? findingBlock(block, opts) : coveredLine(x.f, g, by as Block, rules, st).split("\n")));
    }
  }
  if (groups.check.length > 0) {
    lines.push("", headings.check);
    // An Unclear because line shared by several findings of one init (or one file) is said once,
    // above them, and so is a hook that reaches every one of them.
    const shared = new Map<string, { block: Block; check: string }[]>();
    const covered: Finding[] = [];
    for (const x of groups.check) {
      const block = blockOf.get(x.f);
      if (block === undefined) {
        if (coveredBy.get(x.f)?.group !== "check") covered.push(x.f);
        continue;
      }
      const init = initOf(x.f, cx);
      const check = uncertainty(x.f, cx).check;
      const key = `${init?.site.id ?? `file:${x.f.location.file}`}\0${check}`;
      shared.set(key, [...(shared.get(key) ?? []), { block, check }]);
    }
    let first = true;
    for (const members of shared.values()) {
      const head = members[0] as { block: Block; check: string };
      if (!first) lines.push("");
      first = false;
      if (members.length === 1) {
        lines.push(...findingBlock(head.block, opts));
        continue;
      }
      const init = initOf(head.block.f, cx);
      const where = init === null ? `code in ${head.block.f.location.file}` : `set up at ${place(init.site.location)}`;
      const hooks = members.map((m) => sendsFacts(m.block.f, cx).hook);
      const hook = hooks.every((h) => h !== null && h === hooks[0]) ? (hooks[0] as string) : null;
      lines.push(st.bold(`${vendorName(head.block.f.vendor)} ${where} · ${groupDigits(members.length)} findings`), `  ${st.cyan("Unclear because:")} ${head.check}`);
      if (hook !== null) lines.push(`  ${hook.charAt(0).toUpperCase()}${hook.slice(1)}.`);
      for (const m of members) lines.push("", ...findingBlock(m.block, { ...opts, sharedCheck: true, hookShared: hook !== null }).map((l) => `  ${l}`));
    }
    for (const f of covered) {
      if (!first) lines.push("");
      first = false;
      lines.push(coveredLine(f, "check", coveredBy.get(f) as Block, rules, st));
    }
  }
  const counted: string[] = groups.fails.length + groups.proven.length + groups.check.length === 0 ? [] : [...notToldLines];
  for (const inv of report.suppressed.invalid) counted.push(st.yellow(`Suppression comment ignored at ${place(inv.location)}: ${inv.reason}`));
  if (suppressed.length > 0) {
    // Each with its severity, and a finding not proven from code with the title that does not assert it.
    const ids = [...new Set([...suppressed].sort((a, b) => (a.ruleId < b.ruleId ? -1 : a.ruleId > b.ruleId ? 1 : 0)).map((f) => `${f.ruleId} ${SEVERITY_WORDS[f.severity]}`))];
    counted.push(`${st.bold("Suppressed by a comment:")} ${plural(suppressed.length, "finding")} (${ids.join(", ")}), not counted for CI${verbose ? "" : st.dim("  (list: --verbose)")}`);
    if (verbose) {
      for (const f of suppressed) {
        const own: Group = canFailCi(f.certainty) ? "proven" : "check";
        counted.push(`  ${st.cyan(place(f.location))}  ${f.ruleId} ${SEVERITY_WORDS[f.severity]} ${titleOf(f, own, rules)} ${st.dim(`· ${certaintyWord(f.certainty)} · reason: ${f.suppression?.reason ?? ""}${f.suppression === null ? "" : ` (${place(f.suppression.location)})`}`)}`);
      }
    }
  }
  for (const kind of ["test", "example"] as const) {
    const list = inTests[kind];
    if (list.length === 0) continue;
    const ids = [...new Set(list.map((f) => f.ruleId))].sort();
    const files = new Set(list.map((f) => f.location.file)).size;
    counted.push(`${st.bold(`${TEST_KIND_TEXT[kind]}:`)} ${plural(list.length, "finding")} (${ids.join(", ")}) in ${plural(files, "file")}, not counted, never fail CI${verbose ? "" : st.dim("  (list: --verbose)")}`);
    if (verbose) {
      for (const f of [...list].sort((a, b) => order({ f: a }, { f: b }))) counted.push("", ...findingBlock({ f, group: "check", why: "", also: [] }, opts));
      counted.push("");
    }
  }
  counted.push(...notReadLines(report.filesNotRead, verbose, st));
  const unseen = report.notVisibleFromCode.reduce((n, v) => n + v.items.length, 0);
  if (verbose && unseen > 0) {
    counted.push(st.bold("Settings outside the code, in vendor dashboards and servers:"));
    for (const v of report.notVisibleFromCode) {
      counted.push(`  ${vendorName(v.vendor)}`);
      for (const item of v.items) counted.push(st.dim(`    - ${item}`));
    }
  }
  const unhinted = !verbose && groups.proven.length + groups.check.length > 0;
  if (unhinted) counted.push(st.dim(`To accept a finding on purpose: write ${SUPPRESSION_WORD} <ID> -- <reason> in a comment on the line above it (// in code, {/* */} between JSX tags, <!-- --> in HTML, # in .env and YAML files); --verbose prints the exact comment for each finding.`));
  if (counted.length > 0) lines.push("", ...counted);

  // The summary: the verdict again, what is left to check, where to read more.
  const certainties = (["vendor-default", "dashboard", "unresolved", "heuristic"] as const).filter((c) => groups.check.some((x) => x.f.certainty === c)).map((c) => `${groupDigits(groups.check.filter((x) => x.f.certainty === c).length)} ${certaintyWord(c)}`);
  const untoldCount = [...notTold, ...toldByDefault].reduce((n, u) => n + u.labels.length, 0);
  const second = [
    ...(groups.check.length > 0 ? [`To check: ${certainties.join(", ")}`] : []),
    ...(untoldCount > 0 ? [`${plural(untoldCount, "setting")} the scan could not tell from code`] : []),
    ...(unseen > 0 ? [`${plural(unseen, "setting")} outside the code, in vendor dashboards and servers${verbose ? "" : " (list: --verbose)"}`] : []),
  ].join(st.dim(" · "));
  lines.push("", verdict, ...(second === "" ? [] : [second]), st.dim(`Details: ${verbose ? "" : "--verbose or "}--format json · rules: ${TOOL_NAME} explain <ID>`), ...remoteHint(report, options.inits, options.remoteSettleable ?? new Set(), st));
  return `${lines.join("\n")}\n`;
}

// ---------------------------------------------------------------------------------------------
// inventory

function stateText(s: EffectiveSetting, st: Style): string {
  const t = pad(stateLabel(s.state), 21);
  if (s.state === "exposed") return st.yellow(t);
  if (s.state === "protected") return st.green(t);
  if (s.state === "dashboard-dependent") return st.cyan(t);
  return st.dim(t);
}

function provenanceText(p: ProvenanceEntry): string {
  switch (p.kind) {
    case "code":
      return p.absent === true ? `no call found for ${p.optionId} (init at ${p.location.file}:${p.location.startLine})` : `${p.optionId} at ${p.location.file}:${p.location.startLine}`;
    case "declared":
      return `${p.key} at ${p.configFile}:${p.line}`;
    case "kb-default":
      return `${p.optionId} default ${JSON.stringify(p.value)} for ${p.matched}`;
    case "delivered-script":
      return `${p.optionId} from the vendor's delivered script, checked ${p.checked}`;
    case "dashboard":
      return `${p.optionId} is set in the dashboard`;
    case "remote":
      return remoteFact(p);
    case "unresolved":
      return plainReason(`${p.text} at ${p.location.file}:${p.location.startLine} (${p.reason})`);
  }
}

function reachText(init: ResolvedInit): string {
  const r = init.reachability;
  if (r.status === "reached") {
    const via = r.entry === null ? "" : r.entry.file === init.site.location.file ? ` (entry: ${r.entry.declaredIn})` : ` (from ${r.entry.file})`;
    return `used: yes${via}`;
  }
  return `used: ${r.reason ?? "could not tell"}; findings here are at most [${certaintyWord("unresolved")}]`;
}

const DELIVERY_TEXT: Readonly<Record<ResolvedInit["site"]["delivery"], string>> = {
  npm: "package not known",
  "cdn-versioned": "script from the vendor's CDN",
  "cdn-latest": "script from the vendor's CDN (latest version)",
  snippet: "the vendor's snippet",
  "loader-script": "the vendor's Loader Script",
};

/** What an "appears off" or a "could not tell" rests on, in one line (the element not recognised first). */
function enablementWhy(e: ResolvedInit["enablement"]): string | null {
  const open = openPart(e.provenance);
  if ((e.sdk === "unknown" || e.replay === "unknown") && open !== undefined) return provenanceText(open);
  if (e.sdk === "disabled" || e.replay === "impossible") {
    const where = plainText(gateEvidenceText(e.provenance));
    return where === "" ? null : `${e.sdk === "disabled" ? "the SDK" : "recording"} appears off because of ${where}`;
  }
  return null;
}

function initSection(init: ResolvedInit, st: Style, v: KbVendor | null): string[] {
  const s = init.site;
  // How the SDK is delivered, never the knowledge base's internal id for the kind of init.
  const how = s.package ?? DELIVERY_TEXT[s.delivery];
  const out = [`${st.bold(vendorName(s.vendor))}  ${st.cyan(`${s.location.file}:${s.location.startLine}`)}  ${st.dim(how)}`];
  if (s.inString) {
    out.push(st.dim("  A snippet inside a string literal: listed, not analysed."));
    return out;
  }
  const sdk = init.enablement.sdk === "disabled" ? st.yellow("appears switched off in code (not proven; its findings are at most unclear from code)") : init.enablement.sdk === "conditional" ? st.yellow("on, unless a condition switches it off") : init.enablement.sdk === "unknown" ? st.yellow("unclear from code whether it runs") : "on";
  const starts = init.enablement.startsAtLoad === true ? "yes" : init.enablement.startsAtLoad === false ? "no" : init.enablement.sdk === "disabled" ? "not known" : "only under a condition";
  // A vendor with no replay (an ad tag, a server SDK) has no replay setting at its init: no replay part.
  const hasReplay = init.effective.some((e) => e.concern.startsWith("replay.") && e.options.length > 0);
  // Recording off in the project is said so, with where it is declared or when it was fetched: no "why" then.
  const inProject = hasReplay ? projectOffText(init.enablement, v) : null;
  out.push(`  SDK: ${sdk}${hasReplay ? ` · replay: ${inProject ?? replayLabel(init.enablement.replay)}` : ""} · starts when its code runs: ${starts} · ${reachText(init)}`);
  const why = inProject === null ? enablementWhy(init.enablement) : null;
  if (why !== null) out.push(st.dim(`  why: ${why}`));
  for (const c of s.conditions) out.push(st.dim(`  ${conditionWording(c)} (${c.location.file}:${c.location.startLine})`));
  const covered = init.effective.filter((e) => e.options.length > 0);
  const width = Math.max(0, ...covered.map((e) => concernLabel(e.concern).length)) + 2;
  for (const e of covered) {
    const label = `[${certaintyWord(e.certainty)}]`;
    const why = e.provenance.slice(0, 2).map(provenanceText).join("; ");
    const more = e.provenance.length > 2 ? ` and ${e.provenance.length - 2} more` : "";
    out.push(`  ${pad(concernLabel(e.concern), width)}${stateText(e, st)} ${st.dim(pad(label, 24))} ${st.dim(why + more)}`);
  }
  const uncovered = init.effective.length - covered.length;
  if (uncovered > 0) out.push(st.dim(`  ${plural(uncovered, "other concern")} with no setting for this SDK in the knowledge base`));
  return out;
}

function notVisibleSection(list: readonly { vendor: VendorId; items: readonly string[] }[], st: Style): string[] {
  const out = [st.bold("Not visible from code")];
  for (const v of list) {
    out.push(`  ${vendorName(v.vendor)}`);
    for (const item of v.items) out.push(st.dim(`    - ${item}`));
  }
  return out;
}

export function renderPrettyInventory(report: InventoryReport, ctx: RenderContext, options: Pick<PrettyOptions, "verbose" | "kb"> = {}): string {
  const st = createStyle(ctx.color);
  const verbose = options.verbose === true;
  const lines: string[] = [header(report, ctx, st), "", ...vendorLines(report, report.inits, verbose, st, undefined, options.kb)];
  if (report.inits.length > 0) {
    lines.push("", st.bold("What each SDK sends"));
    for (const init of report.inits) lines.push(...initSection(init, st, options.kb === undefined ? null : vendorOf(options.kb, init.site.vendor)).map((l) => `  ${l}`));
  }
  const notRead = notReadLines(report.filesNotRead, verbose, st);
  if (notRead.length > 0) lines.push("", ...notRead);
  if (report.notVisibleFromCode.length > 0) lines.push("", ...notVisibleSection(report.notVisibleFromCode, st));
  const inits = report.inits.length;
  const notJudged = presentVendors(report.vendors).length;
  lines.push("", st.dim(`${plural(judgedVendors(report.vendors).length, "vendor")}${notJudged > 0 ? ` (+${groupDigits(notJudged)} not judged)` : ""} · ${plural(inits, "init")} · no rules applied (inventory)`));
  return `${lines.join("\n")}\n`;
}
