// A plugin's defaults are read in its own package's numbers: an
// analytics init that takes a replay plugin from another package reads the replay options located in
// the plugin's config with the key of the entry package behind the plugin, not with its own key.

import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { defaultConfig } from "../../src/config/config.ts";
import { runScan } from "../../src/pipeline.ts";
import { tempDir, writeTree, type TreeSpec } from "../harness/tree.ts";

const roots: string[] = [];
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});

const ANALYTICS = "@amplitude/analytics-browser";
const PLUGIN = "@amplitude/plugin-session-replay-browser";
const REPLAY = "@amplitude/session-replay-browser";

function tree(main: string, replayVersion: string | null): TreeSpec {
  const packages: Record<string, unknown> = {
    "": { name: "app", version: "1.0.0", dependencies: { [ANALYTICS]: "2.50.0", [PLUGIN]: "1.37.3" } },
    [`node_modules/${ANALYTICS}`]: { version: "2.50.0" },
    [`node_modules/${PLUGIN}`]: replayVersion === null ? { version: "1.37.3" } : { version: "1.37.3", dependencies: { [REPLAY]: `^${replayVersion}` } },
  };
  if (replayVersion !== null) packages[`node_modules/${REPLAY}`] = { version: replayVersion };
  return {
    "package.json": JSON.stringify({ name: "app", version: "1.0.0", private: true, main: "src/main.js", dependencies: { [ANALYTICS]: "2.50.0", [PLUGIN]: "1.37.3" } }),
    "package-lock.json": JSON.stringify({ name: "app", version: "1.0.0", lockfileVersion: 3, requires: true, packages }),
    "src/main.js": main,
  };
}

function scan(spec: TreeSpec): string[] {
  const root = tempDir("integration-key-");
  roots.push(root);
  writeTree(root, spec);
  return runScan({ target: root, config: defaultConfig(), experimental: false }).findings.map((f) => `${f.ruleId} ${f.certainty} ${f.location.file}:${f.location.startLine}`);
}

const MAIN = [
  `import * as amplitude from "${ANALYTICS}";`,
  `import { sessionReplayPlugin } from "${PLUGIN}";`,
  `amplitude.init("project-key", { fetchRemoteConfig: false, autocapture: false });`,
  `amplitude.add(sessionReplayPlugin({ sampleRate: 1 }));`,
  "",
].join("\n");

describe("an integration's options are looked up by the version behind the integration's own package", () => {
  it("the unset mask level default is found through the plugin's replay package (dashboard: the project settings win), at the plugin's call", () => {
    expect(scan(tree(MAIN, "1.53.2"))).toContain("SR-001 dashboard src/main.js:4");
  });
  it("without the replay package in the lockfile no default is read from the analytics package's numbers", () => {
    expect(scan(tree(MAIN, null)).filter((f) => f.startsWith("SR-001"))).not.toContain("SR-001 dashboard src/main.js:4");
  });
  it("a written conservative level is not a finding", () => {
    const written = MAIN.replace("sessionReplayPlugin({ sampleRate: 1 })", 'sessionReplayPlugin({ sampleRate: 1, privacyConfig: { defaultMaskLevel: "conservative" } })');
    expect(scan(tree(written, "1.53.2")).filter((f) => f.startsWith("SR-001"))).toEqual([]);
  });
});
