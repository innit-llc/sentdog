// One path for project values (run by the shards fetched-as-declared-<n>.test.ts): for every fixture,
// the findings and the exit code with fetched settings S equal those with the same S written in
// `declared.dashboard`, except the certainty label ("remote"
// for "code") and the provenance (the time and the URL for the file and line). A cap the declared path
// has (code the scan cannot read, a version that does not read a field, recording off) therefore
// applies to a fetched value by construction (src/effective, projectValue).
//
// S is given to every PostHog web setup of the fixture (remoteSetups), as if fetched for each (no request
// is made); the declared side is what S gives each setup (fetchedDashboardValues), written in the
// configuration file's format and read back by the configuration loader. A fixture without a PostHog setup has no
// setup S can reach, so the two runs are the same run there: it is counted and not scanned twice. A
// fixture none of whose files (its own and the _project/ copied beside it) holds the text "posthog" has
// none (every PostHog init shape imports a module, or calls a global, of that name), so it is not
// materialised either. The fixtures are split in shards (one test file each) to run in parallel.

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { exitCodeFor } from "../../src/cli/exit.ts";
import { loadConfig } from "../../src/config/config.ts";
import { fetchedDashboardValues } from "../../src/effective/effective.ts";
import { createTargetFs } from "../../src/io/target-fs.ts";
import { loadKnowledgeBase } from "../../src/kb/load.ts";
import { runInventory, runScan } from "../../src/pipeline.ts";
import { remoteSetups } from "../../src/remote/plan.ts";
import { RULES } from "../../src/rules/index.ts";
import type { Finding, RemoteSiteResult, ToolConfig } from "../../src/types.ts";
import { FIXTURE_CONFIG, KB_GAPS, checkLayout, fixtureConfig, listFixtureTree, materialise, type Fixture } from "../harness/fixtures.ts";
import { FIXTURES_ROOT } from "../harness/paths.ts";
import { tempDir } from "../harness/tree.ts";

/** The handful of project settings (the response's `sessionRecording`). */
const SETTINGS: readonly (readonly [string, false | Record<string, unknown>])[] = [
  ["recording off", false],
  ["masking off", { masking: { maskAllInputs: false, maskTextSelector: "", blockSelector: "", maskAllElementAttributes: false } }],
  ["sampling 0", { sampleRate: "0.00" }],
  ["sampling 0.1", { sampleRate: "0.10" }],
  ["network on", { networkPayloadCapture: { recordHeaders: true, recordBody: true } }],
];

const kb = loadKnowledgeBase();
const layout = checkLayout(listFixtureTree(FIXTURES_ROOT));

/** A finding as the comparison reads it: everything but the provenance, the label "remote" read as "code". */
function shown(f: Finding): string {
  const certainty = f.certainty === "remote" ? "code" : f.certainty;
  return `${f.ruleId} ${certainty} ${f.severity} ${f.status} ${f.concern} ${f.location.file}:${f.location.startLine}:${f.location.startColumn}`;
}

function outcome(findings: readonly Finding[]): { findings: string[]; exit: number; exitLow: number } {
  return { findings: findings.map(shown).sort(), exit: exitCodeFor(findings, "error", RULES), exitLow: exitCodeFor(findings, "note", RULES) };
}

/** `value` in the configuration file's format (declared values are strings). */
function declaredText(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value);
}

/** The fixture's configuration with `values` added to declared.dashboard.posthog (what it declares itself wins), read back by the loader. */
function declaredConfig(target: string, values: Record<string, unknown>): ToolConfig {
  const own = path.join(target, FIXTURE_CONFIG);
  const raw = (existsSync(own) ? JSON.parse(readFileSync(own, "utf8")) : {}) as { declared?: { dashboard?: Record<string, Record<string, string>> } };
  const dashboard = { ...(raw.declared?.dashboard ?? {}) };
  const posthog: Record<string, string> = {};
  for (const [id, v] of Object.entries(values)) posthog[id] = declaredText(v);
  dashboard["posthog"] = { ...posthog, ...(dashboard["posthog"] ?? {}) };
  const dir = tempDir("declared");
  const file = path.join(dir, "declared.json");
  writeFileSync(file, JSON.stringify({ ...raw, declared: { ...(raw.declared ?? {}), dashboard } }));
  return loadConfig(createTargetFs(target), file);
}

/** Whether any file of the fixture, or of the _project/ copied beside a single-file fixture, holds "posthog". */
function mentionsPosthog(f: Omit<Fixture, "abs">): boolean {
  const holds = (abs: string): boolean => {
    if (statSync(abs).isDirectory()) return readdirSync(abs).some((n) => holds(path.join(abs, n)));
    return /posthog/i.test(readFileSync(abs, "latin1"));
  };
  if (holds(path.join(FIXTURES_ROOT, ...f.rel.split("/")))) return true;
  if (f.isDir) return false;
  for (const project of [path.join(FIXTURES_ROOT, f.group, f.subject, "_project"), path.join(FIXTURES_ROOT, f.group, "_project")]) {
    if (existsSync(project)) return holds(project);
  }
  return false;
}

/** The comparison for the fixtures whose index is `shard` modulo `of`. */
export function runShard(shard: number, of: number): void {
  describe(`fetched settings take the path declared dashboard values take, on every fixture (shard ${shard + 1} of ${of})`, () => {
    const counts = { fixtures: 0, notNamed: 0, withPosthog: 0, compared: 0, setupsDisagree: 0 };
    const mine = layout.fixtures.filter((f, i) => i % of === shard && KB_GAPS[f.rel] === undefined);

    for (const f of mine) {
      it(f.rel, () => {
        counts.fixtures++;
        if (!mentionsPosthog(f)) {
          counts.notNamed++;
          return;
        }
        const target = materialise(FIXTURES_ROOT, f);
        const config = fixtureConfig(target);
        const run = runInventory({ target, config, experimental: false });
        // The setups the feature fetches for (PostHog's browser SDK; its server SDK records nothing).
        const setups = remoteSetups(run.report.inits);
        if (setups.length === 0) return;
        counts.withPosthog++;
        for (const [, sessionRecording] of SETTINGS) {
          const sites: Record<string, RemoteSiteResult> = {};
          for (const i of setups) sites[i.site.id] = { fetched: true, fetchedAt: "2026-01-01T00:00:00Z", url: "https://example.invalid/array/phc_ab…yz/config", keyFrom: "cli", sessionRecording };
          const fetchedConfig: ToolConfig = { ...config, remote: { sites } };
          const perSetup = setups.map((i) => fetchedDashboardValues(i.site, i.key, kb, fetchedConfig));
          const values = perSetup[0] ?? {};
          if (perSetup.some((v) => JSON.stringify(v) !== JSON.stringify(values))) {
            counts.setupsDisagree++;
            continue;
          }
          const fetched = outcome(runScan({ target, config: fetchedConfig, experimental: false }).findings);
          const declared = outcome(runScan({ target, config: declaredConfig(target, values), experimental: false }).findings);
          expect(fetched).toEqual(declared);
          counts.compared++;
        }
      });
    }

    it("compared every fixture of the shard that has a PostHog setup, under each setting", () => {
      // Runs last in this file: the per-fixture tests above have filled the counts.
      expect(counts.fixtures).toBe(mine.length);
      expect(counts.withPosthog).toBeGreaterThan(0);
      expect(counts.compared + counts.setupsDisagree).toBe(counts.withPosthog * SETTINGS.length);
      expect(counts.setupsDisagree).toBe(0);
    });
  });
}
