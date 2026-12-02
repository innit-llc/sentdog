// The closed-world rule, tested in one place: a conclusion drawn from the ABSENCE of something (no
// start call, no recorder in the integration list, nothing that lifts an off switch, an option not
// set) is allowed only when every element of the examined set was recognised. One element the scan
// cannot recognise (an unknown call, an aliased import, a `.bind`, a wrapper, a call not tied to the
// init) makes the result unknown, never a definite answer. Part A runs whole trees through the
// pipeline; part B inserts one unrecognised element into each examined set of the built knowledge
// base and requires "unknown".

import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { absenceWatchNames, computeEffective, computeEnablement, INTEGRATION_ACCESSORS, watchedCallNames } from "../../src/effective/effective.ts";
import { defaultConfig } from "../../src/config/config.ts";
import { loadKnowledgeBase } from "../../src/kb/load.ts";
import { runInventory } from "../../src/pipeline.ts";
import { satisfies } from "../../src/version/semver.ts";
import { buildFindings } from "../../src/report/assemble.ts";
import type { EffectiveSetting, Enablement, Finding, InitSite, KbLookupKey, KbSdkGate, KbVendor, OptionLocator, PackageVersion, ResolvedInit, ResolvedValue, Rule, RuleHit, RuleId, TargetFs, VendorId } from "../../src/types.ts";
import { tempDir, writeTree } from "../harness/tree.ts";
import { config, later, loc, site, v } from "./fakes.ts";

const kb = loadKnowledgeBase();
const HIGH = new Set(["code", "sdk-default"]);
const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------------------------
// Part A: trees written from scratch, through the pipeline

function project(deps: Record<string, string>, files: Record<string, string>): Record<string, string> {
  const pkg = { name: "app", private: true, main: "src/main.js", dependencies: deps };
  const packages: Record<string, unknown> = { "": { name: "app", dependencies: deps } };
  for (const [name, version] of Object.entries(deps)) packages[`node_modules/${name}`] = { version };
  return { "package.json": JSON.stringify(pkg, null, 2), "package-lock.json": JSON.stringify({ name: "app", lockfileVersion: 3, requires: true, packages }, null, 2), ...files };
}

function inits(tree: Record<string, string>): ResolvedInit[] {
  const root = tempDir("closed-world-");
  dirs.push(root);
  writeTree(root, tree);
  return runInventory({ target: root, config: defaultConfig(), experimental: false }).report.inits as ResolvedInit[];
}

const initOf = (list: readonly ResolvedInit[], shapeId: string): ResolvedInit => list.find((i) => i.site.shapeId === shapeId) as ResolvedInit;
const setting = (i: ResolvedInit, concern: string): EffectiveSetting => i.effective.find((s) => s.concern === concern) as EffectiveSetting;
const replayAtHigh = (i: ResolvedInit) => i.effective.filter((s) => s.concern.startsWith("replay.") && s.state !== "protected" && HIGH.has(s.certainty)).map((s) => s.concern);

const SENTRY = { "@sentry/browser": "11.17.0" };
const DSN = "https://k@o1.ingest.example.test/1";
const head = `import * as Sentry from "@sentry/browser";\nimport { replayIntegration } from "@sentry/browser";\n`;

