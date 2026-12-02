// InitShapeMatch.addedByInit: an integration the init adds by itself when its own options call
// for it (a mobile replay integration added when a replay sample rate is set). Its absence from a
// literal integration list proves nothing about recording; the init's rates decide. Without the flag,
// a literal list lacking the integration would read as "recording impossible".

import { rmSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config/config.ts";
import { createTargetFs } from "../../src/io/target-fs.ts";
import { loadKnowledgeBase } from "../../src/kb/load.ts";
import { runInventory } from "../../src/pipeline.ts";
import { tempDir, writeTree } from "../harness/tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

/** The replay enablement of the one init of an app whose entry is index.js. */
function replayOf(version: string, script: string): string {
  const root = tempDir("added-by-init");
  dirs.push(root);
  const pkg = "@sentry/react-native";
  const deps = { [pkg]: version };
  writeTree(root, {
    "package.json": JSON.stringify({ name: "app", version: "1.0.0", main: "index.js", dependencies: deps }),
    "package-lock.json": JSON.stringify({ name: "app", lockfileVersion: 3, packages: { "": { name: "app", dependencies: deps }, [`node_modules/${pkg}`]: { version } } }),
    "index.js": `import * as Sentry from "${pkg}";\n${script}\n`,
  });
  const inits = runInventory({ target: root, config: loadConfig(createTargetFs(root), null), experimental: false }).report.inits;
  expect(inits).toHaveLength(1);
  return inits[0]?.enablement?.replay ?? "none";
}

describe("an integration the init adds by itself", () => {
  it("is marked in the bundled knowledge base", () => {
    const v = loadKnowledgeBase().vendors.find((x) => x.vendor === "sentry-react-native");
    const m = v?.initShapes.find((s) => s.id === "srn-mobile-replay-integration")?.match;
    expect(m !== undefined && (m.kind === "call" || m.kind === "new") ? m.addedByInit : null).toBe(true);
  });
  it("a rate with a literal list that leaves it out still records", () => {
    expect(replayOf("8.37.0", "Sentry.init({ replaysSessionSampleRate: 0.5, integrations: [] });")).toBe("possible");
    expect(replayOf("8.37.0", "Sentry.init({ replaysOnErrorSampleRate: 1 });")).toBe("possible");
    expect(replayOf("5.30.0", "Sentry.init({ _experiments: { replaysSessionSampleRate: 1 }, integrations: [] });")).toBe("possible");
  });
  it("no rate: recording appears off, written or not", () => {
    expect(replayOf("8.37.0", "Sentry.init({ integrations: [Sentry.mobileReplayIntegration()] });")).toBe("impossible");
    expect(replayOf("8.37.0", "Sentry.init({ replaysSessionSampleRate: 0, integrations: [] });")).toBe("impossible");
  });
});
