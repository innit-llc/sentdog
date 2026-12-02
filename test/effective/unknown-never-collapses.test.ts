// One class, tested in one place: a conclusion is never reported at high certainty without positive
// evidence for it. Every off switch and every "recording cannot happen" has three answers (holds /
// does not hold / unknown), and "unknown" never collapses to either side. Run against the knowledge
// base of the build, so a new switch row is covered on arrival.

import { describe, expect, it } from "vitest";
import { computeEffective, computeEnablement } from "../../src/effective/effective.ts";
import { loadKnowledgeBase } from "../../src/kb/load.ts";
import { compareVersions, parseVersion, satisfies } from "../../src/version/semver.ts";
import type { EffectiveSetting, Enablement, InitSite, KbLookupKey, KbSdkGate, KbVendor, KnowledgeBase, PackageVersion, ResolvedValue, VendorId } from "../../src/types.ts";
import { config, loc, site, v } from "./fakes.ts";

const kb = loadKnowledgeBase();
const vendorOf = (id: string): KbVendor => kb.vendors.find((x) => x.vendor === id) as KbVendor;
const HIGH = new Set(["code", "sdk-default"]);

function pv(pkg: string, version: string | null): PackageVersion | null {
  return version === null ? null : { package: pkg, version, range: version, source: { kind: "lockfile", file: "package-lock.json", manager: "npm", formatVersion: "3", line: 1 } };
}

function key(vendor: string, pkg: string, version: string | null): KbLookupKey {
  return { vendor: vendor as VendorId, defaultsPackage: pkg, version: pv(pkg, version), delivery: "npm", defaultsDate: null, initVersion: pv(pkg, version) };
}

function run(s: InitSite, k: KbLookupKey, called: ReadonlySet<string> = new Set(), base: KnowledgeBase = kb): { e: Enablement; list: EffectiveSetting[] } {
  const e = computeEnablement(s, k, base, config(), called);
  return { e, list: computeEffective(s, k, base, config(), e, called) };
}

/** The built knowledge base without one off switch (to show what the switch itself decides). */
const without = (gate: KbSdkGate): KnowledgeBase => ({ ...kb, vendors: kb.vendors.map((x) => ({ ...x, sdkGates: (x.sdkGates ?? []).filter((g) => g !== gate) })) });

/** Concerns other than key.embedded that are shown as sent (or dashboard-decided) at a CI-failing certainty. */
function confident(list: readonly EffectiveSetting[]): string[] {
  return list.filter((x) => x.concern !== "key.embedded" && x.state !== "protected" && HIGH.has(x.certainty)).map((x) => `${x.concern}:${x.state}:${x.certainty}`);
}

const DSN = "https://k@o1.ingest.example.test/1";
const sentryCall = (name: string, args: ResolvedValue[], line: number) => v.call({ module: "@sentry/browser", path: [name] }, args, line);
const sentry = (over: Partial<InitSite>) => site({ vendor: "sentry" as VendorId, shapeId: "sentry-init", package: "@sentry/browser", location: loc(3, 1, "src/main.ts"), ...over });

