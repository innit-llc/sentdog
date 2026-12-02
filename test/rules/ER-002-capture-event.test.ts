// ER-002 reads every capture call the knowledge base marks `errorReport` (a message and a raw event
// carry request data as an error does). `captureMessage` has a verified row (fixtures
// ER-002/sentry/hit-capture-message-extra), and so has `captureEvent` (argument 0, `extra` and
// `contexts`): ER-002 reads it from the knowledge base, and reports nothing without a row.

import { rmSync } from "node:fs";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config/config.ts";
import { createTargetFs } from "../../src/io/target-fs.ts";
import { loadKnowledgeBase } from "../../src/kb/load.ts";
import { runScan } from "../../src/pipeline.ts";
import type { KbVendor } from "../../src/types.ts";
import { tempDir, writeTree } from "../harness/tree.ts";

const kb = loadKnowledgeBase();
const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const sentry = kb.vendors.find((v) => v.vendor === "sentry") as KbVendor;
const original = sentry.dataCalls;
afterEach(() => {
  sentry.dataCalls = original;
});

function scan(): string[] {
  const root = tempDir("er-002-event");
  dirs.push(root);
  const deps = { "@sentry/browser": "11.17.0" };
  writeTree(root, {
    "package.json": JSON.stringify({ name: "app", version: "1.0.0", dependencies: deps }),
    "package-lock.json": JSON.stringify({ name: "app", lockfileVersion: 3, packages: { "": { name: "app", dependencies: deps }, "node_modules/@sentry/browser": { version: "11.17.0" } } }),
    "index.html": `<script type="module">\nimport * as Sentry from "@sentry/browser";\nSentry.init({ dsn: "https://public@o1.ingest.example.io/1" });\nexport function report(request) {\n  Sentry.captureEvent({ message: "failed", extra: { body: request.body } });\n}\n</script>\n`,
  });
  const report = runScan({ target: root, config: loadConfig(createTargetFs(root), null), experimental: false });
  return report.findings.filter((f) => f.ruleId === "ER-002").map((f) => `${f.certainty} ${f.location.file}:${f.location.startLine}`);
}

describe("ER-002 and captureEvent", () => {
  it("reads the knowledge base's verified captureEvent rows", () => {
    const rows = (sentry.dataCalls ?? []).filter((c) => c.method === "captureEvent");
    expect(rows.map((c) => `${c.argIndex} ${c.property.join(".")} ${c.status} ${String(c.errorReport)}`).sort()).toEqual(["0 contexts verified-code true", "0 extra verified-code true"]);
    expect(scan()).toEqual(["code index.html:5"]);
  });

  it("reports nothing without a row for it", () => {
    sentry.dataCalls = (original ?? []).filter((c) => c.method !== "captureEvent");
    expect(scan()).toEqual([]);
  });
});
