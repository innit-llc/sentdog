// Init sites found by the knowledge base's initShapes (calls, `new`, providers with configProp /
// keyProp, CDN script tags, snippets; snippets in strings listed only) and the later calls tied to
// the same instance. The fixtures under test/fixtures/_init run here in process with the fact
// stages and the synthetic knowledge base, and again with the real knowledge base (skipped, naming
// the missing stage, where the import has not built it).

import { runsWheneverInitRuns } from "../../src/facts/conditions.ts";
import { describe, expect, it } from "vitest";
import { findInitSites } from "../../src/facts/init.ts";
import { nodeFs } from "../../src/io/target-fs.ts";
import { createEvidenceReach, findEntryPoints } from "../../src/reach/reach.ts";
import { walkTarget } from "../../src/walk/walk.ts";
import { loadKnowledgeBase } from "../../src/kb/load.ts";
import type { InitSite, KbInitShape, KbVendor, KnowledgeBase, ResolvedValue } from "../../src/types.ts";
import { KB_GAPS, checkLayout, collectMarkers, listFixtureTree, materialise } from "../harness/fixtures.ts";
import { FIXTURES_ROOT } from "../harness/paths.ts";
import { orSkipStub } from "../harness/run-bundle.ts";
import { project, projectAt } from "./helpers.ts";
import { TEST_KB } from "./test-kb.ts";

function describeSites(sites: readonly InitSite[]): string[] {
  // A later call tied to no init (untiedCall) keeps its own site but is no init: only its later call.
  return sites.flatMap((s) => [
    ...(s.untiedCall === true ? [] : [`init ${s.vendor} ${s.shapeId} ${s.location.file}:${s.location.startLine}`]),
    ...s.laterCalls.map((c) => `later ${c.method} ${c.location.file}:${c.location.startLine}`),
  ]);
}

function runFixture(rel: string, kb: KnowledgeBase): { got: string[]; want: string[] } {
  const f = checkLayout(listFixtureTree(FIXTURES_ROOT)).fixtures.find((x) => x.rel === rel);
  if (!f) throw new Error(`no fixture ${rel}`);
  const target = materialise(FIXTURES_ROOT, f);
  const { expectations, problems } = collectMarkers(target);
  expect(problems).toEqual([]);
  if (f.name.kind === "ok") expect(expectations).toEqual([]);
  else expect(expectations.length).toBeGreaterThan(0);
  const p = projectAt(target, kb);
  // As the pipeline does: a later call counts only from the init's own file or a file one entry
  // reaches together with the init's file, and only when it runs on load, unconditionally (fix
  // round 7, decision 1).
  const files = walkTarget(p.fs.root, nodeFs, { include: [], exclude: [] }).files;
  const reach = createEvidenceReach(p.fs, files, findEntryPoints(p.fs, files, kb));
  const sites = findInitSites(p.allFacts(), kb, p.resolver, {
    counts: (initFile, callFile, call, initConditions) => runsWheneverInitRuns(call.conditions, initConditions, initFile === callFile) && reach.countsFor(initFile, callFile),
  });
  const want = expectations.map((e) =>
    e.marker === "expect-init" ? `init ${e.vendor} ${e.shapeId} ${e.file}:${e.line}` : e.marker === "expect-later" ? `later ${e.method} ${e.file}:${e.line}` : `finding marker in _init: ${e.file}:${e.line}`,
  );
  return { got: [...describeSites(sites)].sort(), want: [...want].sort() };
}

const INIT_FIXTURES = checkLayout(listFixtureTree(FIXTURES_ROOT)).fixtures.filter((f) => f.group === "_init");

describe("fixtures (synthetic knowledge base)", () => {
  it("has fixtures for both first vendors, with hit, ok and later kinds", () => {
    for (const vendor of ["sentry", "posthog"]) {
      const kinds = new Set(INIT_FIXTURES.filter((f) => f.subject === vendor).map((f) => f.name.kind));
      expect([...kinds].sort()).toEqual(["hit", "later", "ok"]);
    }
  });
  for (const f of INIT_FIXTURES) {
    it(f.rel, (ctx) => {
      // A vendor added later has its shapes in the knowledge base of the build only (run below).
      if (!TEST_KB.vendors.some((v) => v.vendor === f.subject)) ctx.skip(`the synthetic knowledge base has no ${f.subject}`);
      const { got, want } = runFixture(f.rel, TEST_KB);
      expect(got).toEqual(want);
    });
  }
});