// An off switch has the version-range class's same-major rule
// (a literal switch on a newer release of a checked major holds); another major, a version below the
// range and an unknown version stay "unknown". Either way nothing is "on at code".
describe("an off switch past the last checked major or below its range is unknown, never 'on at code'", () => {
  const off = sentry({
    config: v.obj({ dsn: v.lit("", 4), replaysSessionSampleRate: v.lit(1, 5), integrations: v.arr([sentryCall("replayIntegration", [v.obj({ maskAllText: v.lit(false, 6) })], 6)], 6) }),
    integrations: [sentryCall("replayIntegration", [v.obj({ maskAllText: v.lit(false, 6) })], 6)],
  });

  it("empty DSN: in range and on a newer release of the same major off; the next major, below the range and no version: unknown", () => {
    for (const version of ["10.78.0", "11.17.1", "11.18.0"]) expect([version, run(off, key("sentry", "@sentry/browser", version)).e.sdk]).toEqual([version, "disabled"]);
    // A pre-release is no release of the major (npm's rule): it stays outside.
    expect(run(off, key("sentry", "@sentry/browser", "11.18.0-beta.1")).e.sdk).toBe("unknown");
    for (const version of ["12.0.0", "7.0.0", null]) {
      const { e, list } = run(off, key("sentry", "@sentry/browser", version));
      expect([version, e.sdk]).toEqual([version, "unknown"]);
      expect(e.replay).not.toBe("possible");
      expect(confident(list)).toEqual([]);
      expect(list.find((x) => x.concern === "replay.text")?.certainty).toBe("unresolved");
    }
  });

  it("`enabled: false` on a newer release of the same major is off, on the next major unknown; Spotlight still lifts it (a verified lift is not unknown)", () => {
    const s = sentry({ config: v.obj({ dsn: v.lit(DSN, 4), enabled: v.lit(false, 5), replaysSessionSampleRate: v.lit(1, 6) }) });
    expect(run(s, key("sentry", "@sentry/browser", "11.17.0")).e.sdk).toBe("disabled");
    expect(run(s, key("sentry", "@sentry/browser", "11.18.0")).e.sdk).toBe("disabled");
    expect(run(s, key("sentry", "@sentry/browser", "12.0.0")).e.sdk).toBe("unknown");
    // v9 sits in the second row's range: the first row (v7) says nothing about it.
    const spot = sentry({ config: v.obj({ dsn: v.lit(DSN, 4), enabled: v.lit(false, 5) }), integrations: [sentryCall("spotlightBrowserIntegration", [], 7)] });
    expect(run(spot, key("sentry", "@sentry/browser", "9.0.0")).e.sdk).toBe("enabled");
  });

  it("PostHog: an empty token and opt-out by default hold in range and at 1.455.0 (same major); at 2.0.0 and with no version they are unknown", () => {
    const ph = (k: ResolvedValue, cfg: Record<string, ResolvedValue>) =>
      site({ vendor: "posthog" as VendorId, shapeId: "posthog-init", package: "posthog-js", key: k, config: v.obj(cfg), location: loc(2, 1, "src/analytics.ts") });
    const empty = ph(v.lit("", 2), { api_host: v.lit("https://eu.i.posthog.com", 2) });
    const optOut = ph(v.lit("phc_x", 2), { opt_out_capturing_by_default: v.lit(true, 3) });
    for (const s of [empty, optOut]) {
      expect(run(s, key("posthog", "posthog-js", "1.454.5")).e.sdk).toBe("disabled");
      expect(run(s, key("posthog", "posthog-js", "1.455.0")).e.sdk).toBe("disabled");
      for (const version of ["2.0.0", null]) {
        const { e, list } = run(s, key("posthog", "posthog-js", version));
        expect([version, e.sdk]).toEqual([version, "unknown"]);
        expect(confident(list)).toEqual([]);
      }
    }
  });

  it("@posthog/react's provider gate compares the provider package's own version, not posthog-js's", () => {
    const provider = site({ vendor: "posthog" as VendorId, shapeId: "posthog-react-provider-apikey", package: "@posthog/react", key: v.lit("", 5), config: v.obj({}), location: loc(5, 1, "src/App.tsx") });
    const k = (react: string): KbLookupKey => ({ ...key("posthog", "posthog-js", "1.454.5"), initVersion: pv("@posthog/react", react) });
    expect(run(provider, k("1.11.3")).e.sdk).toBe("disabled");
    expect(run(provider, k("1.12.0")).e.sdk).toBe("disabled");
    expect(run(provider, k("2.0.0")).e.sdk).toBe("unknown");
  });

  it("no DSN in a server init of a framework package is a condition, not 'on' and not 'off'", () => {
    const server = sentry({ package: "@sentry/nextjs", config: v.obj({ tracesSampleRate: v.lit(1, 4) }), location: loc(3, 1, "sentry.server.config.ts") });
    expect(run(server, key("sentry", "@sentry/nextjs", "11.17.0")).e.sdk).toBe("conditional");
  });

  it("a written switch on a kind of init it was not checked for (CDN, Loader Script, HTML snippet) is unknown", () => {
    const cdn = sentry({ shapeId: "sentry-cdn-bundle", package: null, delivery: "cdn-versioned", config: v.obj({ dsn: v.lit(DSN, 4), enabled: v.lit(false, 5), replaysSessionSampleRate: v.lit(1, 6) }) });
    expect(run(cdn, key("sentry", "@sentry/browser", "10.1.0")).e.sdk).toBe("unknown");
    const loader = sentry({ shapeId: "sentry-loader-script", package: null, delivery: "loader-script", config: v.obj({ replaysSessionSampleRate: v.lit(0.2, 4) }) });
    // No DSN in the Loader Script's init is no switch: its key is in the script URL.
    expect(run(loader, key("sentry", "@sentry/browser", null)).e.sdk).toBe("enabled");
    const snippet = site({ vendor: "posthog" as VendorId, shapeId: "posthog-html-snippet", package: null, delivery: "snippet", key: v.lit("", 2), config: v.obj({}) });
    expect(run(snippet, key("posthog", "posthog-js", null)).e.sdk).toBe("unknown");
  });
});

