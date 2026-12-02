// At the walk: symbolic links that leave the target are not followed and not listed, a link
// to a directory is never descended into, and nothing outside the target is read or listed.

import { realpathSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { nodeFs } from "../../src/io/target-fs.ts";
import { walkTarget } from "../../src/walk/walk.ts";
import type { ReadOnlyFs } from "../../src/types.ts";
import { tempDir, writeTree } from "../harness/tree.ts";

function setup(): { target: string; outside: string } {
  const root = tempDir("walk-links");
  const target = path.join(root, "target");
  const outside = path.join(root, "outside");
  writeTree(outside, { "secret.ts": 'import posthog from "posthog-js";\n', "pkg/index.ts": "x\n", ".gitignore": "*\n" });
  writeTree(target, {
    "src/app.ts": "export {};\n",
    "src/out-file.ts": { symlink: "../../outside/secret.ts" },
    "src/out-abs.ts": { symlink: path.join(outside, "secret.ts") },
    "out-dir": { symlink: "../outside/pkg" },
    "in-dir": { symlink: "src" },
    "src/in-file.ts": { symlink: "app.ts" },
    "src/broken.ts": { symlink: "missing.ts" },
    ".gitignore": { symlink: "../outside/.gitignore" },
  });
  return { target: realpathSync(target), outside: realpathSync(outside) };
}

/** Records every path the walk touches. */
function recording(log: string[]): ReadOnlyFs {
  return {
    readdir: (p) => (log.push(p), nodeFs.readdir(p)),
    lstat: (p) => (log.push(p), nodeFs.lstat(p)),
    realpath: (p) => nodeFs.realpath(p),
    readFile: (p) => (log.push(p), nodeFs.readFile(p)),
  };
}

describe("the walk and symbolic links", () => {
  it("lists only files whose real path is inside the target and reports the rest", () => {
    const { target } = setup();
    const result = walkTarget(target, nodeFs, { include: [], exclude: [] });
    expect(result.files.map((f) => f.path)).toEqual(["src/app.ts", "src/in-file.ts"]);
    expect(result.notFollowed).toEqual([
      { path: ".gitignore", reason: "points-outside-target" },
      { path: "in-dir", reason: "directory-link" },
      { path: "out-dir", reason: "points-outside-target" },
      { path: "src/broken.ts", reason: "broken" },
      { path: "src/out-abs.ts", reason: "points-outside-target" },
      { path: "src/out-file.ts", reason: "points-outside-target" },
    ]);
  });

  it("the detector fires: a recording file system sees reads outside when they happen", () => {
    const { outside } = setup();
    const log: string[] = [];
    recording(log).readFile(path.join(outside, "secret.ts"));
    expect(log.some((p) => p.startsWith(outside))).toBe(true);
  });

  it("never lists, stats or reads a path outside the target", () => {
    const { target, outside } = setup();
    const log: string[] = [];
    walkTarget(target, recording(log), { include: [], exclude: [] });
    expect(log.length).toBeGreaterThan(0);
    expect(log.filter((p) => p !== target && !p.startsWith(target + path.sep) && !p.startsWith(outside))).toEqual([]);
    // Only realpath may resolve a link to its outside target; nothing outside is listed, stat'ed or read.
    expect(log.filter((p) => p.startsWith(outside))).toEqual([]);
  });

  it("a linked directory is not descended into even when it points inside", () => {
    const { target } = setup();
    const result = walkTarget(target, nodeFs, { include: [], exclude: [] });
    expect(result.files.some((f) => f.path.startsWith("in-dir/"))).toBe(false);
  });
});