describe("fixtures (the knowledge base of the build)", () => {
  for (const f of INIT_FIXTURES) {
    it(f.rel, (ctx) => {
      if (KB_GAPS[f.rel] !== undefined) ctx.skip(KB_GAPS[f.rel]);
      const kb = orSkipStub(ctx, () => loadKnowledgeBase());
      const { got, want } = runFixture(f.rel, kb);
      expect(got).toEqual(want);
    });
  }
});

function kindOf(v: ResolvedValue | null): string {
  return v === null ? "null" : v.kind === "literal" ? `literal ${JSON.stringify(v.value)}` : v.kind;
}

describe("init site contents", () => {
  it("gives deterministic ids, the package of the import, the delivery, config, key and integrations", () => {
    const p = project(
      {
        "src/a.ts": [
          'import * as Sentry from "@sentry/react";',
          'import posthog from "posthog-js/dist/module.slim";',
          "if (window.consent) {",
          '  Sentry.init({ dsn: "", integrations: [Sentry.replayIntegration({ maskAllText: false }), Sentry.browserTracingIntegration(), other()] });',
          "}",
          'posthog.init("key", { api_host: "/ingest" });',
          "function other() { return null; }",
        ].join("\n"),
      },
      TEST_KB,
    );
    const sites = findInitSites(p.allFacts(), TEST_KB, p.resolver);
    expect(sites.map((s) => [s.id, s.shapeId, s.package, s.delivery, kindOf(s.config), kindOf(s.key)])).toEqual([
      ["posthog:src/a.ts:6:1", "posthog-init", "posthog-js", "npm", "object", 'literal "key"'],
      ["sentry:src/a.ts:4:3", "sentry-init", "@sentry/react", "npm", "object", "null"],
    ]);
    const sentry = sites[1] as InitSite;
    expect(sentry.integrations.map((c) => c.callee.path.join("."))).toEqual(["replayIntegration", "browserTracingIntegration"]);
    expect(sentry.conditions.map((c) => `${c.kind} ${c.text}`)).toEqual(["if window.consent"]);
    expect(sentry.inString).toBe(false);
  });

  it("gives the script URL and delivery of a CDN init, and an undefined config for a call without one", () => {
    const p = project(
      {
        "index.html": [
          "<!doctype html>",
          '<script src="https://browser.sentry-cdn.com/10.1.0/bundle.min.js"></script>',
          "<script>Sentry.init();</script>",
        ].join("\n"),
      },
      TEST_KB,
    );
    const [site] = findInitSites(p.allFacts(), TEST_KB, p.resolver);
    expect([site?.shapeId, site?.delivery, site?.scriptUrl, site?.package, kindOf(site?.config ?? null)]).toEqual([
      "sentry-cdn-bundle",
      "cdn-versioned",
      "https://browser.sentry-cdn.com/10.1.0/bundle.min.js",
      null,
      "undefined",
    ]);
  });

  it("treats a global init with no delivery evidence as the vendor's least certain delivery", () => {
    const p = project({ "a.js": "Sentry.init({});\nposthog.init('k', {});\n" }, TEST_KB);
    const sites = findInitSites(p.allFacts(), TEST_KB, p.resolver);
    expect(sites.map((s) => `${s.vendor} ${s.shapeId} ${s.delivery}`)).toEqual(["posthog posthog-html-snippet snippet", "sentry sentry-loader-script loader-script"]);
  });

  it("resolves provider props, a spread of props being unknown, and lists a snippet in a string without analysing it", () => {
    const p = project(
      {
        "a.tsx": [
          'import { PostHogProvider } from "posthog-js/react";',
          "const opts = { api_host: '/ingest' };",
          'export const A = () => <PostHogProvider apiKey="k" options={opts} />;',
          "export const B = (props: object) => <PostHogProvider {...props} />;",
          'const s = "e.__SV=1; window.posthog=e";',
        ].join("\n"),
      },
      TEST_KB,
    );
    const sites = findInitSites(p.allFacts(), TEST_KB, p.resolver);
    expect(sites.map((s) => [s.location.startLine, s.shapeId, kindOf(s.config), kindOf(s.key), s.inString])).toEqual([
      [3, "posthog-react-provider-apikey", "object", 'literal "k"', false],
      [4, "posthog-react-provider-apikey", "unknown", "unknown", false],
      [5, "posthog-html-snippet", "null", "null", true],
    ]);
  });

  it("reads a component's props as its config where the shape says so: each prop a key, a spread merged when it resolves to an object, else unknown before the props written after it", () => {
    const kb = loadKnowledgeBase();
    const p = project(
      {
        "app/layout.tsx": [
          'import { OpenPanelComponent } from "@openpanel/nextjs";',
          "const base = { trackOutgoingLinks: true, trackScreenViews: false };",
          'export const A = () => <OpenPanelComponent clientId="c" trackScreenViews trackAttributes={false} />;',
          'export const B = () => <OpenPanelComponent {...base} trackScreenViews clientId="c" />;',
          "export const C = (props: object) => <OpenPanelComponent {...props} trackOutgoingLinks={false} />;",
        ].join("\n"),
      },
      kb,
    );
    const show = (v: ResolvedValue | null): string =>
      v === null || v.kind !== "object" ? String(v?.kind) : `${v.properties.map((x) => `${x.key}=${kindOf(x.value)}`).join(" ")} | opaque ${v.opaque.length} | after ${(v.overrides ?? []).join(" ")}`;
    const sites = findInitSites(p.allFacts(), kb, p.resolver).filter((s) => s.shapeId === "openpanel-nextjs");
    expect(sites.map((s) => [s.location.startLine, show(s.config), kindOf(s.key)])).toEqual([
      [3, "clientId=literal \"c\" trackScreenViews=literal true trackAttributes=literal false | opaque 0 | after ", 'literal "c"'],
      [4, "trackOutgoingLinks=literal true trackScreenViews=literal true clientId=literal \"c\" | opaque 0 | after ", 'literal "c"'],
      [5, "trackOutgoingLinks=literal false | opaque 1 | after trackOutgoingLinks", "unknown"],
    ]);
  });

  it("attaches conditions and arguments to later calls", () => {
    const p = project(
      {
        "a.ts": [
          'import posthog from "posthog-js";',
          'posthog.init("k", {});',
          "onConsent(() => posthog.set_config({ disable_session_recording: false }));",
        ].join("\n"),
      },
      TEST_KB,
    );
    const [site] = findInitSites(p.allFacts(), TEST_KB, p.resolver);
    const later = site?.laterCalls[0];
    expect([later?.method, later?.binding, later?.conditions.map((c) => `${c.kind} ${c.text}`), later?.args.map(kindOf)]).toEqual([
      "set_config",
      "same-binding",
      ["callback onConsent"],
      ["object"],
    ]);
  });

  it("applies a shape with whenConfigKeys only where the config surely has one of the keys with a value", () => {
    const shape = {
      id: "queue-with-replay",
      shape: "new Queue({ tag, replayId })",
      importFrom: [],
      configArgIndex: 0,
      match: { kind: "new", exportPaths: [], globalPaths: [["Queue"]], configArgIndex: 0, keyArgIndex: null, whenConfigKeys: ["replayId"] },
    } as unknown as KbInitShape;
    const base = TEST_KB.vendors.find((v) => v.vendor === "posthog") as KbVendor;
    const kb: KnowledgeBase = { checked: TEST_KB.checked, vendors: [{ ...base, initShapes: [shape] }] };
    const p = project(
      {
        "src/a.js": [
          'var withId = new Queue({ tag: "t1", replayId: "r1" });',
          'var without = new Queue({ tag: "t1" });',
          'var empty = new Queue({ tag: "t1", replayId: "" });',
          "var opaque = new Queue({ ...window.queueOptions });",
          'var either = new Queue(window.flag ? { replayId: "r2" } : { tag: "t2" });',
        ].join("\n"),
      },
      kb,
    );
    const sites = findInitSites(p.allFacts(), kb, p.resolver).filter((s) => s.shapeId === "queue-with-replay");
    expect(sites.map((s) => s.id.split(":").slice(1, 3).join(":"))).toEqual(["src/a.js:1", "src/a.js:5"]);
  });
});