describe("an absent start call is an absent value, and its absence needs a closed world", () => {
  it("against the built knowledge base: no rates and no start call anywhere, recording appears off (capped, never hidden)", () => {
    const main = `${head}Sentry.init({ dsn: "${DSN}", integrations: [replayIntegration({ maskAllText: false })] });\n`;
    const i = initOf(inits(project(SENTRY, { "src/main.js": main })), "sentry-init");
    expect(i.enablement.replay).toBe("impossible");
    expect([setting(i, "replay.text").state, setting(i, "replay.text").certainty]).toEqual(["exposed", "unresolved"]);
    expect(replayAtHigh(i)).toEqual([]);
    // The absent start is evidence of an absence, never a line where a start is written.
    const absent = setting(i, "replay.enabled").provenance.find((p) => p.kind === "code" && p.optionId === "replay.manualStart");
    expect(absent).toMatchObject({ kind: "code", absent: true });
    // An absence is never proven: recording reads "off" at most at "could not resolve", never "set in code".
    expect([setting(i, "replay.enabled").state, setting(i, "replay.enabled").certainty]).toEqual(["protected", "unresolved"]);
  });
  it("both rates 0: the same", () => {
    const main = `${head}Sentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 0, replaysOnErrorSampleRate: 0, integrations: [replayIntegration({ maskAllText: false })] });\n`;
    expect(initOf(inits(project(SENTRY, { "src/main.js": main })), "sentry-init").enablement.replay).toBe("impossible");
  });
  it("the namespace's own flush() (it sends queued events) is not the replay instance's flush()", () => {
    const main = `${head}Sentry.init({ dsn: "${DSN}", integrations: [replayIntegration({ maskAllText: false })] });\nexport async function done() { await Sentry.flush(2000); }\n`;
    expect(initOf(inits(project(SENTRY, { "src/main.js": main })), "sentry-init").enablement.replay).toBe("impossible");
  });
  it("flush() and start() on the replay instance, and getReplay()?.start(), do start recording", () => {
    for (const call of ["replay.flush();", "replay.start();", "Sentry.getReplay()?.start();"]) {
      const main = `${head}const replay = replayIntegration({ maskAllText: false });\nSentry.init({ dsn: "${DSN}", integrations: [replay] });\n${call}\n`;
      const i = initOf(inits(project(SENTRY, { "src/main.js": main })), "sentry-init");
      expect([call, i.enablement.replay, setting(i, "replay.text").state]).toEqual([call, "possible", "exposed"]);
    }
  });
  it("a start through an accessor the linking cannot follow leaves recording unknown, never 'impossible at code'", () => {
    for (const accessor of INTEGRATION_ACCESSORS) {
      const main = `${head}Sentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 0, replaysOnErrorSampleRate: 0, integrations: [replayIntegration({ maskAllText: false })] });\nSentry.getClient()?.${accessor}("Replay")?.start();\n`;
      const i = initOf(inits(project(SENTRY, { "src/main.js": main })), "sentry-init");
      expect([accessor, i.enablement.replay]).toEqual([accessor, "unknown"]);
      expect(replayAtHigh(i)).toEqual([]);
      expect(setting(i, "replay.text").state).not.toBe("protected");
    }
  });
  it("PostHog: a start call through a hook the linking does not tie keeps the recording switch from holding", () => {
    const main = `import posthog from "posthog-js";\nposthog.init("phc_test", { disable_session_recording: true, session_recording: { maskAllInputs: false } });\n`;
    const late = `import { usePostHog } from "posthog-js/react";\nexport function Start() { const ph = usePostHog(); ph.startSessionRecording(); return null; }\n`;
    const base = initOf(inits(project({ "posthog-js": "1.454.5" }, { "src/main.js": main })), "posthog-init");
    expect(base.enablement.replay).toBe("impossible");
    const open = initOf(inits(project({ "posthog-js": "1.454.5" }, { "src/main.js": `${main}import "./late.js";\n`, "src/late.js": late })), "posthog-init");
    expect(open.enablement.replay).toBe("unknown");
    expect(replayAtHigh(open)).toEqual([]);
  });
});

describe("one element of the literal list the knowledge base does not name and the list proves nothing", () => {
  it("(a) a recorder from a package outside the tree", () => {
    const main = `import * as Sentry from "@sentry/browser";\nimport { makeRecorder } from "recorder-lib";\nSentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 1, integrations: [Sentry.feedbackIntegration(), makeRecorder({ maskAllText: false })] });\n`;
    const i = initOf(inits(project(SENTRY, { "src/main.js": main })), "sentry-init");
    expect(i.enablement.replay).toBe("unknown");
    expect(replayAtHigh(i)).toEqual([]);
  });
  it("the same list without the wrapper proves the recorder absent", () => {
    const main = `import * as Sentry from "@sentry/browser";\nSentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 1, integrations: [Sentry.feedbackIntegration()] });\n`;
    expect(initOf(inits(project(SENTRY, { "src/main.js": main })), "sentry-init").enablement.replay).toBe("impossible");
  });
  it("(b) an aliased recorder added through a bound adder in another file", () => {
    const main = `import * as Sentry from "@sentry/browser";\nimport "./late.js";\nSentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 1, integrations: [Sentry.feedbackIntegration()] });\n`;
    const late = `import { getClient, replayIntegration as recorder } from "@sentry/browser";\nconst client = getClient();\nconst add = client.addIntegration.bind(client);\nadd(recorder({ maskAllText: false }));\n`;
    const list = inits(project(SENTRY, { "src/main.js": main, "src/late.js": late }));
    expect(initOf(list, "sentry-init").enablement.replay).toBe("unknown");
    for (const i of list) expect(replayAtHigh(i)).toEqual([]);
  });
});

