// The presence floor and its merge with the cross-file reading.
//
// Whether a finding is reported is decided per file, with no cross-file linking (the floor). The
// cross-file reading (reach, linking, gates) decides only how certain each finding is and adds the
// evidence it found; it can add findings the floor could not see, but it can never remove a floor
// finding or turn its exposed value into "unknown" or "protected". mergeFloor applies that rule and
// checkFloorInvariant proves it on every scan: a floor finding the merge did not carry is kept as the
// floor read it, marked, and recorded as a loss (a defect of the scan; the CLI says so on stderr
// and exits 2 in test mode).

import { weakest } from "../effective/certainty.ts";
import { sortProvenance } from "../effective/effective.ts";
import type { Concern, EffectiveSetting, ProvenanceEntry, Reachability, RelPath, ResolvedInit, ResolvedValue, SourceLocation } from "../types.ts";

/** A floor finding the cross-file reading did not report: where, which concerns, and how it was lost. */
export interface FloorLoss {
  siteId: string;
  location: SourceLocation;
  concerns: readonly Concern[];
  reason: "site-lost" | "merge-lost";
}

function locKey(l: SourceLocation): string {
  return `${l.file}\0${l.startLine}\0${l.startColumn}`;
}

function callLocations(v: ResolvedValue | null, out: Set<string>, depth = 0): void {
  if (v === null || depth > 32) return;
  switch (v.kind) {
    case "call":
      out.add(locKey(v.origin.at));
      for (const a of v.args) callLocations(a, out, depth + 1);
      break;
    case "object":
      for (const p of v.properties) callLocations(p.value, out, depth + 1);
      for (const o of v.opaque) callLocations(o, out, depth + 1);
      break;
    case "array":
      for (const e of v.elements) callLocations(e, out, depth + 1);
      break;
    case "one-of":
      for (const o of v.options) callLocations(o, out, depth + 1);
      break;
    case "template":
      for (const e of v.expressions) callLocations(e, out, depth + 1);
      break;
    default:
      break;
  }
}

/**
 * Every location other than its own that a site of the cross-file reading holds a value from: its
 * later calls, the calls in their arguments, its integrations and the calls in its config and key.
 */
function heldLocations(init: ResolvedInit): Set<string> {
  const out = new Set<string>();
  const site = init.site;
  for (const l of site.laterCalls) {
    out.add(locKey(l.location));
    for (const a of l.args) callLocations(a, out);
  }
  for (const c of site.integrations) callLocations(c, out);
  for (const r of site.references ?? []) out.add(locKey(r));
  callLocations(site.config, out);
  callLocations(site.key, out);
  out.delete(locKey(site.location));
  return out;
}

/** The floor reads every file on its own, so nothing it finds is more certain than "unresolved". */
export function floorCertainty(init: ResolvedInit): ResolvedInit {
  return { ...init, effective: init.effective.map((s) => ({ ...s, certainty: weakest(s.certainty, "unresolved") })) };
}

function settingOf(init: ResolvedInit, concern: Concern): EffectiveSetting | undefined {
  return init.effective.find((s) => s.concern === concern);
}

function provenanceKey(p: ProvenanceEntry): string {
  return JSON.stringify(p);
}

function union<T>(a: readonly T[], b: readonly T[], key: (x: T) => string): T[] {
  const seen = new Set(a.map(key));
  return [...a, ...b.filter((x) => !seen.has(key(x)))];
}

/**
 * The floor's exposed setting, kept: the cross-file reading gave `other` a different state, which only
 * lowers certainty and adds its evidence ("a later call at x.ts:9 sets maskAllInputs: true").
 */
function held(floor: EffectiveSetting, other: EffectiveSetting | undefined, where: SourceLocation): EffectiveSetting {
  const note: ProvenanceEntry = {
    kind: "unresolved",
    location: where,
    text: `the cross-file reading gives "${other?.state ?? "nothing"}" here`,
    reason: "a value written in code is kept where it is written; what another file does only lowers certainty",
  };
  return {
    ...floor,
    certainty: weakest(floor.certainty, weakest(other?.certainty ?? "unresolved", "unresolved")),
    provenance: sortProvenance(union(floor.provenance, [...(other?.provenance ?? []), note], provenanceKey)),
    options: [...new Set([...floor.options, ...(other?.options ?? [])])].sort(),
  };
}

/** The linked site with every floor-exposed concern it does not show as exposed held at the floor's value. */
function holdFloor(linked: ResolvedInit, floor: ResolvedInit): ResolvedInit {
  let changed = false;
  const effective = linked.effective.map((s) => {
    const f = settingOf(floor, s.concern);
    if (f === undefined || f.state !== "exposed" || s.state === "exposed") return s;
    changed = true;
    return held(f, s, linked.site.location);
  });
  return changed ? { ...linked, effective } : linked;
}

/** A floor site added to the report as the floor read it (at its own location, "unresolved"). */
function keepFloorSite(floor: ResolvedInit, reach: (file: RelPath) => Reachability, note: ProvenanceEntry, mark: boolean): ResolvedInit {
  return {
    ...floor,
    site: mark ? { ...floor.site, floorKept: true } : floor.site,
    reachability: reach(floor.site.location.file),
    effective: floor.effective.map((s) => (s.state === "exposed" ? { ...s, provenance: sortProvenance([...s.provenance, note]) } : s)),
  };
}

