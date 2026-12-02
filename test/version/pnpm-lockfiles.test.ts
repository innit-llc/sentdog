// Pnpm-lock.yaml 5.4, 6.0, 9.0 (one document and the two-document form of pnpm 10 and later), and
// the 13.0 format (a JSON-like second document). Written from scratch, read without a YAML library.

import { afterAll, describe, expect, it } from "vitest";
import { lockfileDetail } from "../../src/version/lockfile.ts";
import { resolvePackageVersion } from "../../src/version/version.ts";
import { json, lines, removeTargets, rows, target } from "./helpers.ts";

afterAll(removeTargets);

const installed = (t: ReturnType<typeof target>) => lockfileDetail(t.index)?.installed.map((n) => `${n.package}@${n.version}`);
const depsOf = (t: ReturnType<typeof target>, pkg: string) =>
  lockfileDetail(t.index)?.installed.filter((n) => n.package === pkg).flatMap((n) => n.dependencies.map((d) => `${d.package}@${d.version}`));

describe("pnpm 5.4 with importers", () => {
  const t = target({
    "pnpm-workspace.yaml": lines("packages:", "  - apps/*"),
    "package.json": json({ name: "mono", private: true, devDependencies: { "example-tool": "^1.0.0" } }),
    "apps/web/package.json": json({ name: "web", dependencies: { "example-sdk": "^2.0.0", "example-sdk-react": "^2.0.0", shared: "workspace:*" } }),
    "pnpm-lock.yaml": lines(
      "lockfileVersion: 5.4",
      "",
      "importers:",
      "",
      "  .:",
      "    specifiers:",
      "      example-tool: ^1.0.0",
      "    devDependencies:",
      "      example-tool: 1.2.0",
      "",
      "  apps/web:",
      "    specifiers:",
      "      example-sdk: ^2.0.0",
      "      example-sdk-react: ^2.0.0",
      "      shared: workspace:*",
      "    dependencies:",
      "      example-sdk: 2.5.1",
      "      example-sdk-react: 2.5.1_react@18.2.0",
      "      shared: link:../../packages/shared",
      "",
      "packages:",
      "",
      "  /example-core/2.5.1:",
      "    resolution: {integrity: sha512-AAAA}",
      "    dev: false",
      "",
      "  /example-sdk-react/2.5.1_react@18.2.0:",
      "    resolution: {integrity: sha512-BBBB}",
      "    peerDependencies:",
      "      react: '*'",
      "    dependencies:",
      "      example-sdk: 2.5.1",
      "      react: 18.2.0",
      "    dev: false",
      "",
      "  /example-sdk/2.5.1:",
      "    resolution: {integrity: sha512-CCCC}",
      "    dependencies:",
      "      example-core: 2.5.1",
      "    dev: false",
      "",
      "  /example-tool/1.2.0:",
      "    resolution: {integrity: sha512-DDDD}",
      "    dev: true",
    ),
    "apps/web/src/main.ts": "",
  });
  it("reads importers, strips the peer suffix and leaves links out", () => {
    expect(t.index.lockfiles).toEqual([{ dir: "", file: "pnpm-lock.yaml", manager: "pnpm", formatVersion: "5.4" }]);
    expect(rows(t.index)).toEqual(["|example-tool@1.2.0", "apps/web|example-sdk@2.5.1", "apps/web|example-sdk-react@2.5.1"]);
    expect(depsOf(t, "example-sdk-react")).toEqual(["example-sdk@2.5.1", "react@18.2.0"]);
    expect(resolvePackageVersion(t.fs, t.index, "apps/web/src/main.ts", "example-sdk")).toMatchObject({
      version: "2.5.1",
      source: { kind: "lockfile", manager: "pnpm", formatVersion: "5.4", line: 17 },
    });
  });
  it("reads a single-project 5.4 file (no importers section)", () => {
    const s = target({
      "package.json": json({ name: "one", dependencies: { "example-sdk": "^2.0.0" } }),
      "pnpm-lock.yaml": lines("lockfileVersion: 5.4", "", "specifiers:", "  example-sdk: ^2.0.0", "", "dependencies:", "  example-sdk: 2.5.1", "", "packages:", "", "  /example-sdk/2.5.1:", "    resolution: {integrity: sha512-CCCC}", "    dev: false"),
    });
    expect(rows(s.index)).toEqual(["|example-sdk@2.5.1"]);
  });
});