describe("mentions, not only calls: a bound adder with a recorder the scan cannot recognise", () => {
  it("`.bind` of addIntegration is a mention: the literal list no longer proves the recorder absent", () => {
    const main = `import * as Sentry from "@sentry/browser";\nimport "./late.js";\nSentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 1, integrations: [Sentry.feedbackIntegration()] });\n`;
    const late = `import * as Sentry from "@sentry/browser";\nimport { makeRecorder } from "recorder-lib";\nconst client = Sentry.getClient();\nconst add = client.addIntegration.bind(client);\nadd(makeRecorder());\n`;
    expect(initOf(inits(project(SENTRY, { "src/main.js": main, "src/late.js": late })), "sentry-init").enablement.replay).toBe("unknown");
  });
});

describe("an off switch written as an expression is a condition, a literal past the checked major stays unknown", () => {
  const replay = `integrations: [replayIntegration({ maskAllText: false })], replaysSessionSampleRate: 1`;
  it("(a) dsn from the environment one release past the checked range: a condition, findings at code", () => {
    const main = `${head}Sentry.init({ dsn: process.env.SENTRY_DSN, ${replay} });\n`;
    const i = initOf(inits(project({ "@sentry/browser": "11.18.0" }, { "src/main.js": main })), "sentry-init");
    expect(i.enablement.sdk).toBe("conditional");
    expect([setting(i, "replay.text").state, setting(i, "replay.text").certainty]).toEqual(["exposed", "code"]);
  });
  it("a literal empty DSN at the same version is the switch (same major as the checked range); on the next major it is unknown", () => {
    const main = `${head}Sentry.init({ dsn: "", ${replay} });\n`;
    const i = initOf(inits(project({ "@sentry/browser": "11.18.0" }, { "src/main.js": main })), "sentry-init");
    expect(i.enablement.sdk).toBe("disabled");
    expect(setting(i, "replay.text").certainty).toBe("unresolved");
    const next = initOf(inits(project({ "@sentry/browser": "12.0.0" }, { "src/main.js": main })), "sentry-init");
    expect(next.enablement.sdk).toBe("unknown");
    expect(setting(next, "replay.text").certainty).toBe("unresolved");
  });
  it("(b) posthog.init(process.env...) and <PostHogProvider apiKey={process.env...}>: conditions, not unknown", () => {
    const main = `import posthog from "posthog-js";\nposthog.init(process.env.POSTHOG_KEY, { session_recording: { maskAllInputs: false } });\n`;
    expect(initOf(inits(project({ "posthog-js": "1.454.5" }, { "src/main.js": main })), "posthog-init").enablement.sdk).toBe("conditional");
    const app = `import { PostHogProvider } from "posthog-js/react";\nexport function App({ children }) { return <PostHogProvider apiKey={process.env.POSTHOG_KEY} options={{ api_host: "https://eu.i.posthog.com" }}>{children}</PostHogProvider>; }\n`;
    const list = inits(project({ "posthog-js": "1.454.5" }, { "src/main.jsx": app }));
    expect(list.length).toBeGreaterThan(0);
    for (const i of list) expect([i.site.shapeId, i.enablement.sdk]).toEqual([i.site.shapeId, "conditional"]);
  });
});

// ---------------------------------------------------------------------------------------------
// Part B: one unrecognised element in each examined set of the built knowledge base

const vendorOf = (id: string): KbVendor => kb.vendors.find((x) => x.vendor === id) as KbVendor;

function pv(pkg: string, version: string): PackageVersion {
  return { package: pkg, version, range: version, source: { kind: "lockfile", file: "package-lock.json", manager: "npm", formatVersion: "3", line: 1 } };
}

function key(vendor: string, pkg: string, version: string): KbLookupKey {
  return { vendor: vendor as VendorId, defaultsPackage: pkg, version: pv(pkg, version), delivery: "npm", defaultsDate: null, initVersion: pv(pkg, version) };
}

