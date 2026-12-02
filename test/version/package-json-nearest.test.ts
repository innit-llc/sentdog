// The nearest package.json and the lockfile that covers it, walked as Node resolves; a range alone
// when no lockfile row answers; never a pick between disagreeing lockfiles.

import { afterAll, describe, expect, it } from "vitest";
import { buildLockfileIndex } from "../../src/version/lockfile.ts";
import { resolvePackageVersion } from "../../src/version/version.ts";
import { json, lines, removeTargets, target } from "./helpers.ts";

afterAll(removeTargets);

const npmLock = (version: string) =>
  json({ name: "x", lockfileVersion: 3, requires: true, packages: { "": { name: "x" }, "node_modules/example-sdk": { version } } });

describe("no lockfile", () => {
  const t = target({
    "package.json": json({
      name: "app",
      dependencies: { "example-sdk": "^2.0.0", "example-pinned": "3.1.4", "example-overridden": "1.0.0" },
      overrides: { "example-overridden": "1.0.5" },
    }),
    "src/deep/file.ts": "",
  });
  it("gives the range of the nearest package.json that declares the package", () => {
    expect(resolvePackageVersion(t.fs, t.index, "src/deep/file.ts", "example-sdk")).toEqual({
      package: "example-sdk",
      version: null,
      range: "^2.0.0",
      source: { kind: "range", packageJson: "package.json", range: "^2.0.0", unreadLockfile: null },
    });
  });
  it("an exact pin gives that version", () => {
    expect(resolvePackageVersion(t.fs, t.index, "src/deep/file.ts", "example-pinned")).toMatchObject({ version: "3.1.4", range: "3.1.4" });
  });
  it("an exact pin that an override names gives no version", () => {
    expect(resolvePackageVersion(t.fs, t.index, "src/deep/file.ts", "example-overridden")).toMatchObject({ version: null, range: "1.0.0" });
  });
  it("a package nothing declares is unknown", () => {
    expect(resolvePackageVersion(t.fs, t.index, "src/deep/file.ts", "example-absent")).toEqual({
      package: "example-absent",
      version: null,
      range: null,
      source: { kind: "unknown", reason: "no package.json above the file declares the package and no lockfile lists it" },
    });
  });
});

describe("nested package.json files", () => {
  const t = target({
    "package.json": json({ name: "root", dependencies: { "example-sdk": "^2.0.0" } }),
    "package-lock.json": npmLock("2.5.1"),
    // Declares nothing: Node passes it and finds the root install.
    "site/package.json": json({ name: "site", type: "module" }),
    "site/src/main.js": "",
    // A separate project that is not a workspace of the root lockfile and has no lockfile of its own.
    "legacy/package.json": json({ name: "legacy", dependencies: { "example-sdk": "^1.0.0" } }),
    "legacy/index.js": "",
    // A separate project with its own lockfile: the deeper lockfile answers.
    "embed/package.json": json({ name: "embed", dependencies: { "example-sdk": "^2.0.0" } }),
    "embed/package-lock.json": npmLock("2.3.0"),
    "embed/src/a.js": "",
  });
  it("passes a package.json that does not declare the package", () => {
    expect(resolvePackageVersion(t.fs, t.index, "site/src/main.js", "example-sdk")).toMatchObject({
      version: "2.5.1",
      source: { kind: "lockfile", file: "package-lock.json" },
    });
  });
  it("stops at a declaring package.json that no lockfile covers", () => {
    expect(resolvePackageVersion(t.fs, t.index, "legacy/index.js", "example-sdk")).toMatchObject({
      version: null,
      range: "^1.0.0",
      source: { kind: "range", packageJson: "legacy/package.json", unreadLockfile: null },
    });
  });
  it("uses the deepest lockfile that has a row", () => {
    expect(resolvePackageVersion(t.fs, t.index, "embed/src/a.js", "example-sdk")).toMatchObject({
      version: "2.3.0",
      source: { kind: "lockfile", file: "embed/package-lock.json" },
    });
  });
});

describe("a deeper lockfile outranks a root lockfile that also lists the directory", () => {
  it("takes the nested project's own lockfile", () => {
    const t = target({
      "package.json": json({ name: "root", workspaces: ["embed"] }),
      "package-lock.json": json({
        name: "root",
        lockfileVersion: 3,
        packages: { "": { name: "root" }, embed: { name: "embed" }, "embed/node_modules/example-sdk": { version: "2.0.0" } },
      }),
      "embed/package.json": json({ name: "embed", dependencies: { "example-sdk": "^2.0.0" } }),
      "embed/package-lock.json": npmLock("2.3.0"),
      "embed/src/a.js": "",
    });
    expect(resolvePackageVersion(t.fs, t.index, "embed/src/a.js", "example-sdk")).toMatchObject({
      version: "2.3.0",
      source: { kind: "lockfile", file: "embed/package-lock.json" },
    });
  });
});

describe("two lockfiles in one directory", () => {
  it("that agree give the version; that disagree give an unknown version, never a pick", () => {
    const yarn = (v: string) => lines("# yarn lockfile v1", "", "example-sdk@^2.0.0:", `  version "${v}"`);
    const pj = json({ name: "app", dependencies: { "example-sdk": "^2.0.0" } });
    const same = target({ "package.json": pj, "package-lock.json": npmLock("2.5.1"), "yarn.lock": yarn("2.5.1"), "a.js": "" });
    expect(resolvePackageVersion(same.fs, same.index, "a.js", "example-sdk").version).toBe("2.5.1");
    const diff = target({ "package.json": pj, "package-lock.json": npmLock("2.5.1"), "yarn.lock": yarn("2.4.0"), "a.js": "" });
    expect(resolvePackageVersion(diff.fs, diff.index, "a.js", "example-sdk")).toEqual({
      package: "example-sdk",
      version: null,
      range: "^2.0.0",
      source: { kind: "unknown", reason: "lockfiles in the target root disagree on the version" },
    });
  });
});

describe("the index is deterministic", () => {
  it("does not depend on the order of the file list, and holds no absolute path", () => {
    const t = target({
      "package.json": json({ name: "app", workspaces: ["apps/*"] }),
      "apps/a/package.json": json({ name: "a", dependencies: { "example-sdk": "^2.0.0" } }),
      "yarn.lock": lines("# yarn lockfile v1", "", "example-sdk@^2.0.0:", '  version "2.5.1"'),
      "apps/b/package-lock.json": npmLock("2.0.0"),
      "apps/b/package.json": json({ name: "b" }),
      "apps/c/bun.lockb": "not text \u0000",
    });
    const reversed = buildLockfileIndex(t.fs, [...t.files].reverse());
    expect(JSON.stringify(reversed)).toBe(JSON.stringify(t.index));
    expect(JSON.stringify(t.index)).not.toContain(t.root);
    expect(t.index.lockfiles.map((l) => l.file)).toEqual(["yarn.lock", "apps/b/package-lock.json"]);
  });
});
