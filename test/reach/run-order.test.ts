// A top-level require() runs where it is written, and a page
// written on one line orders its script blocks by offset, not by line.

import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { defaultConfig } from "../../src/config/config.ts";
import { runInventory } from "../../src/pipeline.ts";
import { tempDir, writeTree } from "../harness/tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const SB = { "@sentry/browser": "10.30.0" };
const DSN = "https://public@o1.ingest.example.io/1";

function replayEnabled(files: Record<string, string>, main: string): string {
  const root = tempDir("run-order");
  dirs.push(root);
  writeTree(root, {
    "package.json": JSON.stringify({ name: "app", version: "1.0.0", main, dependencies: SB }),
    "package-lock.json": JSON.stringify({ name: "app", lockfileVersion: 3, packages: { "": { name: "app", dependencies: SB }, "node_modules/@sentry/browser": { version: "10.30.0" } } }),
    ...files,
  });
  const run = runInventory({ target: root, config: defaultConfig(), experimental: false });
  const init = run.report.inits.find((i) => i.site.untiedCall !== true && i.site.shapeId === "sentry-init");
  const s = init?.effective.find((e) => e.concern === "replay.enabled");
  return `${s?.state} ${s?.certainty}`;
}

const CJS_INIT = `const Sentry = require("@sentry/browser");\nSentry.init({ dsn: "${DSN}", integrations: [Sentry.replayIntegration({ maskAllText: false })] });\n`;

describe("NEW-Y: a top-level require() is placed where it is written", () => {
  it("a start written before the require of the init's module does not count", () => {
    const got = replayEnabled({ "src/init.js": CJS_INIT, "src/main.js": `const Sentry = require("@sentry/browser");\nSentry.getReplay()?.start();\nrequire("./init.js");\n` }, "src/main.js");
    expect(got).not.toBe("exposed code");
  });
  it("a start written after the require of the init's module counts", () => {
    const got = replayEnabled({ "src/init.js": CJS_INIT, "src/main.js": `const Sentry = require("@sentry/browser");\nrequire("./init.js");\nSentry.getReplay()?.start();\n` }, "src/main.js");
    expect(got).toBe("exposed code");
  });
});

describe("NEW-Z: a page on one line orders its blocks by offset", () => {
  const init = `<script type="module">import * as Sentry from "@sentry/browser"; Sentry.init({ dsn: "${DSN}", integrations: [Sentry.replayIntegration({ maskAllText: false })] });</script>`;
  const start = `<script>Sentry.getReplay().start();</script>`;
  it("a classic start block after a module init block runs first: the same as on separate lines", () => {
    const oneLine = replayEnabled({ "index.html": `<!doctype html><html><body>${init}${start}</body></html>\n` }, "index.js");
    const lines = replayEnabled({ "index.html": `<!doctype html><html><body>\n${init}\n${start}\n</body></html>\n` }, "index.js");
    expect(oneLine).toBe(lines);
    expect(oneLine).not.toBe("exposed code");
  });
});
