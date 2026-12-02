// The npm tarball is at most 1 MiB, there is no runtime dependency, and what is shipped is one ESM
// file that runs on its own.

import { spawnSync } from "node:child_process";
import { copyFileSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { TOOL_NAME } from "../../src/name.ts";
import { metafileImports } from "../harness/bundle-audit.ts";
import { BUNDLE_PATH, META_PATH, PACKAGE_ROOT } from "../harness/paths.ts";
import { runNode } from "../harness/run-bundle.ts";
import { tempDir } from "../harness/tree.ts";

// The size limit: 1 MiB since 2026-11-30 (300 KiB before; the presence list of the products not judged in this version took it to 311 KB).
const MAX_TARBALL_BYTES = 1024 * 1024;

interface PackResult {
  size: number;
  unpackedSize: number;
  files: { path: string; size: number }[];
}

function packDryRun(): PackResult {
  const r = spawnSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], {
    cwd: PACKAGE_ROOT,
    encoding: "utf8",
    env: { ...process.env, npm_config_loglevel: "silent" },
  });
  if (r.status !== 0) throw new Error(`npm pack --dry-run failed: ${r.stderr}`);
  const parsed = JSON.parse(r.stdout) as PackResult[];
  const first = parsed[0];
  if (!first) throw new Error("npm pack --dry-run printed no package");
  return first;
}

const pkg = JSON.parse(readFileSync(path.join(PACKAGE_ROOT, "package.json"), "utf8")) as Record<string, unknown>;

describe("no runtime dependency, one ESM file", () => {
  it("declares no runtime, optional, peer or bundled dependency", () => {
    for (const field of ["dependencies", "optionalDependencies", "peerDependencies", "bundleDependencies", "bundledDependencies"]) {
      const value = pkg[field];
      expect(value === undefined || (typeof value === "object" && value !== null && Object.keys(value).length === 0), field).toBe(true);
    }
  });

  it("ships exactly one script file, the bundle the bin points to", () => {
    const pack = packDryRun();
    const scripts = pack.files.map((f) => f.path).filter((p) => /\.(m?js|cjs)$/.test(p));
    expect(scripts).toEqual([`dist/${TOOL_NAME}.mjs`]);
    expect(pkg["bin"]).toEqual({ [TOOL_NAME]: `dist/${TOOL_NAME}.mjs` });
    expect(pkg["type"]).toBe("module");
  });

  it("the bundle imports nothing but Node built-in modules", () => {
    const imports = metafileImports(JSON.parse(readFileSync(META_PATH, "utf8")));
    expect(imports.filter((p) => !p.startsWith("node:"))).toEqual([]);
  });

  it("a lone copy of the bundle, with no node_modules anywhere near it, prints its version", () => {
    const dir = tempDir("lone-bundle");
    const copy = path.join(dir, `${TOOL_NAME}.mjs`);
    copyFileSync(BUNDLE_PATH, copy);
    const run = runNode(["--version"], { cwd: dir, script: copy, audit: false, permission: { read: [dir], write: [] } });
    expect(run.status).toBe(0);
    expect(run.stdout).toBe(`${TOOL_NAME} ${String(pkg["version"])}\n`);
  });
});

describe("the tarball is small", () => {
  it(`is at most ${MAX_TARBALL_BYTES} bytes`, () => {
    const pack = packDryRun();
    expect(pack.size).toBeLessThanOrEqual(MAX_TARBALL_BYTES);
  });
});
