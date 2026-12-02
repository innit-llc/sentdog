// KbDataCall.activatedBy: a data call that sends to the vendor only while options of its init
// hold (a plugin the init takes, an event processor passed to it, a project setting). Off at the tied
// init: the call is not read. Not told, or decided by the dashboard: a hit is at most that certain.
// An untied call is dropped only when every init of the vendor has the option off.

import { rmSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config/config.ts";
import { createTargetFs } from "../../src/io/target-fs.ts";
import { loadKnowledgeBase } from "../../src/kb/load.ts";
import { lookupDefault } from "../../src/kb/lookup.ts";
import { validateKbVendor } from "../../src/kb/schema.ts";
import { CONFIG_FILE_NAME } from "../../src/name.ts";
import { runScan } from "../../src/pipeline.ts";
import type { KbLookupKey } from "../../src/types.ts";
import { tempDir, writeTree } from "../harness/tree.ts";

const kb = loadKnowledgeBase();
const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function scan(deps: Record<string, string>, files: Record<string, string>, declared: Record<string, Record<string, string>> | null = null): string[] {
  const root = tempDir("data-call-activation");
  dirs.push(root);
  const packages: Record<string, unknown> = { "": { name: "app", dependencies: deps } };
  for (const [k, v] of Object.entries(deps)) packages[`node_modules/${k}`] = { version: v };
  writeTree(root, {
    "package.json": JSON.stringify({ name: "app", version: "1.0.0", dependencies: deps }),
    "package-lock.json": JSON.stringify({ name: "app", lockfileVersion: 3, packages }),
    ...files,
    ...(declared === null ? {} : { [CONFIG_FILE_NAME]: JSON.stringify({ declared: { dashboard: declared } }) }),
  });
  const report = runScan({ target: root, config: loadConfig(createTargetFs(root), null), experimental: false });
  return report.findings.filter((f) => f.ruleId.startsWith("ID-")).map((f) => `${f.ruleId} ${f.certainty} ${f.location.file}:${f.location.startLine}`);
}

const GB = { "@growthbook/growthbook": "2.2.0" };
const OPT = { "@optimizely/optimizely-sdk": "6.7.1" };
const page = (code: string): string => `<script type="module">\n${code}\n</script>\n`;

describe("a data call that waits for an option of its init", () => {
  it("the plugin's switch read from an expression: at most unresolved", () => {
    const code = `import { GrowthBook } from "@growthbook/growthbook";\nimport { growthbookTrackingPlugin } from "@growthbook/growthbook/plugins";\nconst gb = new GrowthBook({ attributes: { email: account.email }, plugins: [growthbookTrackingPlugin({ enable: settings.tracking })] });`;
    expect(scan(GB, { "index.html": page(code) })).toEqual(["ID-002 unresolved index.html:4"]);
  });
  it("a project setting the dashboard holds, declared on: as certain as code", () => {
    const code = `import { createInstance, createBatchEventProcessor } from "@optimizely/optimizely-sdk";\nconst client = createInstance({ eventProcessor: createBatchEventProcessor() });\nclient.createUserContext(account.id, { email: account.email });`;
    expect(scan(OPT, { "index.html": page(code) })).toEqual(["ID-002 dashboard index.html:4"]);
    expect(scan(OPT, { "index.html": page(code) }, { optimizely: { "opt.datafileAttributes": "true" } })).toEqual(["ID-002 code index.html:4"]);
    expect(scan(OPT, { "index.html": page(code) }, { optimizely: { "opt.datafileAttributes": "false" } })).toEqual([]);
  });
  it("an untied call: dropped only when every init of the vendor has the option off", () => {
    const helper = `import type { GrowthBook } from "@growthbook/growthbook";\nexport function tag(gb: GrowthBook) {\n  gb.setAttributes({ email: account.email });\n}\n`;
    const init = (plugin: boolean): string =>
      page(`import { GrowthBook } from "@growthbook/growthbook";\n${plugin ? 'import { growthbookTrackingPlugin } from "@growthbook/growthbook/plugins";\n' : ""}import { tag } from "./tag.ts";\nconst gb = new GrowthBook({ clientKey: "sdk-x"${plugin ? ", plugins: [growthbookTrackingPlugin()]" : ""} });\ntag(gb);`);
    expect(scan(GB, { "index.html": init(false), "tag.ts": helper })).toEqual([]);
    expect(scan(GB, { "index.html": init(true), "tag.ts": helper })).toEqual(["ID-002 unresolved tag.ts:3"]);
    expect(scan(GB, { "tag.ts": helper })).toEqual(["ID-002 unresolved tag.ts:3"]);
  });
});

describe("the knowledge-base check of a data call's activatedBy", () => {
  const vendorJson = (id: string): Record<string, unknown> & { options: Record<string, unknown>[]; dataCalls: Record<string, unknown>[] } => JSON.parse(JSON.stringify(kb.vendors.find((v) => v.vendor === id)));
  it("accepts an option that only activates and is named by a data call alone", () => {
    expect(validateKbVendor(vendorJson("growthbook")).filter((i) => i.pointer.includes("activate"))).toEqual([]);
  });
  it("rejects an id that names no option, or an option that does not only activate", () => {
    const v = vendorJson("growthbook");
    (v.dataCalls[0] as Record<string, unknown>)["activatedBy"] = ["gb.none"];
    (v.dataCalls[1] as Record<string, unknown>)["activatedBy"] = ["gb.apiHost"];
    expect(validateKbVendor(v).filter((i) => i.pointer.includes("activatedBy")).map((i) => i.message).sort()).toEqual(["gb.apiHost is not an option that only activates (activatesOnly)", "names no option of this vendor: gb.none"]);
  });
});

describe("default rows restricted to a package (R3)", () => {
  const key = (defaultsPackage: string | null, version: string): KbLookupKey => ({
    vendor: "launchdarkly",
    defaultsPackage,
    version: { package: defaultsPackage ?? "unknown", version, range: null, source: { kind: "lockfile", file: "package-lock.json", manager: "npm", formatVersion: "3", line: 1 } },
    delivery: "npm",
    defaultsDate: null,
  });
  it("a row applies only to its packages, read in their own numbers", () => {
    expect(lookupDefault(kb, key("@launchdarkly/node-server-sdk", "9.17.1"), "ld.server.sendEvents")).toMatchObject({ found: "exact", value: true });
    expect(lookupDefault(kb, key("launchdarkly-node-server-sdk", "7.0.4"), "ld.server.sendEvents")).toMatchObject({ found: "exact", value: true });
    expect(lookupDefault(kb, key("launchdarkly-node-server-sdk", "9.17.1"), "ld.server.sendEvents")).toMatchObject({ found: "none" });
    expect(lookupDefault(kb, key(null, "9.17.1"), "ld.server.sendEvents")).toMatchObject({ found: "none" });
  });
});

describe("a (name, value) data call that sets the field directly (R4)", () => {
  it("is read at the certainty of its name; one that collects fields on an object stays unresolved", () => {
    const code = `import flagsmith from "flagsmith";\nflagsmith.init({ environmentID: "env" });\nflagsmith.setTrait("email", account.email);`;
    expect(scan({ flagsmith: "10.0.0" }, { "index.html": page(code) })).toEqual(["ID-002 code index.html:4"]);
  });
  it("the knowledge base takes a field named by the name argument only on a call with one", () => {
    const v = JSON.parse(JSON.stringify(kb.vendors.find((x) => x.vendor === "flagsmith"))) as { dataCalls: Record<string, unknown>[] };
    (v.dataCalls.find((c) => c["method"] === "setTraits") as Record<string, unknown>)["fields"] = { sets: true };
    expect(validateKbVendor(v).filter((i) => i.pointer.includes("fields")).map((i) => i.message)).toEqual(["true only on a call with nameArgIndex (the name argument names the field)"]);
  });
});
