// The prose guard: the import refuses a default or risky value written as prose where a rule needs a
// machine value (an option whose concern a rule decides from, an activator, a listed header item),
// over every vendor, unless the overlay records why the value cannot be decided. A rule cannot read
// prose, so such an option decides nothing and a finding it should give is hidden. The drafts here
// are synthetic and written for this test.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error -- a plain ESM development script without type declarations
import { runImport, SETTING_CONCERNS } from "../../scripts/kb-import.mjs";
import { PACKAGE_ROOT } from "../harness/paths.ts";
import { tempDir } from "../harness/tree.ts";

const ev = { kind: "tarball", package: "example-tag", version: "1.2.0", file: "dist/tag.js", line: 3, excerpt: "consentRequired = false" };

function option(id: string, concern: string, value: unknown, riskyValues: unknown[], extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    concern,
    where: `example.init(token, { ${id} })`,
    type: "boolean",
    defaults: [{ versions: "1.0.0 - 1.2.0", value, checkedVersions: ["1.0.0", "1.2.0"], status: "verified-code", evidence: [ev] }],
    riskyValues,
    effect: "synthetic",
    dashboard: { canSet: false, precedence: "code only", evidence: [] },
    ...extra,
  };
}

function draft(options: Record<string, unknown>[]): Record<string, unknown> {
  return {
    vendor: "matomo",
    checked: "2026-01-02",
    packages: [{ name: "example-tag", role: "entry", latest: "1.2.0", linesChecked: ["1.0.0", "1.2.0"], weeklyDownloads: null }],
    initShapes: [{ id: "example-init", shape: "example.init(token, { ... })", importFrom: ["example-tag"], configArgIndex: 1 }],
    options,
    markers: [],
    regions: [],
    keys: [],
    scrubbingHooks: [],
    notVisibleFromCode: [],
    openQuestions: [],
  };
}

const MATCH = { "example-init": { match: { kind: "call", exportPaths: [["init"]], globalPaths: [], configArgIndex: 1, keyArgIndex: 0 } } };

function run(options: Record<string, unknown>[], machineOptions: Record<string, unknown> = {}): () => unknown {
  const root = tempDir("kb-prose-");
  const drafts = path.join(root, "drafts");
  const overlay = path.join(root, "overlay");
  mkdirSync(drafts);
  mkdirSync(overlay);
  writeFileSync(path.join(drafts, "matomo.json"), JSON.stringify(draft(options)));
  writeFileSync(path.join(overlay, "matomo.json"), JSON.stringify({ vendor: "matomo", machine: { initShapes: MATCH, options: machineOptions } }));
  return () => runImport({ draftsDir: drafts, overlayDir: overlay });
}

const PROSE_DEFAULT = "tracking starts before any consent call";

describe("the prose guard (kb-import)", () => {
  it("refuses a prose default of an option whose concern a rule decides from", () => {
    expect(run([option("example.requireConsent", "consent.startup", PROSE_DEFAULT, ["unset"])])).toThrow(/written as prose \(1\):\n {2}matomo example.requireConsent \[consent.startup\] \/options\/0\/defaults\/0\/machine/);
  });

  it("accepts it with a machine value or a recorded reason", () => {
    expect(run([option("example.requireConsent", "consent.startup", PROSE_DEFAULT, ["unset"])], { "example.requireConsent": { defaults: { "0": { machine: false } } } })).not.toThrow();
    expect(run([option("example.requireConsent", "consent.startup", PROSE_DEFAULT, ["unset"])], { "example.requireConsent": { defaults: { "0": { machineWhy: "decided per session by the vendor" } } } })).not.toThrow();
  });

  it("refuses a reason that says the work is not done yet", () => {
    for (const why of ["the reading is not built yet", "TODO", "not yet built"]) {
      expect(run([option("example.requireConsent", "consent.startup", PROSE_DEFAULT, ["unset"])], { "example.requireConsent": { defaults: { "0": { machineWhy: why } } } }), why).toThrow(/is not a decision/);
      expect(run([option("example.text", "replay.text", true, ["a value that needs judgement"])], { "example.text": { risky: null, riskyWhy: why } }), why).toThrow(/is not a decision/);
    }
  });

  it("refuses prose risky values on every replay concern; accepts predicates or a recorded reason", () => {
    expect(run([option("example.text", "replay.text", true, ["a value that needs judgement"])])).toThrow(/\/options\/0\/risky: risky values/);
    expect(run([option("example.text", "replay.text", true, ["a value that needs judgement"])], { "example.text": { risky: [{ op: "equals", value: false }] } })).not.toThrow();
    expect(run([option("example.text", "replay.text", true, ["a value that needs judgement"])], { "example.text": { risky: null, riskyWhy: "set only by the dashboard" } })).not.toThrow();
  });

  it("refuses an activator's prose default in a concern no rule judges", () => {
    const urls = option("example.urls", "url.capture", "every request URL", ["any list"], {});
    const bodies = option("example.bodies", "network.bodies", false, [true]);
    expect(run([bodies, urls], { "example.bodies": { activatedBy: ["example.urls"] }, "example.urls": { risky: [{ op: "non-empty" }] } })).toThrow(/example.urls \[url.capture\] \/options\/1\/defaults\/0\/machine/);
    expect(run([bodies, urls], { "example.urls": { risky: [{ op: "non-empty" }] } })).not.toThrow();
  });

  it("leaves rows that never decide: unverified, an option with no risky value, a concern no rule reads", () => {
    const unverified = option("example.requireConsent", "consent.startup", PROSE_DEFAULT, ["unset"]);
    (unverified["defaults"] as Record<string, unknown>[])[0]!["status"] = "unverified";
    expect(run([unverified])).not.toThrow();
    expect(run([option("example.requireConsent", "consent.startup", PROSE_DEFAULT, [])])).not.toThrow();
    expect(run([option("example.cookies", "storage.persistence", PROSE_DEFAULT, ["a value that needs judgement"])])).not.toThrow();
  });

  it("names every concern a rule reads a setting of (settingOf, concernHits) in the guard's list", () => {
    const dir = path.join(PACKAGE_ROOT, "src", "rules");
    const codeOnly: Record<string, string[]> = { "RG-001.ts": ["transport.region", "transport.proxy", "key.embedded"] };
    const covered = (c: string) => SETTING_CONCERNS.includes(c) || c.startsWith("replay.");
    const missing: string[] = [];
    for (const f of readdirSync(dir).filter((x) => /^[A-Z]{2}-\d{3}\.ts$/.test(x))) {
      const src = readFileSync(path.join(dir, f), "utf8");
      if (!/\bsettingOf\(|\bconcernHits\(/.test(src)) continue;
      const own = /\bconcern: "([A-Za-z.]+)"/.exec(src)?.[1] ?? /\bconst CONCERN(?:: Concern)? = "([A-Za-z.]+)"/.exec(src)?.[1];
      expect(own, `${f}: its concern`).toBeDefined();
      const named = [...src.matchAll(/\bsettingOf\(\w+, "([A-Za-z.]+)"\)/g)].map((m) => m[1] as string);
      for (const c of [own as string, ...named]) if (!covered(c) && !(codeOnly[f] ?? []).includes(c)) missing.push(`${f}: ${c}`);
    }
    expect(missing).toEqual([]);
  });
});
