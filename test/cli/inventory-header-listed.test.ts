// Defaults that are the event data an autocapture product exists to collect
// are listed in the inventory header whatever their concern, and never reported (KbOption.listed);
// a header concern's option that code can write (url.capture) is listed only while code leaves it.
// Per item: the value written in code, and the default.

import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { defaultConfig } from "../../src/config/config.ts";
import { runInventory, runScan } from "../../src/pipeline.ts";
import { summarizeVendors } from "../../src/report/assemble.ts";
import { loadKnowledgeBase } from "../../src/kb/load.ts";
import { tempDir, writeTree } from "../harness/tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function project(deps: Record<string, string>, page: string): string {
  const root = tempDir("header-listed");
  dirs.push(root);
  const lockPackages: Record<string, unknown> = { "": { name: "app", dependencies: deps } };
  for (const [name, version] of Object.entries(deps)) lockPackages[`node_modules/${name}`] = { version };
  writeTree(root, {
    "package.json": JSON.stringify({ name: "app", version: "1.0.0", dependencies: deps }),
    "package-lock.json": JSON.stringify({ name: "app", lockfileVersion: 3, packages: lockPackages }),
    "index.html": `<!doctype html>\n<html>\n  <body>\n    <script type="module">\n${page}\n    </script>\n  </body>\n</html>\n`,
  });
  return root;
}

function listed(root: string): string[] {
  const run = runInventory({ target: root, config: defaultConfig(), experimental: false });
  return summarizeVendors(run.report.inits, loadKnowledgeBase()).flatMap((v) => v.listedDefaults);
}

const STATSIG = { "@statsig/js-client": "3.33.8", "@statsig/web-analytics": "3.33.8" };

describe("listed defaults", () => {
  it("an autocapture plugin lists the element text and the full page URL it sends by default", () => {
    const root = project(STATSIG, `import { StatsigClient } from "@statsig/js-client";\nimport { StatsigAutoCapturePlugin } from "@statsig/web-analytics";\nconst client = new StatsigClient("client-fixtureKey0123", { userID: "a1" }, { plugins: [new StatsigAutoCapturePlugin()] });\nclient.initializeAsync();`);
    const lines = listed(root);
    expect(lines.some((l) => l.startsWith("events carry element text ["))).toBe(true);
    expect(lines.some((l) => l.startsWith("events carry full page URLs ["))).toBe(true);
  });

  it("a listed default is never a finding", () => {
    const root = project(STATSIG, `import { runStatsigAutoCapture } from "@statsig/web-analytics";\nimport { StatsigClient } from "@statsig/js-client";\nconst client = new StatsigClient("client-fixtureKey0123", { userID: "a1" });\nrunStatsigAutoCapture(client);\nclient.initializeAsync();`);
    expect(listed(root).some((l) => l.startsWith("events carry element text ["))).toBe(true);
    const report = runScan({ target: root, config: defaultConfig(), experimental: false });
    expect(report.findings.filter((f) => f.concern === "autocapture.text" || f.concern === "url.capture")).toEqual([]);
  });

  it("the client alone (no autocapture plugin) lists neither", () => {
    const root = project(STATSIG, `import { StatsigClient } from "@statsig/js-client";\nconst client = new StatsigClient("client-fixtureKey0123", { userID: "a1" });\nclient.initializeAsync();`);
    expect(listed(root).filter((l) => l.startsWith("events carry element text ["))).toEqual([]);
  });
});

const LD = { "launchdarkly-js-client-sdk": "3.9.7" };

describe("LaunchDarkly fetchGoals (url.capture, a header concern)", () => {
  it("the default is listed: the dashboard's goals decide whether page views and clicks carry the URL", () => {
    const root = project(LD, `import { initialize } from "launchdarkly-js-client-sdk";\nconst client = initialize("0a1b2c3d4e5f60718293a4b5", { kind: "user", key: "anon", anonymous: true });`);
    expect(listed(root)).toContain("events carry full page URLs [depends on dashboard]");
  });

  it("fetchGoals: false written in code is not listed", () => {
    const root = project(LD, `import { initialize } from "launchdarkly-js-client-sdk";\nconst client = initialize("0a1b2c3d4e5f60718293a4b5", { kind: "user", key: "anon", anonymous: true }, { fetchGoals: false });`);
    expect(listed(root).filter((l) => l.startsWith("events carry full page URLs ["))).toEqual([]);
  });

  it("a version outside the checked rows lists nothing", () => {
    const root = project({ "launchdarkly-js-client-sdk": "2.10.0" }, `import { initialize } from "launchdarkly-js-client-sdk";\nconst client = initialize("0a1b2c3d4e5f60718293a4b5", { kind: "user", key: "anon", anonymous: true });`);
    expect(listed(root).filter((l) => l.startsWith("events carry full page URLs ["))).toEqual([]);
  });
});
