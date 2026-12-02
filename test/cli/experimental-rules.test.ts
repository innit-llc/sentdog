// The heuristic rules SR-020, ER-004 and CN-010 are in the output only with --experimental (the
// flag or the configuration file), always at certainty "heuristic", and never change the exit code
// or the other rules' findings.

import { rmSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { CONFIG_FILE_NAME, SUPPRESSION_WORD } from "../../src/name.ts";
import { RULES } from "../../src/rules/index.ts";
import { tempDir, writeTree, type TreeSpec } from "../harness/tree.ts";
import { runCli } from "../report/ci-tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const lock = (deps: Record<string, string>): string =>
  JSON.stringify({ name: "sample-app", lockfileVersion: 3, packages: { "": { name: "sample-app", dependencies: deps }, ...Object.fromEntries(Object.entries(deps).map(([k, v]) => [`node_modules/${k}`, { version: v }])) } }, null, 2);

const DEPS = { "@sentry/react": "10.30.0", "posthog-js": "1.300.0" };
const TREE: TreeSpec = {
  "package.json": JSON.stringify({ name: "sample-app", version: "1.0.0", private: true, main: "src/main.tsx", dependencies: DEPS }, null, 2),
  "package-lock.json": lock(DEPS),
  "src/main.tsx": [
    'import * as Sentry from "@sentry/react";',
    'import posthog from "posthog-js";',
    'import { InvoiceList } from "./billing/InvoiceList";',
    'import { InvoiceDetail } from "./billing/InvoiceDetail";',
    "",
    "declare const optedOut: boolean;",
    "if (!optedOut) {",
    '  posthog.init("phc_abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG", { api_host: "https://eu.i.posthog.com" });',
    "}",
    "Sentry.init({",
    '  dsn: "https://public@o1.ingest.de.sentry.io/1",',
    "  replaysSessionSampleRate: 0.1,",
    "  integrations: [Sentry.replayIntegration({ maskAllText: false })],",
    "});",
    "",
    "export function report(err: Error, user: { id: string }) {",
    "  Sentry.captureException(err, { extra: { user } });",
    "}",
    "export const views = [InvoiceList, InvoiceDetail];",
    "",
  ].join("\n"),
  "src/billing/InvoiceList.tsx": ['export function InvoiceList() {', '  return <ul className="sentry-mask"><li>rows</li></ul>;', "}", ""].join("\n"),
  "src/billing/InvoiceDetail.tsx": ['export function InvoiceDetail() {', "  return <section><h1>Invoice</h1></section>;", "}", ""].join("\n"),
};

type Json = Record<string, any>;
const EXPERIMENTAL = ["CN-010", "ER-004", "SR-020"];

describe("experimental rules", () => {
  const root = tempDir("experimental");
  dirs.push(root);
  writeTree(root, TREE);
  const off = runCli(["scan", "--target", root, "--format", "json"]);
  const on = runCli(["scan", "--target", root, "--format", "json", "--experimental"]);
  const ids = (out: string): string[] => (JSON.parse(out) as Json).findings.map((f: Json) => f.ruleId as string);

  it("are registered as experimental", () => {
    expect(RULES.filter((r) => r.experimental).map((r) => r.id).sort()).toEqual(EXPERIMENTAL);
  });

  it("without --experimental: none of them; with it: each of them, only as a guess from names", () => {
    expect(ids(off.out).filter((id) => EXPERIMENTAL.includes(id))).toEqual([]);
    const found = (JSON.parse(on.out) as Json).findings.filter((f: Json) => EXPERIMENTAL.includes(f.ruleId));
    expect([...new Set(found.map((f: Json) => f.ruleId))].sort()).toEqual(EXPERIMENTAL);
    expect(found.every((f: Json) => f.certainty === "heuristic" && f.severity === "note")).toBe(true);
    expect(found.map((f: Json) => `${f.ruleId} ${f.location.file}:${f.location.startLine}`).sort()).toEqual(["CN-010 src/main.tsx:10", "ER-004 src/main.tsx:17", "SR-020 src/billing/InvoiceDetail.tsx:2"]);
  });

  it("never change the exit code or the other rules' findings, even at --fail-on low", () => {
    for (const failOn of ["high", "low"]) {
      expect(runCli(["scan", "--target", root, "--fail-on", failOn, "--experimental"]).code).toBe(runCli(["scan", "--target", root, "--fail-on", failOn]).code);
    }
    const others = (out: string): Json[] => (JSON.parse(out) as Json).findings.filter((f: Json) => !EXPERIMENTAL.includes(f.ruleId));
    expect(others(on.out)).toEqual(others(off.out));
  });

  it("the configuration file's experimental switch shows them too, and they can be suppressed like any finding", () => {
    const r2 = tempDir("experimental-config");
    dirs.push(r2);
    writeTree(r2, { ...TREE, [CONFIG_FILE_NAME]: JSON.stringify({ experimental: true }) });
    expect(ids(runCli(["scan", "--target", r2, "--format", "json"]).out)).toEqual(expect.arrayContaining(EXPERIMENTAL));
    const r3 = tempDir("experimental-suppressed");
    dirs.push(r3);
    writeTree(r3, { ...TREE, "src/main.tsx": (TREE["src/main.tsx"] as string).replace("Sentry.init({", `// ${SUPPRESSION_WORD} CN-010 -- error monitoring runs for every user by contract\nSentry.init({`) });
    const f = (JSON.parse(runCli(["scan", "--target", r3, "--format", "json", "--experimental"]).out) as Json).findings.find((x: Json) => x.ruleId === "CN-010");
    expect(f?.status).toBe("suppressed");
  });
});