function untracedKept(at: SourceLocation): ProvenanceEntry {
  return {
    kind: "unresolved",
    location: at,
    text: "read from this file alone",
    reason: "the import of the SDK could not be traced across files, so only this file's own reading reports it",
  };
}

function lostNote(at: SourceLocation): ProvenanceEntry {
  return {
    kind: "unresolved",
    location: at,
    text: "kept from the per-file reading",
    reason: "the cross-file reading lost this value (a defect of the scan): it is reported as its own file shows it",
  };
}

/**
 * Presence from the floor, certainty from the cross-file reading:
 * - a floor site the cross-file reading also has (same id): every concern the floor shows exposed
 *   stays exposed; a different state there only lowers certainty and adds evidence;
 * - a floor site the cross-file reading holds inside another site (a later call tied to an init in
 *   another file, an integration in another file's config): carried by that site when it shows the
 *   same concerns exposed, else kept at its own location with that site's reading as evidence;
 * - a floor site with an exposed value the cross-file reading has nowhere: kept as the floor read it,
 *   marked, and recorded as a loss ("site-lost").
 * Then checkFloorInvariant runs on the result.
 */
export function mergeFloor(
  floor: readonly ResolvedInit[],
  linked: readonly ResolvedInit[],
  reach: (file: RelPath) => Reachability,
): { inits: ResolvedInit[]; losses: FloorLoss[] } {
  const out = [...linked];
  const byId = new Map<string, number>(out.map((i, n) => [i.site.id, n]));
  const holders = new Map<string, number[]>();
  out.forEach((init, n) => {
    for (const k of heldLocations(init)) holders.set(k, [...(holders.get(k) ?? []), n]);
  });
  const losses: FloorLoss[] = [];
  const added: ResolvedInit[] = [];
  // Same sites first: a holder is judged with the values the floor holds at it, whatever the order of ids.
  for (const f of floor) {
    const n = byId.get(f.site.id);
    if (n !== undefined && f.effective.some((s) => s.state === "exposed")) out[n] = holdFloor(out[n] as ResolvedInit, f);
  }
  for (const f of floor) {
    const exposed = f.effective.filter((s) => s.state === "exposed");
    if (exposed.length === 0 || byId.has(f.site.id)) continue;
    const hs = (holders.get(locKey(f.site.location)) ?? []).map((h) => out[h] as ResolvedInit).filter((h) => h.site.vendor === f.site.vendor);
    if (hs.length > 0) {
      const carried = exposed.every((s) => hs.some((h) => settingOf(h, s.concern)?.state === "exposed"));
      if (carried) continue;
      const by = hs[0] as ResolvedInit;
      const note: ProvenanceEntry = {
        kind: "unresolved",
        location: by.site.location,
        text: "tied to the init here, whose reading gives another state",
        reason: "a value written in code is kept where it is written; what another file does only lowers certainty",
      };
      added.push(keepFloorSite(f, reach, note, false));
      continue;
    }
    // A site recognised by its callee's name: the cross-file reading does not trace that import by
    // design, so the site is the floor's to report, not a loss.
    if (f.site.untracedImport !== undefined) {
      added.push(keepFloorSite(f, reach, untracedKept(f.site.location), false));
      continue;
    }
    losses.push({ siteId: f.site.id, location: f.site.location, concerns: exposed.map((s) => s.concern), reason: "site-lost" });
    added.push(keepFloorSite(f, reach, lostNote(f.site.location), true));
  }
  const merged = [...out, ...added].sort((a, b) => (a.site.id < b.site.id ? -1 : a.site.id > b.site.id ? 1 : 0));
  const check = checkFloorInvariant(floor, merged);
  for (const v of check) {
    losses.push(v);
    const f = floor.find((x) => x.site.id === v.siteId);
    if (f !== undefined) merged.push(keepFloorSite(f, reach, lostNote(f.site.location), true));
  }
  return { inits: merged.sort((a, b) => (a.site.id < b.site.id ? -1 : a.site.id > b.site.id ? 1 : 0)), losses };
}

/**
 * The invariant: every floor finding (a concern the floor shows exposed)
 * appears in `report` with its value: exposed at the same site, or exposed at a site that holds the
 * floor site's location (a later call or integration tied there). Returns the floor findings that do not.
 */
export function checkFloorInvariant(floor: readonly ResolvedInit[], report: readonly ResolvedInit[]): FloorLoss[] {
  const byId = new Map<string, ResolvedInit[]>();
  const holders = new Map<string, ResolvedInit[]>();
  for (const r of report) {
    byId.set(r.site.id, [...(byId.get(r.site.id) ?? []), r]);
    for (const k of heldLocations(r)) holders.set(k, [...(holders.get(k) ?? []), r]);
  }
  const out: FloorLoss[] = [];
  for (const f of floor) {
    const missing: Concern[] = [];
    for (const s of f.effective) {
      if (s.state !== "exposed") continue;
      const same = byId.get(f.site.id) ?? [];
      const hold = (holders.get(locKey(f.site.location)) ?? []).filter((h) => h.site.vendor === f.site.vendor);
      if (![...same, ...hold].some((r) => settingOf(r, s.concern)?.state === "exposed")) missing.push(s.concern);
    }
    if (missing.length > 0) out.push({ siteId: f.site.id, location: f.site.location, concerns: missing, reason: "merge-lost" });
  }
  return out;
}