function run(s: InitSite, k: KbLookupKey, called: ReadonlySet<string> = new Set()): { e: Enablement; list: EffectiveSetting[] } {
  const e = computeEnablement(s, k, kb, config(), called);
  return { e, list: computeEffective(s, k, kb, config(), e, called) };
}

const replayHigh = (list: readonly EffectiveSetting[]) => list.filter((s) => s.concern.startsWith("replay.") && s.state !== "protected" && HIGH.has(s.certainty)).map((s) => s.concern);
const sentryCall = (name: string, line: number) => v.call({ module: "@sentry/browser", path: [name] }, [], line);
const sentry = (over: Partial<InitSite>) => site({ vendor: "sentry" as VendorId, shapeId: "sentry-init", package: "@sentry/browser", location: loc(3, 1, "src/main.ts"), ...over });

/** One element of each kind the scan cannot recognise. */
const UNRECOGNISED: [string, ResolvedValue][] = [
  ["a call from a package outside the vendor's", v.call({ module: "recorder-lib", path: ["makeRecorder"] }, [], 7)],
  ["a vendor export the knowledge base does not name", sentryCall("someOtherIntegration", 7)],
  ["a value the resolver could not follow", v.unknown("buildIntegrations()", 7)],
  ["a parameter", { kind: "unknown", reason: "parameter", text: "extra", origin: { at: loc(7), via: [] } }],
];

describe("property: the literal integration list (recording impossible) and the off switch's integration lift", () => {
  const named = sentryCall("feedbackIntegration", 6);
  const k = key("sentry", "@sentry/browser", "10.78.0");
  const list = (extra: ResolvedValue[]) => v.arr([named, ...extra], 6);
  const calls = (extra: ResolvedValue[]) => [named, ...extra].filter((e): e is Extract<ResolvedValue, { kind: "call" }> => e.kind === "call");
  it("base cases decide: recorder absent, off switch holds", () => {
    expect(run(sentry({ config: v.obj({ dsn: v.lit(DSN, 4), replaysSessionSampleRate: v.lit(1, 5), integrations: list([]) }), integrations: calls([]) }), k).e.replay).toBe("impossible");
    expect(run(sentry({ config: v.obj({ dsn: v.lit(DSN, 4), enabled: v.lit(false, 5), integrations: list([]) }), integrations: calls([]) }), k).e.sdk).toBe("disabled");
  });
  for (const [what, element] of UNRECOGNISED) {
    it(`${what}: recording unknown, and the off switch unknown`, () => {
      const rec = run(sentry({ config: v.obj({ dsn: v.lit(DSN, 4), replaysSessionSampleRate: v.lit(1, 5), integrations: list([element]) }), integrations: calls([element]) }), k);
      expect(rec.e.replay).toBe("unknown");
      expect(replayHigh(rec.list)).toEqual([]);
      // The recorder's own options are not "not set, so the default" while it may be built unseen.
      const text = rec.list.find((x) => x.concern === "replay.text") as EffectiveSetting;
      expect(text.state).toBe("unknown");
      expect(text.provenance.some((p) => p.kind === "unresolved" && p.text.startsWith("replayIntegration(...): may be built"))).toBe(true);
      // The element not recognised is named, and no internal shape id is shown.
      expect(rec.e.provenance.some((p) => p.kind === "unresolved" && p.location.startLine === 7 && p.reason.includes("does not name"))).toBe(true);
      expect(JSON.stringify([rec.e.provenance, rec.list.map((x) => x.provenance)])).not.toMatch(/sentry-[a-z0-9-]+(?:-v7|-integration|-init)\b/);
      const off = run(sentry({ config: v.obj({ dsn: v.lit(DSN, 4), enabled: v.lit(false, 5), integrations: list([element]) }), integrations: calls([element]) }), k);
      expect(off.e.sdk).toBe("unknown");
    });
  }
  it("an unknown spread in the config and an adder mentioned elsewhere: the same", () => {
    const spread = sentry({ config: v.obj({ dsn: v.lit(DSN, 4), replaysSessionSampleRate: v.lit(1, 5), integrations: list([]) }, 3, [v.unknown("...extra", 3)]), integrations: calls([]) });
    expect(run(spread, k).e.replay).toBe("unknown");
    const off = sentry({ config: v.obj({ dsn: v.lit(DSN, 4), enabled: v.lit(false, 5), integrations: list([]) }), integrations: calls([]) });
    expect(run(off, k, new Set(["addIntegration"])).e.sdk).toBe("unknown");
  });
});

