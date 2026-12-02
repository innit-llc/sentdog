// A provider handed an instance made elsewhere (`<PostHogProvider client={x}>`) is never an init
// site, in the per-file reading or the cross-file one. Its unset options produce no findings; where
// no init of its vendor is found at all, the vendor header says the vendor is used but no
// initialisation was found. Synthetic trees only.

import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { defaultConfig } from "../../src/config/config.ts";
import { runScan } from "../../src/pipeline.ts";
import { renderPrettyScan } from "../../src/report/pretty.ts";
import { tempDir, writeTree, type TreeSpec } from "../harness/tree.ts";
import { judgedVendors } from "../../src/report/assemble.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const PH = { "posthog-js": "1.300.0" };

function project(files: TreeSpec): TreeSpec {
  return {
    "package.json": JSON.stringify({ name: "web", private: true, main: "src/main.tsx", dependencies: PH }),
    "package-lock.json": JSON.stringify({ name: "web", lockfileVersion: 3, packages: { "": { name: "web", dependencies: PH }, "node_modules/posthog-js": { version: "1.300.0" } } }),
    ...files,
  };
}

function scan(spec: TreeSpec) {
  const root = tempDir("providerref");
  dirs.push(root);
  writeTree(root, spec);
  return runScan({ target: root, config: defaultConfig(), experimental: false });
}

const PROVIDER = [
  'import posthog from "posthog-js";',
  'import { PostHogProvider } from "posthog-js/react";',
  "",
  "export function Providers({ children }: { children: unknown }) {",
  "  return <PostHogProvider client={posthog}>{children}</PostHogProvider>;",
  "}",
  "",
].join("\n");

describe("a provider handed a client made elsewhere", () => {
  it("is not an init: the only init masks all text, so no unmasked-text finding anywhere", () => {
    const report = scan(
      project({
        "src/main.tsx": ['import "./analytics";', 'import { Providers } from "./providers";', "export const app = Providers;", ""].join("\n"),
        "src/analytics.ts": [
          'import posthog from "posthog-js";',
          'posthog.init("phc_fixtureKey0123456789abcdefghijklmnopqrstuv", {',
          '  api_host: "https://eu.i.posthog.com",',
          '  session_recording: { maskTextSelector: "*" },',
          "});",
          "export default posthog;",
          "",
        ].join("\n"),
        "src/providers.tsx": PROVIDER,
      }),
    );
    expect(report.findings.filter((f) => f.location.file === "src/providers.tsx")).toEqual([]);
    expect(report.findings.filter((f) => f.ruleId === "SR-001")).toEqual([]);
    expect(judgedVendors(report.vendors).map((v) => [v.vendor, v.initSites, v.usedWithoutInit])).toEqual([["posthog", ["posthog:src/analytics.ts:2:1"], undefined]]);
  });

  it("with no init found at all: no findings, and the header says the vendor is used without one", () => {
    const report = scan(project({ "src/main.tsx": ['import { Providers } from "./providers";', "export const app = Providers;", ""].join("\n"), "src/providers.tsx": PROVIDER }));
    expect(report.findings).toEqual([]);
    expect(report.vendors).toHaveLength(1);
    expect(report.vendors[0]).toMatchObject({ vendor: "posthog", initSites: [], replay: "unknown", usedWithoutInit: [{ file: "src/providers.tsx", startLine: 5 }] });
    const out = renderPrettyScan(report, { color: false, elapsedMs: null });
    expect(out).toContain("used at src/providers.tsx:5; no setup call found in the code");
  });
});