describe("B2: a recorder that may be added outside the init keeps 'recording impossible' unknown", () => {
  const init = sentry({
    config: v.obj({ dsn: v.lit(DSN, 4), replaysSessionSampleRate: v.lit(1, 5), integrations: v.arr([sentryCall("browserTracingIntegration", [], 6)], 6) }),
    integrations: [sentryCall("browserTracingIntegration", [], 6)],
  });
  const k = key("sentry", "@sentry/browser", "11.17.0");

  it("the literal list proves the recorder absent only when nothing can add one", () => {
    // browserTracingIntegration is not named by the knowledge base: closed world, the list proves nothing.
    expect(run(init, k).e.replay).toBe("unknown");
    const named = sentry({
      config: v.obj({ dsn: v.lit(DSN, 4), replaysSessionSampleRate: v.lit(1, 5), integrations: v.arr([sentryCall("feedbackIntegration", [], 6)], 6) }),
      integrations: [sentryCall("feedbackIntegration", [], 6)],
    });
    expect(run(named, k).e.replay).toBe("impossible");
    for (const called of [["addIntegration", "replayIntegration"], ["addIntegration"], ["lazyLoadIntegration"], ["replayIntegration"], ["Replay"]]) {
      const { e, list } = run(named, k, new Set(called));
      expect([called, e.replay]).toEqual([called, "unknown"]);
      expect(confident(list).filter((c) => c.startsWith("replay."))).toEqual([]);
      expect(list.find((x) => x.concern === "replay.enabled")?.certainty).toBe("unresolved");
    }
  });

  it("a standalone integration site never decides replay or the SDK from its own missing parts", () => {
    const standalone = sentry({ shapeId: "sentry-replay-integration", config: v.obj({ maskAllText: v.lit(false, 8) }), location: loc(8, 1, "src/late.ts") });
    const { e, list } = run(standalone, k, new Set(["addIntegration", "replayIntegration"]));
    expect([e.sdk, e.replay]).toEqual(["unknown", "unknown"]);
    expect(confident(list)).toEqual([]);
    const text = list.find((x) => x.concern === "replay.text");
    expect([text?.state, text?.certainty]).toEqual(["exposed", "unresolved"]);
    const v7 = sentry({ shapeId: "sentry-replay-class-v7", config: v.obj({ maskAllText: v.lit(false, 8) }), location: loc(8, 1, "src/late.ts") });
    expect(run(v7, key("sentry", "@sentry/browser", "7.60.0")).e.replay).toBe("unknown");
  });
});

// Property over the gate table: for every off switch of the build, written on its own kind of init,
// the last checked version itself and a newer release of its major give the switch's verified answer;
// a version outside every row of the same switch otherwise (the next major, below every range, no
// version) gives "unknown" and nothing at a CI-failing certainty.