describe("property: every option with a later-call locator in the built knowledge base", () => {
  // A dashboard-only option is decided by the dashboard whatever the code says: no absence decides it.
  const options = kb.vendors.flatMap((vendor) =>
    vendor.options.filter((o) => (o.locate ?? []).some((l) => l.in === "later-call") && o.dashboard.rule?.kind !== "dashboard-only").map((o) => ({ vendor, o })),
  );
  const watched = watchedCallNames(kb);
  it("the table is not empty", () => expect(options.length).toBeGreaterThan(2));
  for (const { vendor, o } of options) {
    it(`${vendor.vendor} ${o.id}: its untied names are watched, and one mentioned makes 'not set' unknown`, () => {
      const names = absenceWatchNames(o, vendor);
      expect(names.length).toBeGreaterThan(0);
      for (const n of names) expect([n, watched.has(n)]).toEqual([n, true]);
      // An option kept at some shapes (KbOption.shapes) is read only at those: test it on one of them.
      const own = o.shapes === undefined ? undefined : vendor.initShapes.find((s) => o.shapes?.includes(s.id));
      const init = own ?? vendor.initShapes.find((s) => s.match?.kind === "call" && (s.match.role ?? "init") === "init") ?? vendor.initShapes[0];
      const pkg = init?.importFrom.find((m) => m.startsWith("@") || /^[a-z]/.test(m)) ?? null;
      const s = site({ vendor: vendor.vendor, shapeId: init?.id ?? "", package: pkg, key: v.lit("test-key", 3), config: v.obj({ dsn: v.lit(DSN, 3) }), location: loc(3, 1, "src/main.ts") });
      const k = key(vendor.vendor, pkg ?? "", "1.0.0");
      for (const n of names) {
        const list = computeEffective(s, k, kb, config(), computeEnablement(s, k, kb, config(), new Set([n])), new Set([n]));
        const concern = list.find((x) => x.concern === o.concern) as EffectiveSetting;
        expect([n, concern.provenance.some((p) => p.kind === "unresolved" && p.text.includes(n))]).toEqual([n, true]);
      }
    });
  }
});

/** A version inside the gate's range: its upper bound, else its lower bound. */
function versionIn(range: string): string | null {
  for (const m of range.matchAll(/(?:<=|=|>=)(\d+\.\d+\.\d+)/g)) if (satisfies(m[1] as string, range) === true) return m[1] as string;
  return null;
}

/** The later-call locator of a switch's target option, when the option has no init-config locator on the switch's first shape. */
function laterLocator(vendor: KbVendor, gate: KbSdkGate): Extract<OptionLocator, { in: "later-call" }> | undefined {
  if ("argument" in gate.target) return undefined;
  const target = gate.target.option;
  const locs: OptionLocator[] = vendor.options.find((o) => o.id === target)?.locate ?? [];
  if (locs.some((l) => l.in === "init-config" && l.shapeId === gate.target.shapeIds[0])) return undefined;
  return locs.find((l): l is Extract<OptionLocator, { in: "later-call" }> => l.in === "later-call");
}

