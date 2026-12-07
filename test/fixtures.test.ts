// The fixture suite: layout, markers, and each fixture scanned in process and compared exactly with
// its markers. With no fixtures yet, only the layout and marker self-tests run.

import { describe, expect, it } from "vitest";
import { runInventory, runScan } from "../src/pipeline.ts";
import { existsSync } from "node:fs";
import path from "node:path";
import { FIXTURE_CONFIG, KB_GAPS, checkLayout, collectMarkers, fixtureConfig, fixtureRemote, listFixtureTree, materialise, parseFixtureName, parseMarkers, type HiddenText } from "./harness/fixtures.ts";
import { FIXTURES_ROOT } from "./harness/paths.ts";
import { markersLeftIn } from "./harness/secret-values.ts";
import { orSkipStub } from "./harness/run-bundle.ts";
import { runCli } from "./report/ci-tree.ts";

/** The expect-hidden texts any output of any command holds (scan and inventory, every format; empty: none). */
function shownHidden(target: string, hidden: readonly HiddenText[]): string[] {
  if (hidden.length === 0) return [];
  const config = existsSync(path.join(target, FIXTURE_CONFIG)) ? ["--config", path.join(target, FIXTURE_CONFIG)] : [];
  const runs = [
    ["scan", "--format", "json"],
    ["scan", "--format", "sarif"],
    ["scan", "--format", "md"],
    ["scan", "--verbose"],
    ["inventory", "--format", "json"],
    ["inventory", "--verbose"],
  ].map((args) => runCli([...args, "--target", target, ...config]));
  const text = runs.map((r) => `${r.out}\n${r.err}\n${r.written.map((w) => w.text).join("\n")}`).join("\n");
  return hidden.filter((h) => text.includes(h.text)).map((h) => `${h.file}:${h.line} ${h.text.length} characters shown`);
}

describe("fixture layout: the checker catches what it is meant to catch", () => {
  it("parses names", () => {
    expect(parseFixtureName("hit-mask-all-text-false.ts")).toEqual({ kind: "hit", slug: "mask-all-text-false", variant: null, ext: "ts" });
    expect(parseFixtureName("hit-mask-off.mut-reflow.tsx")).toEqual({ kind: "hit", slug: "mask-off", variant: "reflow", ext: "tsx" });
    expect(parseFixtureName("ok-in-test-folder.test.ts")?.ext).toBe("test.ts");
    expect(parseFixtureName("hit-split-across-files.mut-restructure")).toEqual({ kind: "hit", slug: "split-across-files", variant: "restructure", ext: "" });
    expect(parseFixtureName("Hit-x.ts")).toBeNull();
    expect(parseFixtureName("hit-x.mut-other.ts")).toBeNull();
  });

  it("reports a missing variant, an orphan variant, a misplaced later-* and a bad group", () => {
    const { problems } = checkLayout([
      { rel: "SR-001/sentry/hit-a.ts", isDir: false },
      { rel: "SR-001/sentry/hit-a.mut-rename.ts", isDir: false },
      { rel: "SR-001/sentry/hit-a.mut-reflow.ts", isDir: false },
      { rel: "SR-001/sentry/ok-b.mut-rename.ts", isDir: false },
      { rel: "SR-001/sentry/later-c.ts", isDir: false },
      { rel: "replay/sentry/ok-d.ts", isDir: false },
      { rel: "SR-001/sentry/_project", isDir: true },
      { rel: "_init/posthog/hit-e.ts", isDir: false },
    ]);
    expect(problems.map((p) => `${p.path}: ${p.problem}`)).toEqual([
      "SR-001/sentry/hit-a: missing variant .mut-restructure",
      "SR-001/sentry/later-c.ts: later-* fixtures belong under _init",
      "SR-001/sentry/ok-b: variant without its original",
      "SR-001/sentry/ok-b.mut-rename.ts: only hit-* fixtures have variants",
      'replay/sentry/ok-d.ts: group "replay" is not a rule id, _init or _presence',
    ]);
  });

  it("parses markers in every comment syntax and rejects a malformed one", () => {
    const text = [
      "Sentry.replayIntegration({ maskAllText: false }); // expect: SR-001 code",
      "{/* expect: SR-003 sdk-default */}",
      "<div class=\"x\"></div> <!-- expect-init: posthog posthog-init -->",
      "KEY=phc_x # expect: SH-002 code",
      "posthog.startSessionRecording(); /* expect-later: startSessionRecording */",
      "// expect: SR-001 certain",
      "maskAllText: false, // expect: SR-001 code suppressed",
    ].join("\n");
    const { expectations, problems } = parseMarkers("a.tsx", text);
    expect(expectations).toEqual([
      { marker: "expect", ruleId: "SR-001", certainty: "code", file: "a.tsx", line: 1 },
      { marker: "expect", ruleId: "SR-003", certainty: "sdk-default", file: "a.tsx", line: 2 },
      { marker: "expect-init", vendor: "posthog", shapeId: "posthog-init", file: "a.tsx", line: 3 },
      { marker: "expect", ruleId: "SH-002", certainty: "code", file: "a.tsx", line: 4 },
      { marker: "expect-later", method: "startSessionRecording", file: "a.tsx", line: 5 },
      { marker: "expect", ruleId: "SR-001", certainty: "code", suppressed: true, file: "a.tsx", line: 7 },
    ]);
    expect(problems).toEqual(['a.tsx:6: "expect: <RULE-ID> <certainty>" expected']);
  });
});

