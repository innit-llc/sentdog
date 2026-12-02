// OptionLocator init-config `orElse`: a path the SDK reads only when what is read before it is unset
// or null (Rollbar 3.x `scrubTelemetryInputs ?? replay.maskAllInputs`), in the versions that read it.
// A written value read first wins; a version not known to read the path keeps the reading without it;
// a value read first that the scan cannot read may replace whatever the path holds.

import { describe, expect, it } from "vitest";
import { readLocator } from "../../src/effective/effective.ts";
import { readStatus } from "../../src/effective/value.ts";
import type { OptionLocator, ResolvedValue } from "../../src/types.ts";
import { site, v } from "./fakes.ts";

const LOC: OptionLocator = { in: "init-config", shapeId: "acme-init", property: ["scrubInputs"], orElse: [{ path: ["recorder", "maskInputs"], since: "3.0.0" }] };

function values(config: ResolvedValue, version: string | null): { values: unknown[]; status: string; partlyUnset: boolean; shadowed: number } {
  const r = readLocator(site({ config }), null, LOC, version);
  if (r === null) throw new Error("no read");
  return {
    values: r.read.leaves.map((l) => (l.kind === "literal" ? l.value : l.kind)),
    status: readStatus(r.read),
    partlyUnset: r.read.partlyUnset,
    shadowed: r.read.shadowed?.size ?? 0,
  };
}

describe("init-config orElse", () => {
  it("a value written at the property wins: the path is not read", () => {
    const config = v.obj({ scrubInputs: v.lit(false), recorder: v.obj({ maskInputs: v.lit(true) }) });
    expect(values(config, "4.2.1")).toEqual({ values: [false], status: "set", partlyUnset: false, shadowed: 0 });
  });

  it("the path is read when the property is not written", () => {
    const config = v.obj({ recorder: v.obj({ maskInputs: v.lit(true) }) });
    expect(values(config, "4.2.1")).toEqual({ values: [true], status: "set", partlyUnset: false, shadowed: 0 });
  });

  it("neither written: unset (the default decides)", () => {
    expect(values(v.obj({ recorder: v.obj({}) }), "4.2.1")).toEqual({ values: [], status: "unset", partlyUnset: true, shadowed: 0 });
  });

  it("before `since` the path is not read at all", () => {
    const config = v.obj({ recorder: v.obj({ maskInputs: v.lit(true) }) });
    expect(values(config, "2.26.5")).toEqual({ values: [], status: "unset", partlyUnset: true, shadowed: 0 });
  });

  it("an unknown version keeps the reading without the path: the default may hold", () => {
    const config = v.obj({ recorder: v.obj({ maskInputs: v.lit(true) }) });
    expect(values(config, null)).toEqual({ values: [true], status: "set", partlyUnset: true, shadowed: 0 });
  });

  it("a property written as null passes the read on (`??`)", () => {
    const config = v.obj({ scrubInputs: v.lit(null), recorder: v.obj({ maskInputs: v.lit(false) }) });
    expect(values(config, "4.2.1").values).toEqual([null, false]);
  });

  it("a property that may be unset keeps the path's reading beside its own", () => {
    const config = v.obj({ scrubInputs: v.oneOf([v.lit(true), v.undef()]), recorder: v.obj({ maskInputs: v.lit(false) }) });
    expect(values(config, "4.2.1")).toEqual({ values: [true, false], status: "set", partlyUnset: false, shadowed: 0 });
  });

  it("a property written as a value the scan cannot read: the path's values may be replaced by it", () => {
    const config = v.obj({ scrubInputs: v.unknown("flags.scrub"), recorder: v.obj({ maskInputs: v.lit(false) }) });
    const r = values(config, "4.2.1");
    expect(r.values).toEqual(["unknown", false]);
    expect(r.shadowed).toBe(1);
  });
});
