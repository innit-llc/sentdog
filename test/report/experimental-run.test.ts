// Experimental rules through the whole scan: a guess from names ("heuristic") of a rule that is not
// experimental is in the output only when the run has --experimental, and the rules see the run's
// flag (the CLI flag or the configuration file's), not only the configuration file's value.

import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { defaultConfig } from "../../src/config/config.ts";
import { runScan } from "../../src/pipeline.ts";
import type { Rule, RuleHit, RuleId } from "../../src/types.ts";
import { tempDir, writeTree } from "../harness/tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const seen: boolean[] = [];

/** A test rule: one "heuristic" hit at the first line of the page; records the flag it was given. */
const GUESS: Rule = {
  id: "ID-901" as RuleId,
  title: "Test rule: a guess from names",
  concern: "identity.userId",
  experimental: false,
  severity: "warning",
  looksAt: "",
  why: "",
  remediation: "",
  evaluate(input) {
    seen.push(input.config.experimental);
    const hit: RuleHit = {
      ruleId: "ID-901" as RuleId,
      initId: null,
      vendor: "posthog",
      concern: "identity.userId",
      severity: "warning",
      certainty: "heuristic",
      location: { file: "index.html", startLine: 1, startColumn: 1, endLine: 1, endColumn: 2 },
      effective: null,
      message: { facts: [], inferences: [] },
    };
    return [hit];
  },
};

describe("--experimental reaches the rules and the output stage", () => {
  const root = tempDir("experimental-run");
  dirs.push(root);
  writeTree(root, { "index.html": "<!doctype html>\n<p>page</p>\n" });

  it("without it, the guess is left out; with it, the guess is shown", () => {
    seen.length = 0;
    expect(runScan({ target: root, config: defaultConfig(), experimental: false }, [GUESS]).findings).toEqual([]);
    const shown = runScan({ target: root, config: defaultConfig(), experimental: true }, [GUESS]).findings;
    expect(shown.map((f) => `${f.ruleId} ${f.certainty}`)).toEqual(["ID-901 heuristic"]);
    expect(seen).toEqual([false, true]);
  });
});
