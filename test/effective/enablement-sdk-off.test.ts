// SDK-wide off switches. A literal off value switches the SDK off and every
// concern but key.embedded is "not sent"; an expression is a condition, never a switch; the
// exceptions (a Spotlight-like integration, an opt-in call, an option that keeps capturing) hold;
// an unverified switch is never applied. A switch that holds never removes a finding or makes a
// concern protected: findings stay, at most "unresolved", with the switch as evidence.

import { describe, expect, it, vi } from "vitest";
import { computeEffective, computeEnablement } from "../../src/effective/effective.ts";
import { buildFindings } from "../../src/report/assemble.ts";
import type { InitSite, KbOption, KbSdkGate, ResolvedInit, RuleHit } from "../../src/types.ts";
import { config, frameworkRow, kbDefault, kbOf, later, loc, lookupKey, option, site, v, vendor } from "./fakes.ts";

vi.mock("../../src/kb/lookup.ts", async (orig) => (await import("./mocks.ts")).lookupMock(orig));
vi.mock("../../src/version/semver.ts", async (orig) => (await import("./mocks.ts")).semverMock(orig));

// The knowledge base's machine form of the switches (kb sdkGates).
const gate = (id: string, target: KbSdkGate["target"], g: Partial<KbSdkGate>): KbSdkGate => ({
  id,
  scope: "sdk",
  target,
  when: [],
  versions: ">=0.0.0",
  status: "verified-code",
  evidence: [],
  ...g,
});
const on = (option: string) => ({ shapeIds: ["acme-init"], option });

const opts: KbOption[] = [
  option("enabled", "consent.startup", { risky: [{ op: "equals", value: true }], defaults: [kbDefault("*", true)] }),
  option("dsn", "key.embedded", { risky: [{ op: "non-empty" }] }),
  option("optOut", "storage.persistence", { risky: [{ op: "equals", value: false }], defaults: [kbDefault("*", false)] }),
  option("cookieless", "storage.persistence", { risky: [{ op: "unset" }] }),
  option("draftSwitch", "pii.ip", { risky: [{ op: "equals", value: true }] }),
  option("ip", "pii.ip", { risky: [{ op: "equals", value: true }], defaults: [kbDefault("*", true)] }),
];
const sdkGates: KbSdkGate[] = [
  gate("enabled-false", on("enabled"), { when: [{ op: "equals", value: false }], liftedBy: [{ integrationPrefix: "spotlight" }] }),
  gate("dsn-empty", on("dsn"), { when: [{ op: "equals", value: "" }] }),
  gate("dsn-absent-browser", on("dsn"), { when: [{ op: "unset" }], onlyPackages: ["@acme/browser"] }),
  gate("dsn-absent-client-init", on("dsn"), { when: [{ op: "unset" }], onlyPackages: ["@acme/framework"], onlyClientInitFiles: true }),
  gate("empty-key", { shapeIds: ["acme-init"], argument: "key" }, { when: [{ op: "equals", value: "" }], versions: ">=1.5.0" }),
  gate("opt-out", on("optOut"), { when: [{ op: "equals", value: true }], liftedBy: [{ laterCall: "opt_in" }, { option: "cookieless", predicate: { op: "present" } }] }),
  gate("draft", on("draftSwitch"), { when: [{ op: "equals", value: true }], status: "unverified" }),
];
const kb = kbOf({ ...vendor({ options: opts, frameworkInitFiles: [frameworkRow("next", ["instrumentation-client.{ts,js}", "src/instrumentation-client.{ts,js}"], { side: "client", loadedBy: "framework" })] }), sdkGates });
const withDsn = (props: Record<string, ReturnType<typeof v.lit>>) => v.obj({ dsn: v.lit("https://k@ingest.example.test/1", 11), ...props });

function enablement(s: InitSite, version: string | null = "2.0.0", called: ReadonlySet<string> = new Set()) {
  return computeEnablement(s, lookupKey(version), kb, config(), called);
}