function bounds(range: string): { upper: string | null; lower: string | null } {
  let upper: string | null = null;
  let lower: string | null = null;
  for (const m of range.matchAll(/(<=|<|>=|>|=)?(\d+\.\d+\.\d+)/g)) {
    const op = m[1] ?? "=";
    const ver = m[2] as string;
    if (op === "<=" || op === "=" || op === "<") upper = upper === null || compareVersions(ver, upper) > 0 ? ver : upper;
    if (op === ">=" || op === "=" || op === ">") lower = lower === null || compareVersions(ver, lower) < 0 ? ver : lower;
  }
  return { upper, lower };
}

const bump = (ver: string, part: "patch" | "major"): string => {
  const p = parseVersion(ver);
  if (p === null) throw new Error(ver);
  return part === "patch" ? `${p.major}.${p.minor}.${p.patch + 1}` : `${p.major + 1}.0.0`;
};

function writtenValue(gate: KbSdkGate): ResolvedValue | undefined | "absent" {
  const p = gate.when[0];
  if (p === undefined) return undefined;
  if (p.op === "unset") return "absent";
  if (p.op === "equals" && (typeof p.value === "string" || typeof p.value === "boolean" || typeof p.value === "number")) return v.lit(p.value, 4);
  return undefined;
}

function siteFor(vendor: KbVendor, gate: KbSdkGate): InitSite | null {
  const shapeId = gate.target.shapeIds[0] as string;
  const value = writtenValue(gate);
  if (value === undefined) return null;
  const pkg = gate.onlyPackages?.[0] ?? (vendor.vendor === "sentry" ? "@sentry/browser" : vendor.vendor === "posthog" ? "posthog-js" : (vendor.initShapes.find((x) => x.id === shapeId)?.importFrom[0] ?? ""));
  const clientRow = (vendor.frameworkInitFiles ?? []).find((r) => r.side === "client" && r.status !== "unverified");
  const file = gate.onlyClientInitFiles === true && clientRow !== undefined ? (clientRow.files[0] as string).replace(/\{([^,}]+)[^}]*\}/, "$1") : "src/main.ts";
  const props: Record<string, ResolvedValue> = {};
  let k: ResolvedValue | null = shapeId.startsWith("posthog") ? v.lit("phc_key", 2) : null;
  if (vendor.vendor === "sentry") props["dsn"] = v.lit(DSN, 3);
  if ("argument" in gate.target) k = value === "absent" ? null : value;
  else {
    const optionId = gate.target.option;
    const option = vendor.options.find((o) => o.id === optionId);
    const loc0 = option?.locate?.find((l) => l.in === "init-config" && l.shapeId === shapeId);
    if (loc0 === undefined || loc0.in !== "init-config") {
      // A switch on a later call (the call absent holds): nothing is written in the config.
      if (value !== "absent" || !(option?.locate ?? []).some((l) => l.in === "later-call")) return null;
    } else {
      const prop = loc0.property.join(".");
      if (value === "absent") delete props[prop];
      else props[prop] = value;
    }
  }
  return site({ vendor: vendor.vendor, shapeId, package: pkg, key: k, config: v.obj(props), location: loc(2, 1, file) });
}