/** A site on which `gate` holds: its target written as its risky value (or left out) on its first shape. */
function holdingSite(vendor: KbVendor, gate: KbSdkGate): { s: InitSite; k: KbLookupKey } | null {
  const shapeId = gate.target.shapeIds[0] as string;
  const shape = vendor.initShapes.find((x) => x.id === shapeId);
  const version = versionIn(gate.versions);
  if (shape === undefined || version === null) return null;
  const pkg = gate.onlyPackages?.[0] ?? shape.importFrom[0] ?? null;
  const pred = gate.when[0];
  const value = pred?.op === "equals" ? v.lit(pred.value as string | number | boolean | null, 4) : null;
  let configValue: ResolvedValue = v.obj({ dsn: v.lit(DSN, 4) });
  let keyValue: ResolvedValue | null = v.lit("test-key", 4);
  if ("argument" in gate.target) keyValue = value;
  else {
    const optionId = gate.target.option;
    const locs = vendor.options.find((o) => o.id === optionId)?.locate ?? [];
    const locator = locs.find((l) => l.in === "init-config" && l.shapeId === shapeId);
    const props: Record<string, ResolvedValue> = vendor.vendor === "sentry" ? { dsn: v.lit(DSN, 4) } : {};
    if (locator === undefined) {
      // A switch on a later call (the call absent holds, the call present lifts): nothing written.
      if (pred?.op !== "unset" || laterLocator(vendor, gate) === undefined) return null;
    } else {
      if (locator.in !== "init-config" || locator.property.length !== 1) return null;
      if (value !== null) props[locator.property[0] as string] = value;
      else delete props[locator.property[0] as string];
    }
    configValue = v.obj(props);
  }
  const s = site({ vendor: vendor.vendor, shapeId, package: pkg, key: keyValue, config: configValue, location: loc(3, 1, "src/main.ts") });
  return { s, k: key(vendor.vendor, pkg ?? "", version) };
}

describe("property: every off switch with a lift by a later call, in the built knowledge base", () => {
  const gates = kb.vendors.flatMap((vendor) => (vendor.sdkGates ?? []).filter((g) => (g.liftedBy ?? []).some((l) => "laterCall" in l)).map((g) => ({ vendor, g })));
  it("the table is not empty", () => expect(gates.length).toBeGreaterThan(0));
  for (const { vendor, g } of gates) {
    it(`${g.id}: holds with nothing mentioned; a lifting call the linking cannot tie makes it unknown`, () => {
      const h = holdingSite(vendor, g);
      expect(h).not.toBeNull();
      const { s, k } = h as { s: InitSite; k: KbLookupKey };
      const outcome = (e: Enablement) => (g.scope === "sdk" ? e.sdk : e.replay);
      expect(outcome(run(s, k).e)).toBe(g.scope === "sdk" ? "disabled" : "impossible");
      for (const lift of g.liftedBy ?? []) {
        if (!("laterCall" in lift)) continue;
        const name = lift.laterCall.split(".").pop() as string;
        const { e } = run(s, k, new Set([name]));
        expect([name, outcome(e)]).toEqual([name, "unknown"]);
      }
    });
  }
});

describe("property: every off switch lifted by an option that a later call can set, in the built knowledge base", () => {
  const cases = kb.vendors.flatMap((vendor) =>
    (vendor.sdkGates ?? []).flatMap((g) =>
      (g.liftedBy ?? []).flatMap((l) => {
        if (!("option" in l)) return [];
        const o = vendor.options.find((x) => x.id === l.option);
        return o !== undefined && (o.locate ?? []).some((x) => x.in === "later-call") ? [{ vendor, g, o }] : [];
      }),
    ),
  );
  it("the table is not empty", () => expect(cases.length).toBeGreaterThan(0));
  for (const { vendor, g, o } of cases) {
    it(`${g.id} lifted by ${o.id}: a later call the linking cannot tie makes the switch unknown, never 'lifted'`, () => {
      const { s, k } = holdingSite(vendor, g) as { s: InitSite; k: KbLookupKey };
      const outcome = (e: Enablement) => (g.scope === "sdk" ? e.sdk : e.replay);
      for (const n of absenceWatchNames(o, vendor)) expect([n, outcome(run(s, k, new Set([n])).e)]).toEqual([n, "unknown"]);
    });
  }
});

describe("property: an option that is not in play comes back into play when its integration may be added", () => {
  it("the v7 Replay class's rates: out of play while nothing can build the class, unknown once its name is mentioned", () => {
    const rec = sentryCall("replayIntegration", 6);
    const s = sentry({ config: v.obj({ dsn: v.lit(DSN, 4), integrations: v.arr([rec], 6) }), integrations: [rec] });
    const k = key("sentry", "@sentry/browser", "11.17.0");
    expect(run(s, k).e.replay).toBe("impossible");
    expect(run(s, k, new Set(["Replay"])).e.replay).toBe("unknown");
  });
  it("the vendor list of the built knowledge base still names a v7 class builder (else this test says nothing)", () => {
    expect(vendorOf("sentry").initShapes.some((x) => x.id === "sentry-replay-class-v7")).toBe(true);
  });
});

