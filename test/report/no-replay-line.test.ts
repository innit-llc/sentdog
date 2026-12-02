// A product with no replay setting in the knowledge base (an ad tag) prints no "replay:" text on
// its vendor heading, for one setup and for several (it has no recording to describe). A product with
// a replay setting keeps the line. Display only; findings are the same.

import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { defaultConfig } from "../../src/config/config.ts";
import { runScanChecked } from "../../src/pipeline.ts";
import { renderPrettyScan } from "../../src/report/pretty.ts";
import { RULES } from "../../src/rules/index.ts";
import { tempDir, writeTree, type TreeSpec } from "../harness/tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function render(spec: TreeSpec): string {
  const root = tempDir("noreplayline");
  dirs.push(root);
  writeTree(root, spec);
  const run = runScanChecked({ target: root, config: defaultConfig(), experimental: false });
  return renderPrettyScan(run.report, { color: false, elapsedMs: null }, { rules: RULES, ...(run.inits === undefined ? {} : { inits: run.inits }), ...(run.notes === undefined ? {} : { notes: run.notes }) });
}

const LOADER = '<script async src="https://s.pinimg.com/ct/core.js"></script>';

function page(body: string): string {
  return ["<!doctype html>", "<html>", "  <head>", `    ${LOADER}`, "    <script>", body, "    </script>", "  </head>", "  <body></body>", "</html>", ""].join("\n");
}

describe("No replay line for a product that has no replay", () => {
  it("one setup: the heading says where it sends, with no replay text", () => {
    const out = render({ "index.html": page('      pintrk("load", "2612345678901", { np: "fixture" });') });
    expect(out).toContain("Pinterest Tag");
    expect(out).toContain("sends to:");
    expect(out).not.toMatch(/replay:/);
  });

  it("several setups: each place says where it sends, with no replay text", () => {
    const out = render({ "a.html": page('      pintrk("load", "2612345678901");'), "b.html": page('      pintrk("load", "2612345678902");') });
    expect(out).toContain("set up in 2 places");
    expect(out).toContain("sends to:");
    expect(out).not.toMatch(/replay:/);
  });

  it("a product with a replay setting keeps its replay text", () => {
    const deps = { "posthog-js": "1.420.0" };
    const out = render({
      "package.json": JSON.stringify({ name: "web", private: true, main: "src/main.ts", dependencies: deps }),
      "package-lock.json": JSON.stringify({ name: "web", lockfileVersion: 3, packages: { "": { name: "web", dependencies: deps }, "node_modules/posthog-js": { version: "1.420.0" } } }),
      "src/main.ts": ['import posthog from "posthog-js";', 'posthog.init("phc_fixtureKey0123456789abcdefghijklmnopqrstuv", { api_host: "https://eu.i.posthog.com" });', ""].join("\n"),
    });
    expect(out).toMatch(/replay: /);
  });
});
