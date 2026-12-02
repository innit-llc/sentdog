// AC-002's marker form: a marker on an element is tied to an init the way a call site is
// (RuleInput.initFor; group b's request 4): the vendor's only init in the element's file, else its only
// init whose file one entry loads together with the element's file; else none, at most "unresolved".
// The marker's `exposes` field comes from the bundled knowledge base.

import { rmSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config/config.ts";
import { createTargetFs } from "../../src/io/target-fs.ts";
import { loadKnowledgeBase } from "../../src/kb/load.ts";
import { runScan } from "../../src/pipeline.ts";
import { tempDir, writeTree } from "../harness/tree.ts";

const kb = loadKnowledgeBase();
const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const marker = kb.vendors.find((v) => v.vendor === "posthog")?.markers.find((m) => m.name === "ph-include") as { exposes?: { concern: string }[] } | undefined;

const TOKEN = "phc_TieFixtureToken0123456789abcdefghijklmnopq";
const FORM = `export function Form() {\n  return (\n    <form>\n      <input name="holder" className="ph-include" />\n    </form>\n  );\n}\n`;

function scan(files: Record<string, string>): string[] {
  const root = tempDir("ac-002-tie");
  dirs.push(root);
  const deps = { "posthog-js": "1.450.0" };
  writeTree(root, {
    "package.json": JSON.stringify({ name: "app", version: "1.0.0", private: true, dependencies: deps, main: "src/main.js" }),
    "package-lock.json": JSON.stringify({ name: "app", lockfileVersion: 3, packages: { "": { name: "app", dependencies: deps }, "node_modules/posthog-js": { version: "1.450.0" } } }),
    ...files,
  });
  const report = runScan({ target: root, config: loadConfig(createTargetFs(root), null), experimental: false });
  return report.findings.filter((f) => f.ruleId === "AC-002").map((f) => `${f.certainty} ${f.location.file}:${f.location.startLine}`);
}

describe("AC-002 markers tied across files", () => {
  it("reads a marker the knowledge base says exposes field values", () => {
    expect(marker?.exposes?.some((e) => e.concern === "autocapture.inputs")).toBe(true);
  });

  it("ties a marker in a component the init's entry loads to that init (code)", () => {
    const main = `import posthog from "posthog-js";\nimport { Form } from "./Form.jsx";\nposthog.init("${TOKEN}", { api_host: "https://eu.i.posthog.com" });\nexport const view = Form;\n`;
    expect(scan({ "src/main.js": main, "src/Form.jsx": FORM })).toEqual(["code src/Form.jsx:4"]);
  });

  it("leaves a marker in a file no entry loads with the init untied (unresolved)", () => {
    const main = `import posthog from "posthog-js";\nposthog.init("${TOKEN}", { api_host: "https://eu.i.posthog.com" });\n`;
    expect(scan({ "src/main.js": main, "src/Form.jsx": FORM })).toEqual(["unresolved src/Form.jsx:4"]);
  });

  it("leaves it untied when two inits of the vendor are loaded with it (unresolved)", () => {
    const main = `import posthog from "posthog-js";\nimport { Form } from "./Form.jsx";\nimport "./second.js";\nposthog.init("${TOKEN}", { api_host: "https://eu.i.posthog.com" });\nexport const view = Form;\n`;
    const second = `import posthog from "posthog-js";\nposthog.init("${TOKEN}", { api_host: "https://us.i.posthog.com" }, "second");\n`;
    expect(scan({ "src/main.js": main, "src/second.js": second, "src/Form.jsx": FORM })).toEqual(["unresolved src/Form.jsx:4"]);
  });
});
