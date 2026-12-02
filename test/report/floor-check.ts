// The floor invariant, checked independently of src/floor/floor.ts: every
// finding of the per-file reading (a concern a floor site shows exposed) appears in the report with
// its value, exposed, at the same site or at a site that holds the floor site's location (a later
// call, an integration or a provider tied there). And the run itself recorded no loss.

import { expect } from "vitest";
import { defaultConfig } from "../../src/config/config.ts";
import { runInventory, type InventoryRun } from "../../src/pipeline.ts";
import type { ResolvedInit, SourceLocation } from "../../src/types.ts";

const at = (l: SourceLocation): string => `"file":${JSON.stringify(l.file)},"startLine":${l.startLine},"startColumn":${l.startColumn},`;

/** Whether `r` holds a value written at `l`: its own site, or `l` appears in its later calls, integrations, config, key or references. */
function holds(r: ResolvedInit, l: SourceLocation): boolean {
  const own = r.site.location;
  if (own.file === l.file && own.startLine === l.startLine && own.startColumn === l.startColumn) return true;
  const { laterCalls, integrations, config, key, references } = r.site;
  return JSON.stringify({ laterCalls, integrations, config, key, references }).includes(at(l));
}

/** The floor findings `run` does not report with their value (empty when the invariant holds). */
export function floorFindingsMissing(run: InventoryRun): string[] {
  const missing: string[] = [];
  for (const f of run.floor) {
    for (const s of f.effective) {
      if (s.state !== "exposed") continue;
      const ok = run.report.inits.some((r) => r.site.vendor === f.site.vendor && holds(r, f.site.location) && r.effective.some((x) => x.concern === s.concern && x.state === "exposed"));
      if (!ok) missing.push(`${f.site.id} ${s.concern}`);
    }
  }
  return missing;
}

/** Scans `root` and asserts the invariant: no loss recorded, every floor finding reported, nothing marked as kept. */
export function assertFloorInvariant(root: string, label = root): InventoryRun {
  const run = runInventory({ target: root, config: defaultConfig(), experimental: false });
  expect([label, run.floorLosses]).toEqual([label, []]);
  expect([label, floorFindingsMissing(run)]).toEqual([label, []]);
  expect([label, run.report.inits.filter((i) => i.site.floorKept === true).map((i) => i.site.id)]).toEqual([label, []]);
  return run;
}