describe("pnpm 6.0 (single project)", () => {
  const t = target({
    "package.json": json({ name: "one", dependencies: { "example-sdk": "^2.0.0", "example-sdk-react": "^2.0.0", renamed: "npm:example-other@^3.0.0" } }),
    "pnpm-lock.yaml": lines(
      "lockfileVersion: '6.0'",
      "",
      "settings:",
      "  autoInstallPeers: true",
      "  excludeLinksFromLockfile: false",
      "",
      "dependencies:",
      "  example-sdk:",
      "    specifier: ^2.0.0",
      "    version: 2.5.1",
      "  example-sdk-react:",
      "    specifier: ^2.0.0",
      "    version: 2.5.1(react@18.2.0)",
      "  renamed:",
      "    specifier: npm:example-other@^3.0.0",
      "    version: /example-other@3.0.0",
      "",
      "packages:",
      "",
      "  /@example/scoped@3.1.0:",
      "    resolution: {integrity: sha512-EEEE}",
      "    dev: false",
      "",
      "  /example-core@2.5.1:",
      "    resolution: {integrity: sha512-AAAA}",
      "    dev: false",
      "",
      "  /example-other@3.0.0:",
      "    resolution: {integrity: sha512-FFFF}",
      "    dev: false",
      "",
      "  /example-sdk-react@2.5.1(react@18.2.0):",
      "    resolution: {integrity: sha512-BBBB}",
      "    peerDependencies:",
      "      react: '*'",
      "    dependencies:",
      "      '@example/scoped': 3.1.0",
      "      example-sdk: 2.5.1",
      "    dev: false",
      "",
      "  /example-sdk@2.5.1:",
      "    resolution: {integrity: sha512-CCCC}",
      "    dependencies:",
      "      example-core: 2.5.1",
      "    dev: false",
    ),
    "index.ts": "",
  });
  it("reads specifier/version pairs and the (peer) suffix; an alias to another name is left out", () => {
    expect(t.index.lockfiles[0]?.formatVersion).toBe("6.0");
    expect(rows(t.index)).toEqual(["|example-sdk@2.5.1", "|example-sdk-react@2.5.1"]);
    expect(depsOf(t, "example-sdk-react")).toEqual(["@example/scoped@3.1.0", "example-sdk@2.5.1"]);
    expect(installed(t)).toContain("@example/scoped@3.1.0");
  });
});

const mainDoc9 = [
  "lockfileVersion: '9.0'",
  "",
  "settings:",
  "  autoInstallPeers: true",
  "  excludeLinksFromLockfile: false",
  "",
  "importers:",
  "",
  "  .:",
  "    dependencies:",
  "      example-sdk:",
  "        specifier: ^2.0.0",
  "        version: 2.5.1",
  "",
  "  apps/web:",
  "    dependencies:",
  "      example-sdk-react:",
  "        specifier: ^2.0.0",
  "        version: 2.5.1(react@18.2.0)",
  "",
  "packages:",
  "",
  "  example-core@2.5.1:",
  "    resolution: {integrity: sha512-AAAA}",
  "",
  "  example-sdk-react@2.5.1:",
  "    resolution: {integrity: sha512-BBBB}",
  "    peerDependencies:",
  "      react: '*'",
  "",
  "  example-sdk@2.5.1:",
  "    resolution: {integrity: sha512-CCCC}",
  "",
  "snapshots:",
  "",
  "  example-core@2.5.1: {}",
  "",
  "  example-sdk-react@2.5.1(react@18.2.0):",
  "    dependencies:",
  "      example-sdk: 2.5.1",
  "      react: 18.2.0",
  "",
  "  example-sdk@2.5.1:",
  "    dependencies:",
  "      example-core: 2.5.1",
];