describe("switches that turn the whole SDK off", () => {
  it("a literal `enabled: false` makes the SDK appear off; every concern keeps its own state, capped, with the switch as evidence", () => {
    const s = site({ config: withDsn({ enabled: v.lit(false, 12) }) });
    const e = enablement(s);
    expect([e.sdk, e.replay, e.startsAtLoad]).toEqual(["disabled", "impossible", null]);
    const evidence = { kind: "code", optionId: "enabled", location: v.lit(false, 12).origin.at, via: [] };
    expect(e.provenance).toEqual([evidence]);
    const list = computeEffective(s, lookupKey(), kb, config(), e);
    const plain = site({ config: withDsn({}) });
    const base = computeEffective(plain, lookupKey(), kb, config(), enablement(plain));
    const pii = list.find((x) => x.concern === "pii.ip");
    expect([pii?.state, pii?.certainty]).toEqual(["exposed", "unresolved"]);
    for (const x of list) {
      const b = base.find((y) => y.concern === x.concern);
      if (x.concern === "consent.startup") continue; // the switch is this concern's own option
      expect([x.concern, x.state]).toEqual([x.concern, b?.state]);
      if (x.concern !== "key.embedded" && x.state !== "protected") {
        expect([x.concern, x.certainty]).toEqual([x.concern, "unresolved"]);
        expect(x.provenance).toContainEqual(evidence);
      }
    }
  });

  it("an expression for `enabled` is a condition, not a switch", () => {
    expect(enablement(site({ config: withDsn({ enabled: v.env("ON", 12) as never }) })).sdk).toBe("conditional");
    expect(enablement(site({ config: withDsn({ enabled: v.oneOf([v.lit(false, 12), v.lit(true, 12)]) as never }) })).sdk).toBe("conditional");
  });

  it("a Spotlight-like integration keeps the SDK running", () => {
    const spotlight = v.call({ module: "@acme/browser", path: ["spotlightBrowserIntegration"] }, [], 13);
    expect(enablement(site({ config: withDsn({ enabled: v.lit(false, 12) }), integrations: [spotlight] })).sdk).toBe("enabled");
  });

  it("an empty DSN switches the SDK off in every package", () => {
    expect(enablement(site({ package: "@acme/framework", config: v.obj({ dsn: v.lit("", 11) }) })).sdk).toBe("disabled");
  });

  it("no DSN switches off a browser package, and a framework package only in a client init file; elsewhere it is a condition", () => {
    expect(enablement(site({ package: "@acme/browser", config: v.obj({}) })).sdk).toBe("disabled");
    // A server init of a framework package reads its key from the environment: shown as a condition.
    expect(enablement(site({ package: "@acme/framework", config: v.obj({}), location: loc(3, 1, "sentry.server.config.ts") })).sdk).toBe("conditional");
    expect(enablement(site({ package: "@acme/server", config: v.obj({}) })).sdk).toBe("conditional");
    expect(enablement(site({ package: "@acme/framework", config: v.obj({}), location: loc(3, 1, "src/instrumentation-client.ts") })).sdk).toBe("disabled");
  });

  it("a DSN from the environment is a condition", () => {
    expect(enablement(site({ config: v.obj({ dsn: v.env("ACME_DSN", 11) }) })).sdk).toBe("conditional");
  });

  it("an empty key switches off only in the versions the knowledge base names; outside them, or with no version, it is unknown", () => {
    const s = site({ key: v.lit("", 10), config: withDsn({}) });
    expect(enablement(s, "2.0.0").sdk).toBe("disabled");
    expect(enablement(s, "1.0.0").sdk).toBe("unknown");
    expect(enablement(s, null).sdk).toBe("unknown");
    // A key that is not empty is no switch, whatever the version.
    expect(enablement(site({ key: v.lit("k", 10), config: withDsn({}) }), "1.0.0").sdk).toBe("enabled");
  });

  it("an opt-out by default switches off unless an opt-in call or the keep-capturing option is in the code", () => {
    expect(enablement(site({ config: withDsn({ optOut: v.lit(true, 14) }) })).sdk).toBe("disabled");
    expect(enablement(site({ config: withDsn({ optOut: v.lit(true, 14) }), laterCalls: [later("opt_in", [], 40)] })).sdk).toBe("enabled");
    expect(enablement(site({ config: withDsn({ optOut: v.lit(true, 14), cookieless: v.lit("always", 15) }) })).sdk).toBe("enabled");
  });

  it("an opt-in call that is not tied to the init (an accessor) makes the opt-out unknown, never a switch (closed world)", () => {
    expect(enablement(site({ config: withDsn({ optOut: v.lit(true, 14) }) }), "2.0.0", new Set(["opt_in"])).sdk).toBe("unknown");
  });

  it("an unverified switch is never applied: written, it makes the SDK unknown, never off and never on", () => {
    const s = site({ config: withDsn({ draftSwitch: v.lit(true, 16) }) });
    const e = enablement(s);
    expect(e.sdk).toBe("unknown");
    const list = computeEffective(s, lookupKey(), kb, config(), e);
    expect(list.filter((x) => x.concern !== "key.embedded" && x.state !== "protected" && x.certainty !== "unresolved")).toEqual([]);
    expect(enablement(site({ config: withDsn({ draftSwitch: v.lit(false, 16) }) })).sdk).toBe("enabled");
  });

  it("findings on an SDK that appears off are kept at 'unresolved' with the gate; SH-003 stays as read", () => {
    const s = site({ config: withDsn({ enabled: v.lit(false, 12) }) });
    const e = enablement(s);
    const init: ResolvedInit = { site: s, version: null, key: lookupKey(), reachability: { status: "reached", entry: null, chain: [], reason: null }, enablement: e, destination: { kind: "unknown", region: "unknown", host: null }, effective: [] };
    const hit = (ruleId: RuleHit["ruleId"], concern: RuleHit["concern"]): RuleHit => ({ ruleId, initId: s.id, vendor: s.vendor, concern, severity: "error", certainty: "code", location: loc(11), effective: null, message: { facts: [], inferences: [] } });
    const fs = { root: "/", readText: () => "", readBytes: () => null, exists: () => false, refusal: () => null };
    const out = buildFindings({ hits: [hit("SH-003", "key.embedded"), hit("ER-001", "pii.defaults")], inits: [init], facts: [], fs, kb, config: config(), experimental: false });
    expect(out.map((f) => [f.ruleId, f.certainty, f.gate?.state ?? null, f.severity])).toEqual([
      ["ER-001", "unresolved", "sdk-appears-off", "error"],
      ["SH-003", "code", null, "error"],
    ]);
  });
});