describe("property: no off switch maps 'unknown' to a definite answer", () => {
  // A condition-only row never holds, so it has no definite answer to collapse to (closed-world.test.ts).
  const cases = kb.vendors.flatMap((vendor) => (vendor.sdkGates ?? []).filter((g) => g.status !== "unverified" && g.condition === undefined).map((gate) => ({ vendor, gate })));

  it("the table is not empty", () => expect(cases.length).toBeGreaterThan(5));

  for (const { vendor, gate } of cases) {
    it(`${gate.id}`, () => {
      const s = siteFor(vendor, gate);
      if (s === null) throw new Error(`no synthetic init for ${gate.id}: extend siteFor`);
      const pkg = s.package as string;
      const family = (vendor.sdkGates ?? []).filter((g) => JSON.stringify([g.scope, g.target, g.when, g.onlyPackages ?? null]) === JSON.stringify([gate.scope, gate.target, gate.when, gate.onlyPackages ?? null]));
      const all = family.map((g) => bounds(g.versions));
      const upper = all.map((b) => b.upper).filter((x): x is string => x !== null).sort(compareVersions).pop();
      const outside = [upper === undefined ? null : bump(upper, "major"), "0.0.1", null];
      const { upper: own } = bounds(gate.versions);
      const off = gate.scope === "sdk" ? "disabled" : "impossible";
      if (own !== null && satisfies(own, gate.versions) === true) {
        const { e } = run(s, key(vendor.vendor, pkg, own));
        expect([gate.id, gate.scope === "sdk" ? e.sdk : e.replay]).toEqual([gate.id, off]);
      }
      // Same major, newer than the highest version a row of the switch includes: the switch holds.
      if (upper !== undefined && family.some((g) => satisfies(upper, g.versions) === true)) {
        const newer = bump(upper, "patch");
        const { e } = run(s, key(vendor.vendor, pkg, newer));
        expect([gate.id, newer, gate.scope === "sdk" ? e.sdk : e.replay]).toEqual([gate.id, newer, off]);
      }
      for (const version of outside) {
        if (version !== null && family.some((g) => satisfies(version, g.versions) === true)) continue;
        // A switch the SDK removed after its versions decides nothing on a newer known version: the
        // init reads as it would without the switch row.
        const { lower } = bounds(gate.versions);
        if (gate.removedAfter === true && version !== null && lower !== null && compareVersions(version, lower) > 0) {
          const k = key(vendor.vendor, pkg, version);
          expect([gate.id, version, run(s, k)]).toEqual([gate.id, version, run(s, k, new Set(), without(gate))]);
          continue;
        }
        const { e, list } = run(s, key(vendor.vendor, pkg, version));
        expect([gate.id, version, gate.scope === "sdk" ? e.sdk : e.replay]).toEqual([gate.id, version, "unknown"]);
        const scope = gate.scope === "sdk" ? list : list.filter((x) => x.concern.startsWith("replay."));
        expect([gate.id, version, confident(scope)]).toEqual([gate.id, version, []]);
      }
    });
  }
});

describe("tests that pin behaviour an earlier review found unproven", () => {
  it("a server init file named by a frameworkInitFiles row never counts as a client init file", () => {
    // @sentry/nuxt is in the client-init switch's packages; sentry.server.config.ts is a side "server" row.
    const server = sentry({ package: "@sentry/nuxt", config: v.obj({ tracesSampleRate: v.lit(1, 4) }), location: loc(3, 1, "sentry.server.config.ts") });
    expect(run(server, key("sentry", "@sentry/nuxt", "11.17.0")).e.sdk).toBe("conditional");
    const client = sentry({ package: "@sentry/nuxt", config: v.obj({ tracesSampleRate: v.lit(1, 4) }), location: loc(3, 1, "sentry.client.config.ts") });
    expect(run(client, key("sentry", "@sentry/nuxt", "11.17.0")).e.sdk).toBe("disabled");
  });

  it("`enabled: false` followed by an unknown spread stays a condition, never a switch", () => {
    const s = sentry({ config: v.obj({ dsn: v.lit(DSN, 4), enabled: v.lit(false, 5) }, 4, [v.unknown("...rest", 6)]) });
    expect(run(s, key("sentry", "@sentry/browser", "11.17.0")).e.sdk).toBe("conditional");
    // The same for an empty DSN, a switch nothing lifts: the spread may set another DSN.
    const dsn = sentry({ config: v.obj({ dsn: v.lit("", 4), replaysSessionSampleRate: v.lit(1, 5) }, 4, [v.unknown("...rest", 6)]) });
    expect(run(dsn, key("sentry", "@sentry/browser", "11.17.0")).e.sdk).toBe("conditional");
  });
});
