// Package-lock.json v1, v2 and v3 (written from scratch), the nearest package.json, npm workspaces
// (installs hoisted to the root or kept in the workspace), and what is left out.

import { afterAll, describe, expect, it } from "vitest";
import { lockfileDetail } from "../../src/version/lockfile.ts";
import { resolvePackageVersion } from "../../src/version/version.ts";
import { json, removeTargets, rows, target } from "./helpers.ts";

afterAll(removeTargets);

const reg = (name: string, version: string) => `https://registry.npmjs.org/${name}/-/${name}-${version}.tgz`;

describe("package-lock.json v1 (nested dependencies)", () => {
  const t = target({
    "package.json": json({ name: "app-one", version: "1.0.0", dependencies: { "example-sdk-react": "^2.0.0", renamed: "npm:example-other@^3.0.0", "local-lib": "file:../local-lib" } }),
    "package-lock.json": json({
      name: "app-one",
      version: "1.0.0",
      lockfileVersion: 1,
      requires: true,
      dependencies: {
        "example-core": { version: "2.4.0", resolved: reg("example-core", "2.4.0"), integrity: "sha512-AAAA" },
        "example-sdk": { version: "2.4.0", resolved: reg("example-sdk", "2.4.0"), integrity: "sha512-BBBB", requires: { "example-core": "2.4.0" } },
        "example-sdk-react": {
          version: "2.4.0",
          resolved: reg("example-sdk-react", "2.4.0"),
          integrity: "sha512-CCCC",
          requires: { "example-sdk": "2.4.0", "example-core": "^1.0.0" },
          dependencies: { "example-core": { version: "1.9.0", resolved: reg("example-core", "1.9.0"), integrity: "sha512-DDDD" } },
        },
        "local-lib": { version: "file:../local-lib" },
        renamed: { version: "npm:example-other@3.0.0", resolved: reg("example-other", "3.0.0"), integrity: "sha512-EEEE" },
      },
    }),
    "src/main.js": "",
  });

  it("lists the top-level (hoisted) packages as rows of the root importer", () => {
    expect(t.index.lockfiles).toEqual([{ dir: "", file: "package-lock.json", manager: "npm", formatVersion: "1" }]);
    expect(rows(t.index)).toEqual(["|example-core@2.4.0", "|example-sdk@2.4.0", "|example-sdk-react@2.4.0"]);
    expect(t.index.problems).toEqual([]);
  });
  it("resolves a package's dependencies through its own nested tree first", () => {
    const react = lockfileDetail(t.index)?.installed.find((n) => n.package === "example-sdk-react");
    expect(react?.dependencies).toEqual([
      { package: "example-core", version: "1.9.0" },
      { package: "example-sdk", version: "2.4.0" },
    ]);
  });
  it("leaves out file installs and aliases to another package", () => {
    expect(rows(t.index).some((r) => r.includes("local-lib") || r.includes("renamed"))).toBe(false);
    expect(resolvePackageVersion(t.fs, t.index, "src/main.js", "renamed")).toMatchObject({ version: null, source: { kind: "range" } });
  });
  it("gives the lockfile version with the line of the entry", () => {
    expect(resolvePackageVersion(t.fs, t.index, "src/main.js", "example-sdk-react")).toEqual({
      package: "example-sdk-react",
      version: "2.4.0",
      range: "^2.0.0",
      source: { kind: "lockfile", file: "package-lock.json", manager: "npm", formatVersion: "1", line: 20 },
    });
  });
});