const envDoc = (pnpmVersion: string) => [
  "---",
  "lockfileVersion: '9.0'",
  "",
  "importers:",
  "",
  "  .:",
  "    configDependencies: {}",
  "    packageManagerDependencies:",
  "      pnpm:",
  `        specifier: ${pnpmVersion}`,
  `        version: ${pnpmVersion}`,
  "",
  "packages:",
  "",
  `  pnpm@${pnpmVersion}:`,
  "    resolution: {integrity: sha512-ZZZZ}",
  "",
  "snapshots:",
  "",
  `  pnpm@${pnpmVersion}: {}`,
  "",
  "---",
];

describe("pnpm 9.0", () => {
  const base = {
    "package.json": json({ name: "mono", private: true, dependencies: { "example-sdk": "^2.0.0" } }),
    "apps/web/package.json": json({ name: "web", dependencies: { "example-sdk-react": "^2.0.0" } }),
    "apps/web/src/main.ts": "",
  };
  it("one document: importers, snapshots with resolved dependencies", () => {
    const t = target({ ...base, "pnpm-lock.yaml": lines(...mainDoc9) });
    expect(t.index.lockfiles[0]?.formatVersion).toBe("9.0");
    expect(rows(t.index)).toEqual(["|example-sdk@2.5.1", "apps/web|example-sdk-react@2.5.1"]);
    expect(depsOf(t, "example-sdk-react")).toEqual(["example-sdk@2.5.1", "react@18.2.0"]);
  });
  it("two documents (pnpm 10 and later): the environment document is not read as the project", () => {
    const t = target({ ...base, "pnpm-lock.yaml": lines(...envDoc("10.20.0"), ...mainDoc9) });
    expect(rows(t.index)).toEqual(["|example-sdk@2.5.1", "apps/web|example-sdk-react@2.5.1"]);
    expect(installed(t)?.some((x) => x.startsWith("pnpm@"))).toBe(false);
    // Line numbers count from the top of the file, across both documents.
    expect(resolvePackageVersion(t.fs, t.index, "apps/web/src/main.ts", "example-sdk-react")).toMatchObject({
      version: "2.5.1",
      source: { kind: "lockfile", formatVersion: "9.0", line: 39 },
    });
  });
});

