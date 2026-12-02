// The header names, per vendor, the version and where it came from, the init places, whether replay
// is on, the destination and its region, whether tracking starts at page load, and the defaults
// that apply to everyone (listed, never reported).

import { describe, expect, it, vi } from "vitest";
import { summarizeVendors } from "../../src/report/assemble.ts";
import { renderPrettyInventory } from "../../src/report/pretty.ts";
import type { ResolvedInit } from "../../src/types.ts";
import { kbOf, option, vendor } from "../effective/fakes.ts";
import { sampleInit, sampleInventory } from "./reports.ts";

vi.mock("../../src/kb/lookup.ts", async (orig) => (await import("../effective/mocks.ts")).lookupMock(orig));

const kb = kbOf({ ...vendor({ options: [option("rate", "replay.enabled")] }), vendor: "sentry" });

describe("the vendor header", () => {
  it("summarizes the inits of a vendor", () => {
    const a = sampleInit();
    const b: ResolvedInit = { ...sampleInit(), site: { ...sampleInit().site, id: "sentry:src/server.ts:3:1" }, enablement: { sdk: "enabled", replay: "impossible", startsAtLoad: null, provenance: [] }, destination: { kind: "unknown", region: "unknown", host: null } };
    const [s] = summarizeVendors([b, a], kb);
    expect(s).toEqual({
      vendor: "sentry",
      judged: true,
      packages: [a.version],
      initSites: ["sentry:src/monitoring.ts:10:1", "sentry:src/server.ts:3:1"],
      replay: "possible",
      destinations: [{ kind: "unknown", region: "unknown", host: null }, { kind: "vendor-cloud", region: "EU", host: "o1.ingest.de.sentry.io" }],
      startsAtLoad: true,
      listedDefaults: ["IP addresses are collected [depends on dashboard]"],
    });
  });

  it("a vendor without replay options says replay is not offered", () => {
    const noReplay = kbOf({ ...vendor({ options: [] }), vendor: "sentry" });
    expect(summarizeVendors([sampleInit()], noReplay)[0]?.replay).toBe("none");
  });

  it("a vendor used only through a provider with no init found: listed as used, with no init", () => {
    const at = { file: "src/providers.tsx", startLine: 5, startColumn: 10, endLine: 5, endColumn: 40 };
    const [s] = summarizeVendors([], kb, new Map([["sentry", [at, at]]]));
    expect(s).toEqual({ vendor: "sentry", judged: true, packages: [], initSites: [], replay: "unknown", destinations: [], startsAtLoad: null, listedDefaults: [], usedWithoutInit: [at] });
  });

  it("prints every part on the vendor's lines", () => {
    const out = renderPrettyInventory(sampleInventory(), { color: false, elapsedMs: null });
    const [line1, line2, line3, line4] = out.split("\n").slice(2, 6);
    expect(line1).toBe("Sentry  @sentry/react 10.78.0 (package-lock.json) · set up at src/monitoring.ts:10");
    expect(line2).toBe("  replay: on · sends to: Sentry cloud (region: EU)");
    expect(line3).toBe("  starts as soon as its code runs");
    expect(line4).toBe("  where the code leaves the default: IP addresses are collected [depends on dashboard]");
  });
});
