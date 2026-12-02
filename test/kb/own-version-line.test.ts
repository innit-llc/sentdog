// A package on its own version line (KbPackage.versionLine "own"): an init from it holds its own
// defaults at its own version, and only knowledge-base rows that name it apply there. The vendor's
// other rows are written in other numbers and are never read at its version.

import { describe, expect, it } from "vitest";
import { loadKnowledgeBase } from "../../src/kb/load.ts";
import { lookupDefault, rowOfPackage } from "../../src/kb/lookup.ts";
import type { KbDefault, KbLookupKey } from "../../src/types.ts";

const kb = loadKnowledgeBase();

function key(pkg: string, version: string, ownLine: boolean): KbLookupKey {
  const v = { package: pkg, version, range: version, source: { kind: "range" as const, packageJson: "package.json", range: version, unreadLockfile: null } };
  return { vendor: "sentry", defaultsPackage: pkg, version: v, initVersion: v, delivery: "npm", defaultsDate: null, ...(ownLine ? { ownLine: true as const } : {}) };
}

describe("own version line", () => {
  it("the desktop package is marked as on its own version line", () => {
    const pkg = kb.vendors.find((v) => v.vendor === "sentry")?.packages.find((p) => p.name === "@sentry/electron");
    expect(pkg?.versionLine).toBe("own");
  });

  it("a row naming no package does not apply on an own line; a row naming the package does", () => {
    const plain = { versions: ">=7.0.0", value: false, checkedVersions: ["7.0.0"], status: "verified-code", evidence: [], appliesTo: { kind: "semver", range: ">=7.0.0" } } as KbDefault;
    const named = { ...plain, appliesTo: { kind: "semver", range: ">=7.0.0", packages: ["@sentry/electron"] } } as KbDefault;
    expect(rowOfPackage(plain, "@sentry/electron", true)).toBe(false);
    expect(rowOfPackage(named, "@sentry/electron", true)).toBe(true);
    expect(rowOfPackage(plain, "@sentry/node", false)).toBe(true);
    expect(rowOfPackage(named, "@sentry/node", false)).toBe(false);
  });

  it("the other Sentry packages' defaults are not read at the desktop package's 8.x", () => {
    // Read as if it were on the shared line, 8.5.0 would take the 7.120.4-8.x sendDefaultPii row.
    expect(lookupDefault(kb, key("@sentry/electron", "8.5.0", false), "init.sendDefaultPii").found).not.toBe("none");
    expect(lookupDefault(kb, key("@sentry/electron", "8.5.0", true), "init.sendDefaultPii").found).toBe("none");
  });

  it("the main process's own default is read at its own version only", () => {
    const at8 = lookupDefault(kb, key("@sentry/electron", "8.5.0", true), "electron.main.dataCollection.userInfo");
    expect([at8.found, at8.value, at8.certaintyCap]).toEqual(["exact", true, "sdk-default"]);
    expect(lookupDefault(kb, key("@sentry/electron", "7.20.1", true), "electron.main.dataCollection.userInfo").found).toBe("none");
    expect(lookupDefault(kb, key("@sentry/node", "11.17.0", false), "electron.main.dataCollection.userInfo").found).toBe("none");
  });
});
