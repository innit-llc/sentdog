// The package whose code holds the defaults, and the version the knowledge base is read with. A
// wrapper's own version number is never used against the SDK's ranges.

import { afterAll, describe, expect, it } from "vitest";
import { kbLookupKey } from "../../src/version/kb-key.ts";
import { resolvePackageVersion } from "../../src/version/version.ts";
import { json, lines, removeTargets, target } from "./helpers.ts";
import { kbOf, site, vendorKb } from "./kb-fixture.ts";

afterAll(removeTargets);

const kb = kbOf(
  vendorKb("rrweb", [
    ["example-sdk", "entry"],
    ["example-replay", "entry"],
    ["example-core", "internal"],
    ["example-plugin-base", "internal"],
    ["example-sdk-react", "wrapper"],
    ["example-unified", "wrapper"],
    ["example-replay-plugin", "integration"],
  ]),
);

const node = (version: string, dependencies?: Record<string, string>, peerDependencies?: Record<string, string>) => ({
  version,
  ...(dependencies ? { dependencies } : {}),
  ...(peerDependencies ? { peerDependencies } : {}),
});

const t = target({
  "package.json": json({
    name: "app",
    dependencies: { "example-sdk-react": "^1.0.0", "example-replay-plugin": "^1.0.0", "example-unified": "^1.0.0", "example-core": "^2.0.0" },
  }),
  "package-lock.json": json({
    name: "app",
    lockfileVersion: 3,
    requires: true,
    packages: {
      "": { name: "app" },
      "node_modules/example-core": node("2.5.1"),
      "node_modules/example-sdk": node("2.5.1", { "example-core": "2.5.1" }),
      "node_modules/example-sdk-react": node("1.11.3", undefined, { "example-sdk": "^2.0.0" }),
      "node_modules/example-replay-plugin": node("1.37.3", { "example-plugin-base": "^1.0.0" }),
      "node_modules/example-plugin-base": node("1.4.0", { "example-replay": "^1.50.0" }),
      "node_modules/example-replay": node("1.53.2"),
      "node_modules/example-unified": node("1.2.6", { "example-sdk": "^2.0.0", "example-replay": "^1.50.0" }),
    },
  }),
  "src/main.ts": "",
});

const npmSite = (pkg: string) => site({ vendor: "rrweb", delivery: "npm", package: pkg });
const key = (pkg: string) => kbLookupKey(npmSite(pkg), resolvePackageVersion(t.fs, t.index, "src/main.ts", pkg), kb, t.fs, t.index);

describe("entry and internal packages hold their own defaults", () => {
  it("an entry package is its own defaults package, with the version given", () => {
    const given = resolvePackageVersion(t.fs, t.index, "src/main.ts", "example-sdk");
    expect(kbLookupKey(npmSite("example-sdk"), given, kb, t.fs, t.index)).toEqual({
      vendor: "rrweb",
      defaultsPackage: "example-sdk",
      version: given,
      delivery: "npm",
      defaultsDate: null,
      defaultsDateUnresolved: null,
      initVersion: given,
    });
  });
  it("an internal package too", () => {
    expect(key("example-core")).toMatchObject({ defaultsPackage: "example-core", version: { version: "2.5.1" } });
  });
  it("the version is resolved when the caller passes none", () => {
    expect(kbLookupKey(npmSite("example-sdk"), null, kb, t.fs, t.index).version).toMatchObject({ version: "2.5.1" });
  });
});

describe("a wrapper or integration is read with the entry package behind it", () => {
  it("a wrapper (through a resolved peer dependency) gives the entry package's version, not its own", () => {
    const k = key("example-sdk-react");
    expect(k.defaultsPackage).toBe("example-sdk");
    expect(k.version).toEqual({
      package: "example-sdk",
      version: "2.5.1",
      range: null,
      source: { kind: "lockfile", file: "package-lock.json", manager: "npm", formatVersion: "3", line: 12 },
    });
  });
  it("an integration through the vendor's internal packages, nearest first", () => {
    expect(key("example-replay-plugin")).toMatchObject({ defaultsPackage: "example-replay", version: { package: "example-replay", version: "1.53.2" } });
  });
  it("two entry packages behind one wrapper give no defaults package and no version", () => {
    expect(key("example-unified")).toMatchObject({ defaultsPackage: null, version: null });
  });
  it("a package the knowledge base does not list is treated as a wrapper", () => {
    const k = kbLookupKey(npmSite("example-unlisted"), null, kb, t.fs, t.index);
    // Nothing behind it in the lockfile, and the file's package.json declares no entry package.
    expect(k).toMatchObject({ defaultsPackage: null, version: null });
  });
});

describe("without dependency edges: what the file's package.json resolves", () => {
  it("yarn v1 does not record peers; the one declared entry package is used", () => {
    const y = target({
      "package.json": json({ name: "app", dependencies: { "example-sdk-react": "^1.0.0", "example-sdk": "^2.0.0" } }),
      "yarn.lock": lines(
        "# yarn lockfile v1",
        "",
        "example-sdk-react@^1.0.0:",
        '  version "1.11.3"',
        "",
        "example-sdk@^2.0.0:",
        '  version "2.5.1"',
      ),
      "src/main.ts": "",
    });
    expect(kbLookupKey(npmSite("example-sdk-react"), null, kb, y.fs, y.index)).toMatchObject({
      defaultsPackage: "example-sdk",
      version: { version: "2.5.1", source: { kind: "lockfile", manager: "yarn" } },
    });
  });
  it("no lockfile: the entry package's range", () => {
    const r = target({
      "package.json": json({ name: "app", dependencies: { "example-sdk-react": "^1.0.0", "example-sdk": "^2.1.0" } }),
      "src/main.ts": "",
    });
    expect(kbLookupKey(npmSite("example-sdk-react"), null, kb, r.fs, r.index)).toMatchObject({
      defaultsPackage: "example-sdk",
      version: { version: null, range: "^2.1.0", source: { kind: "range" } },
    });
  });
  it("two declared entry packages give no defaults package", () => {
    const r = target({
      "package.json": json({ name: "app", dependencies: { "example-unified": "^1.0.0", "example-sdk": "^2.1.0", "example-replay": "^1.50.0" } }),
      "src/main.ts": "",
    });
    expect(kbLookupKey(npmSite("example-unified"), null, kb, r.fs, r.index)).toMatchObject({ defaultsPackage: null, version: null });
  });
});