describe("property: every off switch in the built knowledge base lowers certainty, never hides", () => {
  // Extras that make concerns exposed, so that hiding would show: the same on both sides.
  const extras = (vendor: KbVendor): { config: Record<string, ResolvedValue>; integrations: Extract<ResolvedValue, { kind: "call" }>[] } => {
    if (vendor.vendor === "sentry") {
      const rec = v.call({ module: "@sentry/browser", path: ["replayIntegration"] }, [v.obj({ maskAllText: v.lit(false, 6), maskAllInputs: v.lit(false, 6) })], 6);
      return { config: { replaysSessionSampleRate: v.lit(1, 5), sendDefaultPii: v.lit(true, 5), integrations: v.arr([rec], 6) }, integrations: [rec] };
    }
    if (vendor.vendor === "datadog-rum") return { config: { sessionReplaySampleRate: v.lit(100, 5), defaultPrivacyLevel: v.lit("allow", 5) }, integrations: [] };
    return { config: { session_recording: v.obj({ maskAllInputs: v.lit(false, 6) }), autocapture: v.lit(true, 6) }, integrations: [] };
  };
  const withExtras = (vendor: KbVendor, s: InitSite, drop: string | null, add: Record<string, ResolvedValue>): InitSite => {
    const x = extras(vendor);
    const own: Record<string, ResolvedValue> = s.config?.kind === "object" ? Object.fromEntries(s.config.properties.map((p) => [p.key, p.value])) : {};
    const props: Record<string, ResolvedValue> = { ...own, ...x.config, ...add };
    if (drop !== null) delete props[drop];
    return { ...s, config: v.obj(props), integrations: x.integrations };
  };
  const EVERY: Rule = {
    id: "SR-900" as RuleId, title: "every exposed setting", concern: "replay.text", experimental: false, severity: "warning", looksAt: "", why: "", remediation: "",
    evaluate: (input) => input.inits.flatMap((i) => i.effective.filter((e) => e.state === "exposed").map((e): RuleHit => ({ ruleId: "SR-900" as RuleId, initId: i.site.id, vendor: i.site.vendor, concern: e.concern, severity: "warning", certainty: e.certainty, location: i.site.location, effective: e, message: { facts: [], inferences: [] } }))),
  };
  const fs = { root: "/", readText: () => "", readBytes: () => null, exists: () => false, refusal: () => null } as unknown as TargetFs;
  const findings = (s: InitSite, k: KbLookupKey) => {
    const e = computeEnablement(s, k, kb, config());
    const init: ResolvedInit = { site: s, version: null, key: k, reachability: { status: "reached", entry: null, chain: [], reason: null }, enablement: e, destination: { kind: "unknown", region: "unknown", host: null }, effective: computeEffective(s, k, kb, config(), e) };
    return { e, list: init.effective, out: buildFindings({ hits: EVERY.evaluate({ inits: [init], floor: [], facts: [], config: config(), kb, callSites: () => [], initFor: () => null }), inits: [init], facts: [], fs, kb, config: config(), experimental: false, rules: [EVERY] }) };
  };
  // A condition-only row (KbSdkGate.condition) is no off switch: its own property follows.
  const gates = kb.vendors.flatMap((vendor) => (vendor.sdkGates ?? []).filter((g) => g.condition === undefined).map((g) => ({ vendor, g })));
  it("the table holds every switch of the built knowledge base", () => expect(gates.length).toBeGreaterThan(5));
  const conditions = kb.vendors.flatMap((vendor) => (vendor.sdkGates ?? []).filter((g) => g.condition !== undefined).map((g) => ({ vendor, g })));
  it("the knowledge base has condition-only rows", () => expect(conditions.length).toBeGreaterThan(0));
  for (const { vendor, g } of conditions) {
    it(`${g.id}: a condition only, shown with the findings, never changing a finding's presence, state or certainty`, () => {
      const h = holdingSite(vendor, g);
      expect(h).not.toBeNull();
      const { s, k } = h as { s: InitSite; k: KbLookupKey };
      const target = "argument" in g.target ? null : g.target.option;
      const prop = target === null ? null : ((vendor.options.find((o) => o.id === target)?.locate?.find((l) => l.in === "init-config" && l.shapeId === s.shapeId) as { property: string[] } | undefined)?.property[0] ?? null);
      const a = findings(withExtras(vendor, s, null, {}), k);
      const b = findings(withExtras(vendor, s, prop, {}), k);
      expect(g.scope === "sdk" ? a.e.sdk : a.e.replay).toBe(g.scope === "sdk" ? b.e.sdk : b.e.replay);
      const view = (out: readonly Finding[]) => out.map((f) => `${f.ruleId} ${f.concern} ${f.severity} ${f.certainty} ${f.effective?.state} ${f.gate?.state ?? "-"}`).sort();
      expect(view(a.out)).toEqual(view(b.out));
      expect(view(a.out).length).toBeGreaterThan(0);
      const shown = a.list.filter((x) => x.provenance.some((p) => p.kind === "code" && p.optionId.includes("a condition, not an off switch")));
      expect(shown.length).toBeGreaterThan(0);
    });
  }
  for (const { vendor, g } of gates) {
    it(`${g.id}: holds, and changes only the certainty and the evidence of the findings, never their presence or exposed values`, () => {
      const h = holdingSite(vendor, g);
      expect(h).not.toBeNull();
      const { s: at, k } = h as { s: InitSite; k: KbLookupKey };
      // A switch checked only in client init files is written in one (a row's first name, `*` as `ts`).
      const client = (vendor.frameworkInitFiles ?? []).find((r) => r.side === "client" && r.status !== "unverified")?.files[0]?.replace(/\*/g, "ts");
      const s = g.onlyClientInitFiles === true && client !== undefined ? { ...at, location: loc(3, 1, client) } : at;
      const target = "argument" in g.target ? null : g.target.option;
      const prop = target === null ? null : ((vendor.options.find((o) => o.id === target)?.locate?.find((l) => l.in === "init-config" && l.shapeId === s.shapeId) as { property: string[] } | undefined)?.property[0] ?? null);
      const unsetOff = g.when.some((p) => p.op === "unset");
      const gated = withExtras(vendor, s, null, {});
      const plainProps: Record<string, ResolvedValue> = unsetOff && prop !== null ? { [prop]: v.lit(DSN, 4) } : {};
      // A switch on a later call does not hold once the call is made (tied to the init).
      const lift = laterLocator(vendor, g);
      const plain = { ...withExtras(vendor, s, unsetOff ? null : prop, plainProps), key: target === null ? v.lit("test-key", 4) : s.key, ...(lift === undefined ? {} : { laterCalls: [later(lift.method, [], 8)] }) };
      const a = findings(gated, k);
      const b = findings(plain, k);
      expect(g.scope === "sdk" ? a.e.sdk : a.e.replay).toBe(g.scope === "sdk" ? "disabled" : "impossible");
      expect(g.scope === "sdk" ? b.e.sdk : b.e.replay).not.toBe(g.scope === "sdk" ? "disabled" : "impossible");
      // The switch's own concern (its value differs by construction) is left out of the comparison.
      const own = new Set(vendor.options.filter((o) => o.id === target || (target === null && o.concern === "key.embedded")).map((o) => o.concern));
      const view = (out: readonly Finding[]) => out.filter((f) => !own.has(f.concern)).map((f) => `${f.concern} ${f.severity} ${f.effective?.state}`).sort();
      expect(view(a.out)).toEqual(view(b.out));
      expect(view(a.out).length).toBeGreaterThan(0);
      for (const f of a.out.filter((x) => !own.has(x.concern))) {
        const bears = g.scope === "sdk" ? f.concern !== "key.embedded" : f.concern.startsWith("replay.");
        if (!bears) continue;
        expect([f.concern, f.certainty, f.gate?.state]).toEqual([f.concern, "unresolved", g.scope === "sdk" ? "sdk-appears-off" : "recording-appears-off"]);
        expect((f.gate?.evidence.length ?? 0) > 0).toBe(true);
      }
      for (const x of a.list) {
        if (own.has(x.concern)) continue;
        const y = b.list.find((z) => z.concern === x.concern) as EffectiveSetting;
        expect([x.concern, x.state]).toEqual([x.concern, y.state]);
        // The concern's own values are kept: every code value of its own options is still there.
        if (x.state === "exposed") for (const p of y.provenance.filter((q) => q.kind === "code" && y.options.includes(q.optionId))) expect(x.provenance).toContainEqual(p);
      }
    });
  }
});
