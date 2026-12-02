// Synthetic reports, written from scratch, for the CLI and renderer tests, and an in-process CliIo.

import type { FloorLoss } from "../../src/floor/floor.ts";
import type { CliIo } from "../../src/cli/main.ts";
import { TOOL_NAME } from "../../src/name.ts";
import type { EffectiveSetting, Finding, InventoryReport, ResolvedInit, ScanReport } from "../../src/types.ts";
import { tempDir } from "../harness/tree.ts";
import { loc, v } from "../effective/fakes.ts";

const setting = (over: Partial<EffectiveSetting> & Pick<EffectiveSetting, "concern">): EffectiveSetting => ({
  state: "unknown",
  decidedBy: { rule: "code-only", winner: "none" },
  certainty: "unresolved",
  provenance: [],
  options: [],
  ...over,
});

export function sampleInit(): ResolvedInit {
  const location = loc(10, 1, "src/monitoring.ts");
  return {
    site: { id: "sentry:src/monitoring.ts:10:1", vendor: "sentry", shapeId: "sentry-init", package: "@sentry/react", delivery: "npm", scriptUrl: null, location, config: v.obj({}), key: null, integrations: [], laterCalls: [], conditions: [], inString: false },
    version: { package: "@sentry/react", version: "10.78.0", range: "^10.0.0", source: { kind: "lockfile", file: "package-lock.json", manager: "npm", formatVersion: "3", line: 40 } },
    key: { vendor: "sentry", defaultsPackage: "@sentry/react", version: null, delivery: "npm", defaultsDate: null },
    reachability: { status: "reached", entry: { file: "src/index.tsx", kind: "package-main", declaredIn: "package.json" }, chain: ["src/index.tsx", "src/monitoring.ts"], reason: null },
    enablement: { sdk: "enabled", replay: "possible", startsAtLoad: true, provenance: [] },
    destination: { kind: "vendor-cloud", region: "EU", host: "o1.ingest.de.sentry.io" },
    effective: [
      setting({ concern: "replay.enabled", state: "exposed", certainty: "code", decidedBy: { rule: "code-only", winner: "code" }, options: ["init.replaysSessionSampleRate"], provenance: [{ kind: "code", optionId: "init.replaysSessionSampleRate", location: loc(14, 5, "src/monitoring.ts"), via: [] }] }),
      setting({ concern: "replay.text", state: "exposed", certainty: "code", decidedBy: { rule: "code-only", winner: "code" }, options: ["replay.maskAllText"], provenance: [{ kind: "code", optionId: "replay.maskAllText", location: loc(16, 7, "src/monitoring.ts"), via: [] }] }),
      setting({ concern: "replay.inputs", state: "protected", certainty: "sdk-default", decidedBy: { rule: "code-only", winner: "sdk-default" }, options: ["replay.maskAllInputs"], provenance: [{ kind: "kb-default", vendor: "sentry", optionId: "replay.maskAllInputs", matched: ">=8.0.0", status: "verified-code", checked: "2026-11-25", value: true }] }),
      setting({ concern: "pii.ip", state: "dashboard-dependent", certainty: "dashboard", decidedBy: { rule: "dashboard-only", winner: "dashboard" }, options: ["dashboard.ip"], provenance: [{ kind: "dashboard", vendor: "sentry", optionId: "dashboard.ip" }] }),
      setting({ concern: "replay.canvas" }),
    ],
  };
}

export function sampleInventory(): InventoryReport {
  return {
    tool: { name: TOOL_NAME, version: "1.0.0", kbChecked: "2026-11-25" },
    files: { listed: 1284, read: 37 },
    vendors: [
      {
        vendor: "sentry",
        judged: true,
        packages: [sampleInit().version as NonNullable<ResolvedInit["version"]>],
        initSites: ["sentry:src/monitoring.ts:10:1"],
        replay: "possible",
        destinations: [{ kind: "vendor-cloud", region: "EU", host: "o1.ingest.de.sentry.io" }],
        startsAtLoad: true,
        listedDefaults: ["IP addresses are collected [depends on dashboard]"],
      },
    ],
    inits: [sampleInit()],
    filesNotRead: [{ file: "src/legacy/widget.js", reason: "syntax-error", detail: "syntax error at 12:7", line: 12, column: 7 }],
    notVisibleFromCode: [{ vendor: "sentry", items: ["Server-side data scrubbing settings", "Whether a relay forwards the data"] }],
    outboundSends: [],
  };
}

export function finding(over: Partial<Finding> = {}): Finding {
  return {
    ruleId: "SR-001",
    title: "Session replay records page text unmasked",
    severity: "error",
    certainty: "code",
    vendor: "sentry",
    concern: "replay.text",
    sdk: { package: "@sentry/react", version: "10.78.0", versionSource: null },
    location: loc(16, 7, "src/monitoring.ts"),
    evidence: "maskAllText: false,",
    effective: null,
    enablement: null,
    gate: null,
    conditions: [],
    reachability: { status: "reached", entry: null, chain: [], reason: null },
    fingerprint: "fp_0123456789abcdef",
    message: { facts: ["maskAllText is false at src/monitoring.ts:16"], inferences: [{ text: "Recording happens only if the project's replay toggle is on", certainty: "dashboard" }] },
    remediation: "Remove the option, or unmask only reviewed elements.",
    edit: null,
    docs: [],
    destination: { kind: "vendor-cloud", region: "EU", host: "o1.ingest.de.sentry.io" },
    status: "new",
    suppression: null,
    ...over,
  };
}

export function sampleScan(findings: Finding[] = [finding()]): ScanReport {
  const inv = sampleInventory();
  return {
    tool: inv.tool,
    files: inv.files,
    vendors: inv.vendors,
    findings,
    filesNotRead: inv.filesNotRead,
    notVisibleFromCode: inv.notVisibleFromCode,
    suppressed: { count: 0, invalid: [] },
    outboundSends: [],
  };
}

export type FakeIo = CliIo & { out: string; err: string; written: { path: string; text: string }[] };

export function fakeIo(overrides: Partial<CliIo> = {}): FakeIo {
  const io: FakeIo = {
    out: "",
    err: "",
    written: [],
    stdout(t: string) {
      io.out += t;
    },
    stderr(t: string) {
      io.err += t;
    },
    cwd: tempDir("cli-e"),
    env: {},
    stdoutIsTTY: false,
    stderrIsTTY: false,
    writeFile(p: string, text: string) {
      io.written.push({ path: p, text });
    },
    now: (() => {
      let t = 0;
      return () => (t += 1234);
    })(),
    ...overrides,
  };
  return io;
}

/** What the mocked pipeline returns; tests set it before calling main. */
export const current: { scan: ScanReport; inventory: InventoryReport; error: Error | null; floorLosses: readonly FloorLoss[] } = {
  scan: sampleScan(),
  inventory: sampleInventory(),
  error: null,
  floorLosses: [],
};

export async function pipelineMock(): Promise<object> {
  return {
    runScan: () => {
      if (current.error !== null) throw current.error;
      return current.scan;
    },
    runScanChecked: () => {
      if (current.error !== null) throw current.error;
      return { report: current.scan, floorLosses: current.floorLosses };
    },
    runInventory: () => {
      if (current.error !== null) throw current.error;
      return { report: current.inventory, floorLosses: current.floorLosses };
    },
  };
}
