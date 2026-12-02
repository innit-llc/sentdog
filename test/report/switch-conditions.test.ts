// An off switch of the SDK written as a run-time expression is shown as a condition of the init's
// findings (an expression once showed in the inventory only).

import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { defaultConfig } from "../../src/config/config.ts";
import { runScan } from "../../src/pipeline.ts";
import { conditionWording } from "../../src/facts/conditions.ts";
import { tempDir, writeTree } from "../harness/tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function conditionsOf(main: string): string[][] {
  const root = tempDir("switch-conditions");
  dirs.push(root);
  writeTree(root, {
    "package.json": JSON.stringify({ name: "app", main: "src/main.js", dependencies: { "@sentry/browser": "10.30.0" } }),
    "package-lock.json": JSON.stringify({ name: "app", lockfileVersion: 3, packages: { "": { name: "app", dependencies: { "@sentry/browser": "10.30.0" } }, "node_modules/@sentry/browser": { version: "10.30.0" } } }),
    "src/main.js": main,
  });
  const report = runScan({ target: root, config: defaultConfig(), experimental: false });
  return report.findings.map((f) => f.conditions.map((c) => `${conditionWording(c)} @${c.location.startLine}`));
}

describe("an SDK switch written as an expression", () => {
  it("shows the written expression of enabled as a condition of the init's findings", () => {
    const got = conditionsOf(
      [
        'import * as Sentry from "@sentry/browser";',
        "Sentry.init({",
        '  dsn: "https://public@o1.ingest.example.io/1",',
        '  enabled: process.env.NODE_ENV !== "development" && !process.env.CI,',
        "  sendDefaultPii: true,",
        "});",
      ].join("\n"),
    );
    expect(got.length).toBeGreaterThan(0);
    for (const list of got) expect(list.some((c) => c.includes('process.env.NODE_ENV !== "development" && !process.env.CI') && c.endsWith("@4"))).toBe(true);
  });

  it("shows nothing extra for a literal switch value", () => {
    const got = conditionsOf(['import * as Sentry from "@sentry/browser";', 'Sentry.init({ dsn: "https://public@o1.ingest.example.io/1", enabled: true, sendDefaultPii: true });'].join("\n"));
    expect(got.length).toBeGreaterThan(0);
    for (const list of got) expect(list).toEqual([]);
  });

  it("cuts nothing out of other lines for a value read through a name changed after its declaration", () => {
    const got = conditionsOf(
      [
        'import * as Sentry from "@sentry/browser";',
        'const env = { dsn: "" };',
        "Object.assign(env, globalThis.settings);",
        'Sentry.init({ dsn: env.dsn, sendDefaultPii: true });',
      ].join("\n"),
    );
    expect(got.length).toBeGreaterThan(0);
    for (const list of got) expect(list).toEqual([]);
  });
});
