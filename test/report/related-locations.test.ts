// A finding's second location (Finding.relatedLocations): ID-001 sits at the written identifier and
// names the call that sends it, in the JSON report, in SARIF (result.relatedLocations, checked
// against the vendored 2.1.0 schema) and on the terminal's path line; the same bytes twice. A
// finding that rests on a default the init sets in motion (KbOption.relatedOnly) sits at the init
// call and names the written values that make the default apply.
import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { validate } from "../harness/json-schema.ts";
import { tempDir, writeTree } from "../harness/tree.ts";
import { runCli } from "./ci-tree.ts";

const SCHEMA = JSON.parse(readFileSync(path.join(import.meta.dirname, "schema", "sarif-schema-2.1.0.json"), "utf8")) as Record<string, unknown>;
const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const PKG = { name: "sample-app", version: "1.0.0", private: true, main: "src/main.js", dependencies: { "posthog-js": "1.450.0" } };
const LOCK = { name: "sample-app", lockfileVersion: 3, packages: { "": { name: "sample-app", dependencies: { "posthog-js": "1.450.0" } }, "node_modules/posthog-js": { version: "1.450.0" } } };

function target(main: string): string {
  const root = tempDir("related");
  dirs.push(root);
  writeTree(root, { "package.json": JSON.stringify(PKG, null, 2), "package-lock.json": JSON.stringify(LOCK, null, 2), "src/main.js": main });
  return root;
}

const APART = [
  'import posthog from "posthog-js";',
  'posthog.init("phc_sampleKey0123456789abcdefghijklmnopqrstuv", { api_host: "https://eu.i.posthog.com" });',
  "export function signedIn(currentUser) {",
  "  const distinctId = currentUser.email;",
  "  posthog.identify(distinctId);",
  "}",
  "",
].join("\n");
const SAME_LINE = APART.replace("  const distinctId = currentUser.email;\n  posthog.identify(distinctId);", "  posthog.identify(currentUser.email);");

type Json = Record<string, any>;
const id001 = (out: string): Json[] => (JSON.parse(out).findings as Json[]).filter((f) => f.ruleId === "ID-001");

describe("relatedLocations", () => {
  it("JSON: ID-001 at the written identifier names the call that sends it; the same bytes twice", () => {
    const root = target(APART);
    const a = runCli(["scan", "--target", root, "--format", "json"]);
    const b = runCli(["scan", "--target", root, "--format", "json"]);
    expect(a.out).toBe(b.out);
    const [f] = id001(a.out);
    expect(f?.location).toMatchObject({ file: "src/main.js", startLine: 4 });
    expect(f?.relatedLocations).toEqual([{ location: expect.objectContaining({ file: "src/main.js", startLine: 5 }), message: "Sent by the identify call" }]);
    expect(Object.keys(f ?? {}).indexOf("relatedLocations")).toBe(Object.keys(f ?? {}).indexOf("location") + 1);
  });

  it("JSON: no field when the identifier is written in the call", () => {
    const [f] = id001(runCli(["scan", "--target", target(SAME_LINE), "--format", "json"]).out);
    expect(f?.location).toMatchObject({ file: "src/main.js", startLine: 4 });
    expect(f !== undefined && "relatedLocations" in f).toBe(false);
  });

  it("SARIF: result.relatedLocations, valid against the 2.1.0 schema", () => {
    const run = runCli(["scan", "--target", target(APART), "--format", "sarif"]);
    const log = JSON.parse(run.out) as Json;
    expect(validate(SCHEMA, log)).toEqual([]);
    const result = (log.runs[0].results as Json[]).find((r) => r.ruleId === "ID-001");
    expect(result?.locations[0].physicalLocation.region.startLine).toBe(4);
    expect(result?.relatedLocations).toEqual([
      { id: 1, physicalLocation: { artifactLocation: { uri: "src/main.js", uriBaseId: "%SRCROOT%" }, region: expect.objectContaining({ startLine: 5 }) }, message: { text: "Sent by the identify call." } },
    ]);
  });

  it("terminal: the path line names the call", () => {
    const run = runCli(["scan", "--target", target(APART)]);
    expect(run.out.split("\n")).toContain("  src/main.js:4 · sent by the identify call at src/main.js:5");
  });

  it("JSON: a default the init sets in motion sits at the init, the values that make it apply are related", () => {
    const fx = (name: string): string => path.join(import.meta.dirname, "..", "fixtures", "AI-001", "sentry-ai", name);
    const ai = (out: string): Json[] => (JSON.parse(out).findings as Json[]).filter((f) => f.ruleId === "AI-001");
    const [both] = ai(runCli(["scan", "--target", fx("hit-init-send-default-pii-10"), "--format", "json"]).out);
    expect(both?.location).toMatchObject({ file: "src/main.ts", startLine: 3 });
    expect((both?.relatedLocations as Json[]).map((r) => [r.location.startLine, r.message])).toEqual([
      [5, "Makes the default apply (ai.init.tracing)"],
      [6, "Makes the default apply (ai.init.sendDefaultPii)"],
    ]);
    const [tracing] = ai(runCli(["scan", "--target", fx("hit-init-default-11"), "--format", "json"]).out);
    expect(tracing?.location).toMatchObject({ file: "src/main.ts", startLine: 3 });
    expect((tracing?.relatedLocations as Json[]).map((r) => r.location.startLine)).toEqual([5]);
  });
});