describe("package-lock.json v3 with workspaces", () => {
  const t = target({
    "package.json": json({ name: "mono", private: true, workspaces: ["apps/*"] }),
    "apps/web/package.json": json({ name: "web", version: "0.1.0", dependencies: { "example-sdk": "^2.0.0", "example-sdk-react": "^2.0.0" } }),
    "apps/admin/package.json": json({ name: "admin", version: "0.1.0", dependencies: { "example-sdk": "^1.0.0" } }),
    "package-lock.json": json({
      name: "mono",
      lockfileVersion: 3,
      requires: true,
      packages: {
        "": { name: "mono", workspaces: ["apps/*"] },
        "apps/admin": { name: "admin", version: "0.1.0", dependencies: { "example-sdk": "^1.0.0" } },
        "apps/admin/node_modules/example-core": { version: "1.8.0", resolved: reg("example-core", "1.8.0"), integrity: "sha512-AAAA" },
        "apps/admin/node_modules/example-sdk": { version: "1.8.0", resolved: reg("example-sdk", "1.8.0"), integrity: "sha512-BBBB", dependencies: { "example-core": "1.8.0" } },
        "apps/web": { name: "web", version: "0.1.0", dependencies: { "example-sdk": "^2.0.0", "example-sdk-react": "^2.0.0" } },
        "node_modules/admin": { resolved: "apps/admin", link: true },
        "node_modules/aliased": { name: "example-other", version: "3.0.0", resolved: reg("example-other", "3.0.0") },
        "node_modules/example-core": { version: "2.5.1", resolved: reg("example-core", "2.5.1"), integrity: "sha512-CCCC" },
        "node_modules/example-sdk": { version: "2.5.1", resolved: reg("example-sdk", "2.5.1"), integrity: "sha512-DDDD", dependencies: { "example-core": "2.5.1" } },
        "node_modules/example-sdk-react": {
          version: "2.5.1",
          resolved: reg("example-sdk-react", "2.5.1"),
          integrity: "sha512-EEEE",
          dependencies: { "example-sdk": "2.5.1" },
          peerDependencies: { react: "*" },
        },
        "node_modules/web": { resolved: "apps/web", link: true },
      },
    }),
    "apps/web/src/main.ts": "",
    "apps/admin/src/main.ts": "",
  });

  it("knows the workspaces and the install location of each package", () => {
    expect(t.index.lockfiles[0]?.formatVersion).toBe("3");
    expect(lockfileDetail(t.index)?.importers.map((i) => i.importer)).toEqual(["", "apps/admin", "apps/web"]);
    expect(rows(t.index)).toEqual([
      "|example-core@2.5.1",
      "|example-sdk@2.5.1",
      "|example-sdk-react@2.5.1",
      "apps/admin|example-core@1.8.0",
      "apps/admin|example-sdk@1.8.0",
    ]);
  });
  it("walks from a workspace up to the hoisted root install", () => {
    expect(resolvePackageVersion(t.fs, t.index, "apps/web/src/main.ts", "example-sdk")).toMatchObject({
      version: "2.5.1",
      range: "^2.0.0",
      source: { kind: "lockfile", file: "package-lock.json", formatVersion: "3" },
    });
  });
  it("prefers the workspace's own install", () => {
    expect(resolvePackageVersion(t.fs, t.index, "apps/admin/src/main.ts", "example-sdk")).toMatchObject({ version: "1.8.0", range: "^1.0.0" });
    const sdk1 = lockfileDetail(t.index)?.installed.find((n) => n.package === "example-sdk" && n.version === "1.8.0");
    expect(sdk1?.dependencies).toEqual([{ package: "example-core", version: "1.8.0" }]);
  });
  it("leaves out links and an alias whose package has another name", () => {
    expect(rows(t.index).some((r) => /\|(web|admin|aliased)@/.test(r))).toBe(false);
  });
});

describe("package-lock.json v2", () => {
  it("reads the packages table and reports format 2", () => {
    const t = target({
      "package.json": json({ name: "two", dependencies: { "example-sdk": "^2.0.0" } }),
      "package-lock.json": json({
        name: "two",
        lockfileVersion: 2,
        requires: true,
        packages: { "": { name: "two", dependencies: { "example-sdk": "^2.0.0" } }, "node_modules/example-sdk": { version: "2.2.0" } },
        dependencies: { "example-sdk": { version: "2.2.0" } },
      }),
      "index.js": "",
    });
    expect(resolvePackageVersion(t.fs, t.index, "index.js", "example-sdk")).toMatchObject({
      version: "2.2.0",
      source: { kind: "lockfile", formatVersion: "2", manager: "npm" },
    });
  });
});

describe("npm lockfiles that are not read", () => {
  it("an unknown lockfileVersion is a problem and the range is used", () => {
    const t = target({
      "package.json": json({ name: "four", dependencies: { "example-sdk": "^2.0.0" } }),
      "npm-shrinkwrap.json": json({ name: "four", lockfileVersion: 4, packages: { "node_modules/example-sdk": { version: "2.2.0" } } }),
      "index.js": "",
    });
    expect(t.index.lockfiles).toEqual([]);
    expect(t.index.problems).toEqual([
      { file: "npm-shrinkwrap.json", reason: "unsupported-language", detail: "npm lockfile version 4 is not read (1 to 3 are)", line: 1, column: null },
    ]);
    expect(resolvePackageVersion(t.fs, t.index, "index.js", "example-sdk")).toEqual({
      package: "example-sdk",
      version: null,
      range: "^2.0.0",
      source: { kind: "range", packageJson: "package.json", range: "^2.0.0", unreadLockfile: "npm-shrinkwrap.json" },
    });
  });
  it("a broken lockfile is a syntax error with its line, never an exception", () => {
    const t = target({ "package-lock.json": '{\n  "lockfileVersion": 3,\n  "packages": {\n    "node_modules/x": {\n' });
    expect(t.index.problems).toHaveLength(1);
    expect(t.index.problems[0]).toMatchObject({ file: "package-lock.json", reason: "syntax-error", line: 5 });
  });
});
