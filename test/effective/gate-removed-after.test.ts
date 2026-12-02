// KbSdkGate.removedAfter: a switch the SDK removed after an older major's versions does not hold on
// a known newer version (it is not "unknown" there); inside them it holds as any switch; a version
// below them, or an unknown version, leaves it open.
import { describe, expect, it, vi } from "vitest";
import { computeEnablement } from "../../src/effective/effective.ts";
import type { KbSdkGate } from "../../src/types.ts";
import { config, kbDefault, kbOf, lookupKey, option, site, v, vendor } from "./fakes.ts";

vi.mock("../../src/kb/lookup.ts", async (orig) => (await import("./mocks.ts")).lookupMock(orig));
vi.mock("../../src/version/semver.ts", async (orig) => (await import("./mocks.ts")).semverMock(orig));

const gate = (g: Partial<KbSdkGate>): KbSdkGate => ({
  id: "manual-start",
  scope: "replay",
  target: { shapeIds: ["acme-init"], option: "startCall" },
  when: [{ op: "unset" }],
  versions: ">=1.0.0 <2.0.0",
  liftedBy: [{ laterCall: "startRecording" }],
  status: "verified-code",
  evidence: [],
  ...g,
});
const kbWith = (g: KbSdkGate) =>
  kbOf({ ...vendor({ options: [
      option("startCall", "replay.enabled", { risky: [], locate: [{ in: "later-call", method: "startRecording", argIndex: null, property: [] }] }),
      option("rate", "replay.enabled", { risky: [{ op: "greater-than", value: 0 }], defaults: [kbDefault("*", 100)] }),
    ] }), sdkGates: [g] });
const replay = (g: KbSdkGate, version: string | null) => computeEnablement(site({ config: v.obj({}) }), lookupKey(version), kbWith(g), config(), new Set()).replay;

describe("an off switch the SDK removed after its versions", () => {
  it("holds inside its versions and is unknown outside them without the field", () => {
    expect(replay(gate({}), "1.5.0")).toBe("impossible");
    expect(replay(gate({}), "2.3.0")).toBe("unknown");
  });
  it("does not hold on a known newer version with the field", () => {
    expect(replay(gate({ removedAfter: true }), "1.5.0")).toBe("impossible");
    expect(replay(gate({ removedAfter: true }), "2.3.0")).toBe("possible");
  });
  it("stays open below its versions and on an unknown version", () => {
    expect(replay(gate({ removedAfter: true }), "0.5.0")).toBe("unknown");
    expect(replay(gate({ removedAfter: true }), null)).toBe(replay(gate({}), null));
  });
});
