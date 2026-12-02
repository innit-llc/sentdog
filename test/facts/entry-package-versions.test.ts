// An init imported from a vendor's server or desktop package is a setup call of its own shape, with
// the version the project's package.json gives that package (not "version unknown"). The trees are
// the _init fixtures named below (read only; the fixture runner checks their init markers).

import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { defaultConfig } from "../../src/config/config.ts";
import { runScan } from "../../src/pipeline.ts";

const INIT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "fixtures", "_init");

function shown(fixture: string): { vendor: string; package: string | null; version: string | null; sites: number }[] {
  const report = runScan({ target: path.join(INIT, fixture), config: defaultConfig(), experimental: false });
  return report.vendors.flatMap((v) => (v.judged ? v.packages.map((p) => ({ vendor: v.vendor, package: p.package, version: p.version, sites: v.initSites.length })) : []));
}

describe("the version of an init package is shown", () => {
  for (const fixture of ["sentry/hit-nestjs-dsn-only", "sentry/hit-nestjs-dsn-and-rate", "sentry/hit-nestjs-under-env-test"]) {
    it(fixture, () => {
      expect(shown(fixture)).toEqual([{ vendor: "sentry", package: "@sentry/nestjs", version: "10.20.0", sites: 1 }]);
    });
  }
});

describe("@sentry/bun is set up as @sentry/node is", () => {
  it("sentry/hit-bun-server-init", () => {
    expect(shown("sentry/hit-bun-server-init")).toEqual([{ vendor: "sentry", package: "@sentry/bun", version: "10.43.0", sites: 1 }]);
  });
});

describe("@sentry/electron is set up with its own version", () => {
  for (const fixture of ["sentry/hit-electron-main-init", "sentry/hit-electron-renderer-init"]) {
    it(fixture, () => {
      expect(shown(fixture)).toEqual([{ vendor: "sentry", package: "@sentry/electron", version: "8.5.0", sites: 1 }]);
    });
  }
});

describe("the Mixpanel Node client is set up with its own version", () => {
  it("mixpanel/hit-node-init", () => {
    expect(shown("mixpanel/hit-node-init")).toEqual([{ vendor: "mixpanel", package: "mixpanel", version: "0.25.0", sites: 1 }]);
  });
});
