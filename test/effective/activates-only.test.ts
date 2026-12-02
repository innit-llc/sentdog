// KbOption.activatesOnly: an option that only activates others is no
// alternative of its concern. The marks are injected here, independently of the bundled knowledge
// base, with the values the rule authors asked for:
// - Sentry `replay.networkDetailAllowUrls` (an allow list selects requests; body capture is the
//   activated options'). With the mark, SR-005's own stand-in is not entered, and every SR-005 and
//   SR-006 Sentry fixture keeps its expectation: the combination alone keeps step b's effects (an allow
//   list with body capture written off attaches nothing; `attachRawBodyFromRequest` waits for both).
// - PostHog `autocapture` (on unless written false; an object of settings is on), with `mask_all_text`
//   and `autocapture.capture_copied_text` activated by it: element text is sent only while automatic
//   capture is on AND (text is not masked OR copied text is captured).

import { rmSync } from "node:fs";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config/config.ts";
import { createTargetFs } from "../../src/io/target-fs.ts";
import { loadKnowledgeBase } from "../../src/kb/load.ts";
import { validateKbVendor } from "../../src/kb/schema.ts";
import { CONFIG_FILE_NAME } from "../../src/name.ts";
import { runInventory, runScan } from "../../src/pipeline.ts";
import type { KbOption, RiskyPredicate } from "../../src/types.ts";
import { checkLayout, collectMarkers, fixtureConfig, listFixtureTree, materialise } from "../harness/fixtures.ts";
import { FIXTURES_ROOT } from "../harness/paths.ts";
import { tempDir, writeTree } from "../harness/tree.ts";

const kb = loadKnowledgeBase();
const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function option(vendor: string, id: string): KbOption {
  const o = kb.vendors.find((v) => v.vendor === vendor)?.options.find((x) => x.id === id);
  if (o === undefined) throw new Error(`no option ${vendor} ${id}`);
  return o;
}

/** Sets fields on knowledge-base options for one test and puts the old values back after it. */
function inject(changes: { vendor: string; id: string; fields: Partial<KbOption> }[]): void {
  const saved: { o: KbOption; old: Partial<KbOption> }[] = [];
  beforeEach(() => {
    for (const c of changes) {
      const o = option(c.vendor, c.id);
      const old: Record<string, unknown> = {};
      for (const k of Object.keys(c.fields)) old[k] = (o as unknown as Record<string, unknown>)[k];
      saved.push({ o, old: old as Partial<KbOption> });
      Object.assign(o, c.fields);
    }
  });
  afterEach(() => {
    for (const { o, old } of saved.splice(0).reverse()) {
      for (const [k, v] of Object.entries(old)) {
        if (v === undefined) delete (o as unknown as Record<string, unknown>)[k];
        else (o as unknown as Record<string, unknown>)[k] = v;
      }
    }
  });
}

function fixtureLines(rel: string): { got: string[]; want: string[]; bodiesBy: string[][] } {
  const f = checkLayout(listFixtureTree(FIXTURES_ROOT)).fixtures.find((x) => x.rel === rel);
  if (f === undefined) throw new Error(rel);
  const target = materialise(FIXTURES_ROOT, f);
  dirs.push(target);
  const config = fixtureConfig(target);
  const report = runScan({ target, config, experimental: false });
  const want = collectMarkers(target).expectations.flatMap((e) => (e.marker === "expect" ? [`${e.ruleId} ${e.certainty} ${e.file}:${e.line}`] : []));
  const bodiesBy = runInventory({ target, config, experimental: false }).report.inits.flatMap((i) => i.effective.filter((s) => s.concern === "replay.network.bodies" && s.state === "exposed").map((s) => [...(s.exposedBy ?? [])]));
  return { got: report.findings.map((x) => `${x.ruleId} ${x.certainty} ${x.location.file}:${x.location.startLine}`).sort(), want: want.sort(), bodiesBy };
}

describe("an allow list marked activating only (Sentry body capture)", () => {
  inject([{ vendor: "sentry", id: "replay.networkDetailAllowUrls", fields: { activatesOnly: true } }]);
  const fixtures = checkLayout(listFixtureTree(FIXTURES_ROOT)).fixtures.filter((f) => (f.group === "SR-005" || f.group === "SR-006") && f.subject === "sentry");

  it("has step b's fixtures to check", () => {
    expect(fixtures.map((f) => f.rel)).toEqual(expect.arrayContaining(["SR-005/sentry/ok-capture-bodies-off.html", "SR-005/sentry/hit-allow-urls-default-bodies.html"]));
  });

  for (const f of fixtures) {
    it(`${f.rel} keeps its expectation with the combination alone`, () => {
      const { got, want, bodiesBy } = fixtureLines(f.rel);
      expect(got).toEqual(want);
      // SR-005's stand-in is entered only when every exposing option is a bare allow list: never here.
      for (const by of bodiesBy) expect(by.some((id) => id !== "replay.networkDetailAllowUrls")).toBe(true);
    });
  }
});