describe("pnpm lockfile format 13.0 (JSON-like second document)", () => {
  const t = target({
    "package.json": json({ name: "mono", private: true, devDependencies: { "example-tool": "catalog:" } }),
    "apps/web/package.json": json({ name: "web", dependencies: { "example-sdk": "catalog:", "example-sdk-react": "^2.0.0", shared: "workspace:*" } }),
    "apps/admin/package.json": json({ name: "admin", dependencies: { "example-sdk": "catalog:legacy", "example-widget": "*" } }),
    "apps/web/src/main.ts": "",
    "pnpm-lock.yaml": lines(
      ...envDoc("12.20.0"),
      "{",
      '\t"lockfileVersion": "13.0",',
      "",
      '\t"settings": {',
      '\t\t"autoInstallPeers": true,',
      '\t\t"catalogs": {',
      '\t\t\t"default": {',
      '\t\t\t\t"example-sdk": "2.5.1",',
      '\t\t\t\t"example-tool": {',
      '\t\t\t\t\t"specifier": "^1.0.0",',
      '\t\t\t\t\t"version": "1.2.0",',
      "\t\t\t\t},",
      "\t\t\t},",
      '\t\t\t"legacy": {',
      '\t\t\t\t"example-sdk": "1.8.0",',
      "\t\t\t},",
      "\t\t},",
      "\t},",
      "",
      '\t"projects": {',
      '\t\t".": {',
      '\t\t\t"devDependencies": {',
      '\t\t\t\t"example-tool": "catalog:",',
      "\t\t\t},",
      "\t\t},",
      "",
      '\t\t"apps/admin": {',
      '\t\t\t"dependencies": {',
      '\t\t\t\t"example-sdk": "catalog:legacy",',
      '\t\t\t\t"example-widget": "*",',
      "\t\t\t},",
      "\t\t},",
      "",
      '\t\t"apps/web": {',
      '\t\t\t"dependencies": {',
      '\t\t\t\t"example-sdk": "catalog:",',
      '\t\t\t\t"example-sdk-react": "^2.0.0",',
      '\t\t\t\t"shared": "workspace:*",',
      "\t\t\t},",
      "\t\t},",
      "\t},",
      "",
      '\t"packages": {',
      '\t\t"example-core@2.5.1": {"integrity": "sha512-AAAA"},',
      '\t\t"example-sdk-react@2.5.1": {',
      '\t\t\t"integrity": "sha512-BBBB",',
      '\t\t\t"dependencies": {',
      '\t\t\t\t"example-sdk": "2.5.1",',
      "\t\t\t},",
      "\t\t},",
      '\t\t"example-sdk@1.8.0": {"integrity": "sha512-CCCC"},',
      '\t\t"example-sdk@2.5.1": {',
      '\t\t\t"integrity": "sha512-DDDD",',
      '\t\t\t"dependencies": {',
      '\t\t\t\t"example-core": "2.5.1",',
      "\t\t\t},",
      "\t\t},",
      '\t\t"example-tool@1.2.0": {"integrity": "sha512-EEEE"},',
      '\t\t"example-widget@1.0.0": {"integrity": "sha512-FFFF"},',
      '\t\t"example-widget@1.1.0": {"integrity": "sha512-GGGG"},',
      "\t},",
      "}",
    ),
  });
  it("resolves catalog specifiers and plain ranges to an installed version", () => {
    expect(t.index.lockfiles).toEqual([{ dir: "", file: "pnpm-lock.yaml", manager: "pnpm", formatVersion: "13.0" }]);
    expect(rows(t.index)).toEqual([
      "|example-tool@1.2.0",
      "apps/admin|example-sdk@1.8.0",
      "apps/web|example-sdk@2.5.1",
      "apps/web|example-sdk-react@2.5.1",
    ]);
    expect(depsOf(t, "example-sdk")).toEqual(["example-core@2.5.1"]);
  });
  it("does not pick between two installed versions that both satisfy the specifier", () => {
    expect(rows(t.index).some((r) => r.includes("example-widget"))).toBe(false);
  });
  it("gives the line in the file (after the environment document)", () => {
    expect(resolvePackageVersion(t.fs, t.index, "apps/web/src/main.ts", "example-sdk")).toMatchObject({
      version: "2.5.1",
      range: "catalog:",
      source: { kind: "lockfile", formatVersion: "13.0", line: 58 },
    });
  });
});

describe("pnpm formats that are not read", () => {
  for (const lv of ["5.3", "'7.0'"]) {
    it(`lockfileVersion ${lv} is a problem, never a guess`, () => {
      const t = target({
        "package.json": json({ name: "old", dependencies: { "example-sdk": "^2.0.0" } }),
        "pnpm-lock.yaml": lines(`lockfileVersion: ${lv}`, "", "dependencies:", "  example-sdk: 2.5.1"),
        "index.js": "",
      });
      expect(t.index.lockfiles).toEqual([]);
      expect(t.index.problems[0]).toMatchObject({ file: "pnpm-lock.yaml", reason: "unsupported-language", line: 1 });
      expect(resolvePackageVersion(t.fs, t.index, "index.js", "example-sdk").source).toMatchObject({ kind: "range", unreadLockfile: "pnpm-lock.yaml" });
    });
  }
});