const layout = checkLayout(listFixtureTree(FIXTURES_ROOT));

describe("fixture layout of test/fixtures", () => {
  it("has no layout problem", () => {
    expect(layout.problems).toEqual([]);
  });
});

describe("fixtures", () => {
  it(`lists ${layout.fixtures.length} fixtures`, () => {
    expect(layout.fixtures.length).toBeGreaterThanOrEqual(0);
  });

  for (const f of layout.fixtures) {
    it(f.rel, (ctx) => {
      if (KB_GAPS[f.rel] !== undefined) ctx.skip(KB_GAPS[f.rel]);
      const target = materialise(FIXTURES_ROOT, f);
      // Every synthetic key marker is replaced in the copy scanned: one left (malformed) fails here.
      expect(markersLeftIn(target)).toEqual([]);
      const { expectations, problems, hidden } = collectMarkers(target);
      expect(problems).toEqual([]);
      // A secret written on an expect-hidden line is in no output of any command (src/report/redact.ts).
      expect(shownHidden(target, hidden)).toEqual([]);
      if (f.name.kind === "ok" || f.group === "_presence") expect(expectations).toEqual([]);
      else expect(expectations.length).toBeGreaterThan(0);
      // A fixture declares product facts (consentRequired, requireRegion, distribution, dashboard
      // values) in its _config.json, read in the configuration file's format.
      // A fixture's project settings (_remote.json), as if fetched with --resolve-remote.
      const config = fixtureRemote(target, fixtureConfig(target));

      if (f.group === "_init") {
        const run = orSkipStub(ctx, () => runInventory({ target, config, experimental: false }));
        // A later call tied to no init (InitSite.untiedCall) keeps a site of its own, but it is no
        // init: only its later call is listed (expect-later on its line, never expect-init).
        const got = run.report.inits.flatMap((i) => [
          ...(i.site.untiedCall === true ? [] : [`init ${i.site.vendor} ${i.site.shapeId} ${i.site.location.file}:${i.site.location.startLine}`]),
          ...i.site.laterCalls.map((c) => `later ${c.method} ${c.location.file}:${c.location.startLine}`),
        ]);
        const want = expectations.map((e) =>
          e.marker === "expect-init"
            ? `init ${e.vendor} ${e.shapeId} ${e.file}:${e.line}`
            : e.marker === "expect-later"
              ? `later ${e.method} ${e.file}:${e.line}`
              : `finding marker in _init: ${e.file}:${e.line}`,
        );
        expect([...got].sort()).toEqual([...want].sort());
        return;
      }

      if (f.group === "_presence") {
        // A product the release lists but does not judge is seen (hit) or not (ok), never judged. A
        // judged vendor whose project also uses a form its judged file does not read is one judged entry
        // naming those forms: a hit with a slug starting "also-judged". A judged vendor used only through
        // its own setup's forms (a loader, a call on its global) with no setup call found is one judged
        // entry, used without setup: a slug starting "without-setup". A judged vendor set up where its
        // loader is, and nothing else: a slug starting "own-setup" (its own loader is never also used).
        const report = orSkipStub(ctx, () => runScan({ target, config, experimental: false }));
        expect(expectations.map((e) => `${e.marker} ${e.file}:${e.line}`)).toEqual([]);
        expect(report.findings.map((x) => `${x.ruleId} ${x.location.file}:${x.location.startLine}`)).toEqual([]);
        const shown = report.vendors.map((v) => `${v.vendor} ${v.judged ? `judged${(v.usedWithoutInit ?? []).length > 0 ? " without-setup" : ""}${(v.alsoUsedNotJudged ?? []).length > 0 ? " also-used" : ""}` : "present"}`);
        const slug = f.name.slug;
        const want = f.name.kind !== "hit" ? [] : slug.startsWith("also-judged") ? [`${f.subject} judged also-used`] : slug.startsWith("without-setup") ? [`${f.subject} judged without-setup`] : slug.startsWith("own-setup") ? [`${f.subject} judged`] : [`${f.subject} present`];
        expect(shown).toEqual(want);
        return;
      }

      const report = orSkipStub(ctx, () => runScan({ target, config, experimental: false }));
      const got = report.findings.map((x) => `${x.ruleId} ${x.certainty}${x.status === "suppressed" ? " suppressed" : ""} ${x.location.file}:${x.location.startLine}`);
      const want = expectations.map((e) => (e.marker === "expect" ? `${e.ruleId} ${e.certainty}${e.suppressed === true ? " suppressed" : ""} ${e.file}:${e.line}` : `init marker outside _init: ${e.file}:${e.line}`));
      expect([...got].sort()).toEqual([...want].sort());
    });
  }
});