describe("automatic capture marked activating only (PostHog element text)", () => {
  const on: RiskyPredicate[] = [{ op: "not-equals", value: false }];
  inject([
    { vendor: "posthog", id: "autocapture", fields: { activatesOnly: true, risky: on } },
    { vendor: "posthog", id: "mask_all_text", fields: { activatedBy: ["autocapture"] } },
    { vendor: "posthog", id: "autocapture.capture_copied_text", fields: { activatedBy: ["autocapture"] } },
  ]);

  function ac001(config: string, dashboard: Record<string, string> | null = null): string[] {
    const root = tempDir("activates-only");
    dirs.push(root);
    const deps = { "posthog-js": "1.450.0" };
    writeTree(root, {
      "package.json": JSON.stringify({ name: "app", version: "1.0.0", dependencies: deps }),
      "package-lock.json": JSON.stringify({ name: "app", lockfileVersion: 3, packages: { "": { name: "app", dependencies: deps }, "node_modules/posthog-js": { version: "1.450.0" } } }),
      "index.html": `<script type="module">\nimport posthog from "posthog-js";\nposthog.init("phc_x", { api_host: "https://eu.i.posthog.com", ${config} });\n</script>\n`,
      ...(dashboard === null ? {} : { [CONFIG_FILE_NAME]: JSON.stringify({ declared: { dashboard: { posthog: dashboard } } }) }),
    });
    const report = runScan({ target: root, config: loadConfig(createTargetFs(root), null), experimental: false });
    return report.findings.filter((f) => f.ruleId === "AC-001").map((f) => `${f.certainty} ${(f.effective?.exposedBy ?? []).join(",")}`);
  }

  it("text masked but copied text captured, automatic capture on: reported (at most dashboard: the project can turn capture off)", () => {
    expect(ac001("mask_all_text: true, autocapture: { capture_copied_text: true }")).toEqual(["dashboard autocapture.capture_copied_text"]);
  });
  it("automatic capture written as an object of settings counts as on", () => {
    expect(ac001(`autocapture: { dom_event_allowlist: ["click"] }, mask_all_text: false`)).toEqual(["dashboard mask_all_text"]);
  });
  it("a declared dashboard value that allows capture gives code", () => {
    expect(ac001("mask_all_text: true, autocapture: { capture_copied_text: true }", { autocapture: "true" })).toEqual(["code autocapture,autocapture.capture_copied_text"]);
  });
  it("text unmasked while automatic capture is written off: the written value stays, at unresolved", () => {
    expect(ac001("autocapture: false, mask_all_text: false")).toEqual(["unresolved mask_all_text"]);
  });
  it("automatic capture written off alone exposes nothing; defaults alone are not reported", () => {
    expect(ac001("autocapture: false")).toEqual([]);
    expect(ac001("capture_pageview: true")).toEqual([]);
  });

  // Automatic capture is a setting the project can also turn off (its dashboard rule: both must
  // allow), so with the AND form a PostHog AC-001 hit is at most "dashboard", as PostHog replay
  // findings are: the fixtures' "code" lines read "dashboard" once the marks land. Only PostHog's:
  // another vendor's automatic capture has its own dashboard rule (its fixtures pin it).
  const fixtures = checkLayout(listFixtureTree(FIXTURES_ROOT)).fixtures.filter((f) => f.group === "AC-001" && f.subject === "posthog");
  it("has PostHog's automatic-capture fixtures to check", () => expect(fixtures.length).toBeGreaterThan(0));
  for (const f of fixtures) {
    it(`${f.rel} keeps its expectation, at most "dashboard"`, () => {
      const { got, want } = fixtureLines(f.rel);
      expect(got).toEqual(want.map((l) => l.replace(/^AC-001 code /, "AC-001 dashboard ")));
    });
  }
});

describe("the knowledge-base check of activatesOnly", () => {
  const sentryJson = (): Record<string, unknown> & { options: Record<string, unknown>[] } => JSON.parse(JSON.stringify(kb.vendors.find((v) => v.vendor === "sentry")));
  it("accepts it on an option another option of the same concern is activated by", () => {
    const v = sentryJson();
    (v.options.find((o) => o["id"] === "replay.networkDetailAllowUrls") as Record<string, unknown>)["activatesOnly"] = true;
    expect(validateKbVendor(v).filter((i) => i.pointer.includes("activatesOnly"))).toEqual([]);
  });
  it("rejects it on an option nothing of its concern is activated by, and a value other than true", () => {
    const v = sentryJson();
    (v.options.find((o) => o["id"] === "replay.networkDetailDenyUrls") as Record<string, unknown>)["activatesOnly"] = true;
    (v.options.find((o) => o["id"] === "replay.networkDetailAllowUrls") as Record<string, unknown>)["activatesOnly"] = false;
    expect(validateKbVendor(v).filter((i) => i.pointer.includes("activatesOnly")).map((i) => i.message).sort()).toEqual(["must be true when present", "no option of the same concern, no data call and no marker is activated by it"]);
  });
});
