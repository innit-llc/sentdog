// AI-001: LLM inputs and outputs are recorded in telemetry (concern llm.content).
//
// Reports every init whose llm.content setting is exposed (concernHits): AI telemetry that records
// prompts, responses, tool inputs and outputs or embedding text and sends them out, by an SDK default
// of the resolved version, by a value written in code, or by a wrapper with no switch at all (an
// option whose only verified value is "records"). The certainty is the setting's own: an environment
// variable the knowledge base says can change the value (KbOption.envOverride) already caps it at
// "unresolved" in the effective stage, a setting with no verified default stays "unknown" and is not
// reported, and a value written in the default's direction is no finding. A hook that removes content
// before it leaves is shown by its line only; it never changes the certainty.
//
// Also every call that sends model text as an AI event of its own (a knowledge-base data call that
// carries llm-content: a capture call given the input and output). A call whose content arguments
// are not written, or are written as null, sends no text. What makes the SDK leave the text out
// (KbDataCall.withheldWhen: a privacy switch the call takes, one on the client passed to it) is read
// where it is written: written to withhold, no finding; written otherwise, "code"; not written, its
// verified default ("sdk-default"), or not known; a value the scan cannot settle never withholds
// and leaves the hit at most "unresolved". The hit sits at the first such value written in the
// call's arguments that does not withhold, else at the call (a default sits at the call).

import { weakest } from "../effective/certainty.ts";
import { readPath } from "../effective/value.ts";
import type { Certainty, KbWithheldWhen, ResolvedValue, Rule, RuleHit, RuleInput, SourceLocation } from "../types.ts";
import { alternatives, callSiteHit, concernHits, type DataCallSite, dataCallSites, leafTest, shapeCertainty } from "./core.ts";

/** Whether a value may hold text: not only null and undefined. */
function mayHoldText(v: ResolvedValue): boolean {
  return alternatives(v).some((x) => x.kind !== "undefined" && !(x.kind === "literal" && x.value === null));
}

interface GateRead {
  state: "withholds" | "sends" | "default" | "unsettled";
  /** Where the value is written, when it is. */
  at: SourceLocation | null;
  reason: string | null;
}

/** One value that may withhold the content, as the call's arguments show it. */
function readGate(d: DataCallSite, g: KbWithheldWhen): GateRead {
  const read = readPath(d.site.args[g.argIndex] ?? null, g.property);
  const leaves = read.leaves.filter((x) => x.kind !== "undefined");
  const name = g.property.join(".");
  if (leaves.length === 0 && read.blockers.length === 0) {
    if (g.default === undefined) return { state: "unsettled", at: null, reason: `${g.what} (${name}) is not shown where the call is made, so whether it leaves the text out is not known` };
    return g.default === g.equals ? { state: "withholds", at: null, reason: null } : { state: "default", at: null, reason: `${name} is not written, and the SDK then sends the text` };
  }
  const at = leaves[0]?.origin.at ?? null;
  const tests = leaves.flatMap(alternatives).map((l) => leafTest(l, { path: g.property, equals: g.equals }));
  if (read.blockers.length === 0 && tests.every((t) => t === true)) return { state: "withholds", at, reason: null };
  if (read.blockers.length === 0 && tests.every((t) => t === false)) return { state: "sends", at, reason: null };
  const how = leaves.length === 0 ? "is set where the scan cannot read it" : "is written as a value the scan cannot settle";
  return { state: "unsettled", at, reason: `${g.what} (${name}) ${how}, which never counts as leaving the text out` };
}

/** One hit per call that sends model text as its own event (llm-content data calls), unless withheld. */
function contentCallHits(rule: Rule, input: RuleInput): RuleHit[] {
  const out: RuleHit[] = [];
  const bySite = new Map<string, DataCallSite[]>();
  for (const d of dataCallSites(input, "llm-content")) {
    const l = d.site.location;
    const key = `${l.file}:${l.startLine}:${l.startColumn}:${d.site.method}`;
    bySite.set(key, [...(bySite.get(key) ?? []), d]);
  }
  for (const rows of bySite.values()) {
    const sending = rows.filter((d) => d.values.some(mayHoldText));
    const first = sending[0];
    if (first === undefined) continue;
    const gates = first.call.withheldWhen ?? [];
    const reads = gates.map((g) => readGate(first, g));
    if (reads.some((r) => r.state === "withholds")) continue;
    let certainty: Certainty = "code";
    for (const r of reads) certainty = weakest(certainty, r.state === "default" ? "sdk-default" : r.state === "unsettled" ? "unresolved" : "code");
    for (const d of sending) certainty = shapeCertainty(d.call, certainty);
    const keys = [...new Set(sending.map((d) => d.call.property.join(".")))].sort();
    const site = first.site;
    const facts = [`${site.method} sends ${keys.join(" and ")} to the vendor as an AI event at ${site.location.file}:${site.location.startLine}`];
    const inferences = reads.filter((r) => r.reason !== null && r.state !== "sends").map((r) => ({ text: r.reason as string, certainty: (r.state === "default" ? "sdk-default" : "unresolved") as Certainty }));
    if (sending.some((d) => d.call.status === "unverified")) inferences.push({ text: `The knowledge base has not verified that ${site.method} sends this text`, certainty: "unresolved" });
    const hit = callSiteHit(rule, site, certainty, { facts, inferences }, rule.severity, input);
    const at = reads.find((r) => r.at !== null && r.state !== "withholds")?.at ?? site.location;
    const apart = at.file !== site.location.file || at.startLine !== site.location.startLine;
    out.push({ ...hit, location: at, ...(apart ? { relatedLocations: [{ location: site.location, message: `Sent by the ${site.method} call` }] } : {}) });
  }
  return out;
}

export const AI_001: Rule = {
  id: "AI-001",
  title: "LLM inputs and outputs are recorded in telemetry",
  checkTitle: "LLM inputs and outputs may be recorded in telemetry",
  concern: "llm.content",
  severity: "error",
  experimental: false,
  judgesSetting: true,
  looksAt: "Whether AI telemetry records the text sent to and returned by a language model (prompts, responses, tool inputs and outputs, embedding input), from the options written in code, the defaults of the SDK version in use, and wrappers that record with no option to turn it off.",
  why: "Prompts and responses carry what users typed and what the model was given about them, often word for word. Recorded in traces or logs, that text is copied to the telemetry service and kept there.",
  remediation: "Turn content recording off in the telemetry settings, or record only metadata (model, token counts, timings) and remove the text before it is sent.",
  fix: {
    neutral: "Turn content recording off in the telemetry settings, or record only metadata and remove the text before it is sent.",
    tail: "or record only metadata and remove the text before it is sent",
  },
  sends: "Sends prompt and response text with the telemetry {vendor} exports",
  evaluate(input) {
    return [...concernHits(this, input), ...contentCallHits(this, input)];
  },
};
