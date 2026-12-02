// The class "no high-certainty conclusion without positive evidence", end to end through the
// pipeline on trees written from scratch (npm v3 lockfiles): two trees an earlier review found unproven and one more
// of each kind. Asserts only what the inventory shows for the init sites.

import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { defaultConfig } from "../../src/config/config.ts";
import { runInventory } from "../../src/pipeline.ts";
import type { ResolvedInit } from "../../src/types.ts";
import { tempDir, writeTree } from "../harness/tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function project(pkgName: string, version: string, files: Record<string, string>): Record<string, string> {
  const pkg = { name: "app", private: true, main: "src/main.js", dependencies: { [pkgName]: version } };
  const lock = { name: "app", lockfileVersion: 3, requires: true, packages: { "": { name: "app", dependencies: { [pkgName]: version } }, [`node_modules/${pkgName}`]: { version } } };
  return { "package.json": JSON.stringify(pkg, null, 2), "package-lock.json": JSON.stringify(lock, null, 2), ...files };
}

function inits(tree: Record<string, string>): ResolvedInit[] {
  const root = tempDir("unknown-e2e-");
  dirs.push(root);
  writeTree(root, tree);
  return runInventory({ target: root, config: defaultConfig(), experimental: false }).report.inits as ResolvedInit[];
}

const HIGH = new Set(["code", "sdk-default"]);
const confident = (i: ResolvedInit) => i.effective.filter((s) => s.concern !== "key.embedded" && s.state !== "protected" && HIGH.has(s.certainty)).map((s) => s.concern);

describe("end to end: an off switch one release past the last checked one (same major: it holds) and on the next major (unknown)", () => {
  const off = `import * as Sentry from "@sentry/browser";\nimport { replayIntegration } from "@sentry/browser";\nimport { DSN, ON } from "./consts.js";\nSentry.init({ dsn: DSN, enabled: ON, replaysSessionSampleRate: 1, integrations: [replayIntegration({ maskAllText: false })] });\n`;
  const consts = `export const DSN = "";\nexport const ON = false;\n`;
  it("@sentry/browser 11.18.0 with an empty DSN and `enabled: false` through constants: off, nothing at code", () => {
    const [i] = inits(project("@sentry/browser", "11.18.0", { "src/main.js": off, "src/consts.js": consts }));
    expect(i?.enablement.sdk).toBe("disabled");
    expect(confident(i as ResolvedInit)).toEqual([]);
    expect(i?.effective.find((s) => s.concern === "replay.text")?.certainty).toBe("unresolved");
  });
  it("the same on 12.0.0 (a major nobody checked): unknown, nothing at code", () => {
    const [i] = inits(project("@sentry/browser", "12.0.0", { "src/main.js": off, "src/consts.js": consts }));
    expect(i?.enablement.sdk).toBe("unknown");
    expect(confident(i as ResolvedInit)).toEqual([]);
    expect(i?.effective.find((s) => s.concern === "replay.text")?.certainty).toBe("unresolved");
  });
  it("the same at 10.78.0 is off", () => {
    expect(inits(project("@sentry/browser", "10.78.0", { "src/main.js": off, "src/consts.js": consts }))[0]?.enablement.sdk).toBe("disabled");
  });
  it("posthog-js 1.455.0 with an empty token: off (same major); 2.0.0: unknown", () => {
    const main = `import posthog from "posthog-js";\nposthog.init("", { api_host: "https://eu.i.posthog.com", session_recording: { maskAllInputs: false } });\n`;
    const [i] = inits(project("posthog-js", "1.455.0", { "src/main.js": main }));
    expect(i?.enablement.sdk).toBe("disabled");
    expect(confident(i as ResolvedInit)).toEqual([]);
    const [j] = inits(project("posthog-js", "2.0.0", { "src/main.js": main }));
    expect(j?.enablement.sdk).toBe("unknown");
    expect(confident(j as ResolvedInit)).toEqual([]);
  });
});

describe("B2 end to end: a recorder added through an accessor", () => {
  const main = `import * as Sentry from "@sentry/browser";\nimport "./late.js";\nSentry.init({ dsn: "https://k@o1.ingest.example.test/1", replaysSessionSampleRate: 1.0, integrations: [Sentry.browserTracingIntegration()] });\n`;
  const late = `import * as Sentry from "@sentry/browser";\nSentry.getClient()?.addIntegration(Sentry.replayIntegration({ maskAllText: false }));\n`;
  it("neither the init nor the standalone integration says 'recording impossible'", () => {
    const list = inits(project("@sentry/browser", "11.17.0", { "src/main.js": main, "src/late.js": late }));
    expect(list.length).toBeGreaterThanOrEqual(1);
    for (const i of list) {
      expect([i.site.shapeId, i.enablement.replay]).toEqual([i.site.shapeId, "unknown"]);
      expect([i.site.shapeId, confident(i).filter((c) => c.startsWith("replay."))]).toEqual([i.site.shapeId, []]);
      const text = i.effective.find((s) => s.concern === "replay.text");
      expect([i.site.shapeId, text?.state === "protected" && text.certainty === "code"]).toEqual([i.site.shapeId, false]);
    }
  });
  it("with no adder anywhere and every element named by the knowledge base, the literal list proves the recorder absent", () => {
    const named = main.replace('import "./late.js";\n', "").replace("Sentry.browserTracingIntegration()", "Sentry.feedbackIntegration()");
    const [i] = inits(project("@sentry/browser", "11.17.0", { "src/main.js": named }));
    expect(i?.enablement.replay).toBe("impossible");
  });
  it("closed world: one element the knowledge base does not name leaves the recorder's absence unknown", () => {
    const [i] = inits(project("@sentry/browser", "11.17.0", { "src/main.js": main.replace('import "./late.js";\n', "") }));
    expect(i?.enablement.replay).toBe("unknown");
  });
  it("a v7 recorder built with `new Replay()` in another file keeps the init's recording unknown", () => {
    const v7main = `import * as Sentry from "@sentry/browser";\nSentry.init({ dsn: "https://k@o1.ingest.example.test/1", replaysSessionSampleRate: 1.0, integrations: [] });\n`;
    const v7late = `import { Replay } from "@sentry/browser";\nexport const r = new Replay({ maskAllText: false });\n`;
    const list = inits(project("@sentry/browser", "7.60.0", { "src/main.js": v7main, "src/late.js": v7late }));
    const init = list.find((i) => i.site.shapeId === "sentry-init");
    expect(init?.enablement.replay).toBe("unknown");
  });
});
