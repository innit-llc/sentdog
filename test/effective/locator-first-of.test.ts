// OptionLocator init-config `firstOf`: the SDK reads an option under the first
// of several keys that is written (AI SDK 7.x `telemetry ?? experimental_telemetry`). The written key
// wins whole; a key the version is not known to read, or that may be unset or null, keeps every
// reading the SDK may take.

import { describe, expect, it } from "vitest";
import { readLocator } from "../../src/effective/effective.ts";
import { readStatus } from "../../src/effective/value.ts";
import type { OptionLocator, ResolvedValue } from "../../src/types.ts";
import { site, v } from "./fakes.ts";

const LOC: OptionLocator = { in: "init-config", shapeId: "acme-init", property: ["experimental_telemetry", "recordInputs"], firstOf: [{ key: "telemetry", since: "7.0.0" }] };

function values(config: ResolvedValue, version: string | null): { values: unknown[]; status: string; partlyUnset: boolean } {
  const r = readLocator(site({ config }), null, LOC, version);
  if (r === null) throw new Error("no read");
  return {
    values: r.read.leaves.map((l) => (l.kind === "literal" ? l.value : l.kind)),
    status: readStatus(r.read),
    partlyUnset: r.read.partlyUnset,
  };
}

describe("init-config firstOf", () => {
  it("the first key, when written, wins whole: a value under the later key is not read", () => {
    const config = v.obj({ telemetry: v.obj({ isEnabled: v.lit(true) }), experimental_telemetry: v.obj({ recordInputs: v.lit(false) }) });
    expect(values(config, "7.0.184")).toEqual({ values: [], status: "unset", partlyUnset: true });
  });

  it("a value written under the first key is read", () => {
    const config = v.obj({ telemetry: v.obj({ recordInputs: v.lit(false) }) });
    expect(values(config, "7.0.0")).toEqual({ values: [false], status: "set", partlyUnset: false });
  });

  it("the later key is read when the first is not written", () => {
    const config = v.obj({ experimental_telemetry: v.obj({ recordInputs: v.lit(false) }) });
    expect(values(config, "7.0.184")).toEqual({ values: [false], status: "set", partlyUnset: false });
  });

  it("before `since` the first key is not read at all", () => {
    const config = v.obj({ telemetry: v.obj({ recordInputs: v.lit(false) }), experimental_telemetry: v.obj({ isEnabled: v.lit(true) }) });
    expect(values(config, "6.0.339")).toEqual({ values: [], status: "unset", partlyUnset: true });
  });

  it("an unknown version keeps both readings", () => {
    const config = v.obj({ telemetry: v.obj({ recordInputs: v.lit(false) }), experimental_telemetry: v.obj({ recordInputs: v.lit(true) }) });
    expect(values(config, null).values).toEqual([false, true]);
  });

  it("a first key that may be unset keeps the later key's reading beside its own", () => {
    const config = v.obj({ telemetry: v.oneOf([v.obj({ recordInputs: v.lit(false) }), v.undef()]), experimental_telemetry: v.obj({ recordInputs: v.lit(true) }) });
    const r = values(config, "7.0.184");
    expect(r.values).toEqual([false, true]);
    expect(r.partlyUnset).toBe(true);
  });

  it("a first key written as null keeps the later key's reading (`??` passes it on, a parameter default keeps it)", () => {
    const config = v.obj({ telemetry: v.lit(null), experimental_telemetry: v.obj({ recordInputs: v.lit(false) }) });
    const r = values(config, "7.0.184");
    expect(r.values).toEqual([false]);
    expect(r.partlyUnset).toBe(true);
  });

  it("a first key the scan cannot read is a possible reading, not a decision", () => {
    const config = v.obj({ telemetry: v.unknown("settings"), experimental_telemetry: v.obj({ recordInputs: v.lit(false) }) });
    const r = readLocator(site({ config }), null, LOC, "7.0.184");
    expect(r?.read.blockers.map((b) => b.kind)).toEqual(["unknown"]);
    expect(r?.read.leaves.map((l) => (l.kind === "literal" ? l.value : l.kind))).toEqual([false]);
  });

  it("without firstOf the locator reads its property only", () => {
    const plain: OptionLocator = { in: "init-config", shapeId: "acme-init", property: ["experimental_telemetry", "recordInputs"] };
    const config = v.obj({ telemetry: v.obj({ recordInputs: v.lit(false) }) });
    expect(readStatus(readLocator(site({ config }), null, plain, "7.0.184")?.read ?? { leaves: [], blockers: [], partlyUnset: true })).toBe("unset");
  });
});
