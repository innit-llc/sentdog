// A judged vendor that the tree depends on, imports or calls with no setup call found in the code is
// listed as used, never dropped (a React Native SDK started natively, a setup in a file the scan does
// not read), and its data-call findings are kept.

import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { defaultConfig } from "../../src/config/config.ts";
import { runScan } from "../../src/pipeline.ts";
import { renderPrettyScan } from "../../src/report/pretty.ts";
import { tempDir, writeTree, type TreeSpec } from "../harness/tree.ts";

const roots: string[] = [];
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});

function scan(name: string, spec: TreeSpec) {
  const root = tempDir(name);
  roots.push(root);
  writeTree(root, spec);
  return runScan({ target: root, config: defaultConfig(), experimental: false });
}

const pkg = (deps: Record<string, string>) => `${JSON.stringify({ name: "app", private: true, dependencies: deps }, null, 2)}\n`;

describe("a judged vendor with no setup call found", () => {
  it("is listed for a dependency only", () => {
    const report = scan("nosetup-dep", { "package.json": pkg({ "mixpanel-browser": "2.55.0" }) });
    expect(report.vendors.map((v) => `${v.vendor}:${v.judged}`)).toEqual(["mixpanel:true"]);
    const v = report.vendors[0];
    expect(v?.judged === true ? (v.usedWithoutInit ?? []).map((l) => `${l.file}:${l.startLine}`) : null).toEqual(["package.json:5"]);
    expect(renderPrettyScan(report, { color: false, elapsedMs: null })).toContain("used at package.json:5; no setup call found in the code");
  });

  it("is listed for an import only", () => {
    const report = scan("nosetup-import", { "src/track.js": 'import mixpanel from "mixpanel-browser";\nexport const m = mixpanel;\n' });
    expect(report.vendors.map((v) => `${v.vendor}:${v.judged}`)).toEqual(["mixpanel:true"]);
    const v = report.vendors[0];
    expect(v?.judged === true ? (v.usedWithoutInit ?? []).map((l) => `${l.file}:${l.startLine}`) : null).toEqual(["src/track.js:1"]);
  });

  it("is listed for data calls only, and keeps their findings", () => {
    const report = scan("nosetup-calls", {
      "package.json": pkg({ "mixpanel-browser": "2.55.0" }),
      "src/user.js": 'import mixpanel from "mixpanel-browser";\nexport function signedIn(user) {\n  mixpanel.people.set({ $email: user.email });\n}\n',
    });
    expect(report.vendors.map((v) => `${v.vendor}:${v.judged}`)).toEqual(["mixpanel:true"]);
    expect(report.findings.map((f) => `${f.ruleId} ${f.certainty} ${f.location.file}:${f.location.startLine}`)).toEqual(["ID-002 unresolved src/user.js:3"]);
  });

  it("does not list a vendor for a package that two judged vendors read", () => {
    const report = scan("nosetup-shared", { "package.json": pkg({ "@sentry/node": "10.20.0" }) });
    expect(report.vendors.filter((v) => v.judged).map((v) => v.vendor)).toEqual([]);
  });
});
