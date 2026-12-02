// RG-001: how the declared region is compared with the knowledge base's region of the host, beyond
// what the fixtures' markers show. A declared value or a region label that is not a region code, or
// a code the vendor has no region for, is never read as "different": "unresolved".

import { rmSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config/config.ts";
import { createTargetFs } from "../../src/io/target-fs.ts";
import { CONFIG_FILE_NAME } from "../../src/name.ts";
import { runScan } from "../../src/pipeline.ts";
import { renderPrettyScan } from "../../src/report/pretty.ts";
import { regionCode } from "../../src/rules/RG-001.ts";
import { tempDir, writeTree } from "../harness/tree.ts";
import { judgedVendors } from "../../src/report/assemble.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

describe("regionCode", () => {
  it("reads the leading two letters of a region label, digits after them ignored", () => {
    expect(["EU", "US", "US (replay)", "EU1 Germany (site x)", "US3 / US5", "AP1 Japan", "IN"].map(regionCode)).toEqual(["eu", "us", "us", "eu", "us", "ap", "in"]);
  });
  it("is null for a label that is not a region code", () => {
    expect(["CUSTOM (proxy or self-hosted; region not visible)", "single (no region option found)", "Cloud (region not stated)", "unknown", ""].map(regionCode)).toEqual([null, null, null, null, null]);
  });
});

function scan(requireRegion: string, apiHost: string): string[] {
  const root = tempDir("rg-001");
  dirs.push(root);
  const deps = { "posthog-js": "1.300.0" };
  writeTree(root, {
    "package.json": JSON.stringify({ name: "app", version: "1.0.0", dependencies: deps }),
    "package-lock.json": JSON.stringify({ name: "app", lockfileVersion: 3, packages: { "": { name: "app", dependencies: deps }, "node_modules/posthog-js": { version: "1.300.0" } } }),
    [CONFIG_FILE_NAME]: JSON.stringify({ declared: { requireRegion } }),
    "index.html": `<script type="module">\nimport posthog from "posthog-js";\nposthog.init("phc_x", { api_host: "${apiHost}" });\n</script>\n`,
  });
  const report = runScan({ target: root, config: loadConfig(createTargetFs(root), null), experimental: false });
  return report.findings.filter((f) => f.ruleId === "RG-001").map((f) => `${f.severity} ${f.certainty} ${f.message.inferences.map((i) => i.text).join(" | ")}`);
}

describe("RG-001 comparison", () => {
  it("is case-insensitive and ignores digits after the letters", () => {
    expect(scan("EU", "https://eu.i.posthog.com")).toEqual([]);
    expect(scan("eu1", "https://eu.i.posthog.com")).toEqual([]);
  });
  it("reports a verified region that differs, at the certainty of the written host", () => {
    expect(scan("US", "https://eu.i.posthog.com")).toEqual(["error code The knowledge base places eu.i.posthog.com in the vendor's EU region, not US"]);
  });
  it("cannot compare a declared value that is not a region code, or a code the vendor has no region for", () => {
    const [a] = scan("europe", "https://us.i.posthog.com");
    expect(a).toMatch(/^error unresolved .*"europe" is not a region code/);
    const [b] = scan("de", "https://us.i.posthog.com");
    expect(b).toMatch(/^error unresolved .*names no DE region for this vendor/);
  });
  it("says region: unknown for another host, at unresolved", () => {
    const [a] = scan("eu", "https://analytics.example.test");
    expect(a).toMatch(/^error unresolved .*Region: unknown\. Data goes to analytics\.example\.test/);
  });
});

/** A one-page project with the given init source; `declared` is the configuration's `requireRegion` or none. */
function scanInit(requireRegion: string | null, pkg: string, version: string, source: string) {
  const root = tempDir("rg-001-cond");
  dirs.push(root);
  const deps = { [pkg]: version };
  writeTree(root, {
    "package.json": JSON.stringify({ name: "app", version: "1.0.0", dependencies: deps }),
    "package-lock.json": JSON.stringify({ name: "app", lockfileVersion: 3, packages: { "": { name: "app", dependencies: deps }, [`node_modules/${pkg}`]: { version } } }),
    ...(requireRegion === null ? {} : { [CONFIG_FILE_NAME]: JSON.stringify({ declared: { requireRegion } }) }),
    "index.html": `<script type="module">\n${source}\n</script>\n`,
  });
  return runScan({ target: root, config: loadConfig(createTargetFs(root), null), experimental: false });
}

const HEX = "0123456789abcdef0123456789abcdef";
const SENTRY_ENV_OR_EU = `import * as Sentry from "@sentry/browser";\nSentry.init({ dsn: import.meta.env.VITE_SENTRY_DSN || "https://${HEX}@o12345.ingest.de.sentry.io/4501" });`;
const POSTHOG_ENV_OR_EU = `import posthog from "posthog-js";\nposthog.init("phc_x", { api_host: import.meta.env.VITE_POSTHOG_HOST || "https://eu.i.posthog.com" });`;

describe("a host that is one value beside an environment value (contract change c7)", () => {
  it("is a conditional destination, said so in the inventory header, for a key and for a host option", () => {
    for (const [pkg, version, source] of [
      ["@sentry/browser", "11.17.0", SENTRY_ENV_OR_EU],
      ["posthog-js", "1.300.0", POSTHOG_ENV_OR_EU],
    ] as const) {
      const report = scanInit(null, pkg, version, source);
      expect(judgedVendors(report.vendors).map((v) => v.destinations)).toEqual([[expect.objectContaining({ kind: "vendor-cloud", region: "EU", conditional: true })]]);
      expect(renderPrettyScan(report, { color: false, elapsedMs: null })).toContain("(region: EU, unless another value set at run time replaces it)");
    }
  });

  it("a literal alone is not conditional", () => {
    const report = scanInit(null, "@sentry/browser", "11.17.0", `import * as Sentry from "@sentry/browser";\nSentry.init({ dsn: "https://${HEX}@o12345.ingest.de.sentry.io/4501" });`);
    expect(judgedVendors(report.vendors)[0]?.destinations).toEqual([{ kind: "vendor-cloud", region: "EU", host: "o12345.ingest.de.sentry.io" }]);
  });

  it("RG-001 reports it at unresolved whichever region the literal's is", () => {
    for (const declared of ["eu", "us"]) {
      const findings = scanInit(declared, "@sentry/browser", "11.17.0", SENTRY_ENV_OR_EU).findings.filter((f) => f.ruleId === "RG-001");
      expect(findings.map((f) => f.certainty)).toEqual(["unresolved"]);
      expect(findings[0]?.message.inferences.map((i) => i.text).join(" ")).toContain("another value set at run time can replace it");
    }
  });
});
