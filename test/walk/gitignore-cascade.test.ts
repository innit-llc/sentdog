// The walk applies .gitignore files cascaded per directory (nested files, negation, leading and
// inner "/", trailing "/"), then the default exclusions, then the configuration's include and
// exclude; output is sorted and does not depend on the order a directory is listed in.

import { describe, expect, it } from "vitest";
import { nodeFs } from "../../src/io/target-fs.ts";
import { walkTarget } from "../../src/walk/walk.ts";
import type { ReadOnlyFs } from "../../src/types.ts";
import { tempDir, writeTree, type TreeSpec } from "../harness/tree.ts";

const reversedFs: ReadOnlyFs = {
  ...nodeFs,
  readdir: (dir) => [...nodeFs.readdir(dir)].sort((a, b) => (a.name < b.name ? 1 : a.name > b.name ? -1 : 0)),
};

function walk(spec: TreeSpec, include: string[] = [], exclude: string[] = [], fs: ReadOnlyFs = nodeFs): string[] {
  const root = tempDir("walk");
  writeTree(root, spec);
  return walkTarget(root, fs, { include, exclude }).files.map((f) => f.path);
}

describe(".gitignore rules", () => {
  it("a pattern without a slash matches at any depth", () => {
    expect(walk({ ".gitignore": "*.log\n", "a.log": "", "src/b.log": "", "src/c.ts": "" })).toEqual([".gitignore", "src/c.ts"]);
  });

  it("a leading slash anchors to the .gitignore's own directory", () => {
    const files = walk({ ".gitignore": "/build.ts\n", "build.ts": "", "src/build.ts": "" });
    expect(files).toEqual([".gitignore", "src/build.ts"]);
  });

  it("a slash in the middle anchors too (relative to the .gitignore)", () => {
    const files = walk({ ".gitignore": "src/gen.ts\n", "src/gen.ts": "", "lib/src/gen.ts": "", "src/keep.ts": "" });
    expect(files).toEqual([".gitignore", "lib/src/gen.ts", "src/keep.ts"]);
  });

  it("a trailing slash matches directories only", () => {
    const files = walk({ ".gitignore": "out/\n", "out/a.ts": "", "src/out": "a file named out", "src/x/out/b.ts": "" });
    expect(files).toEqual([".gitignore", "src/out"]);
  });

  it("negation re-includes a file, but not one inside an excluded directory", () => {
    const files = walk({
      ".gitignore": "*.ts\n!keep.ts\ngen/\n!gen/keep2.ts\n",
      "a.ts": "",
      "keep.ts": "",
      "src/keep.ts": "",
      "gen/keep2.ts": "",
    });
    expect(files).toEqual([".gitignore", "keep.ts", "src/keep.ts"]);
  });

  it("a nested .gitignore applies relative to its directory and overrides its parents", () => {
    const files = walk({
      ".gitignore": "*.gen.ts\n",
      "a.gen.ts": "",
      "pkg/.gitignore": "!wanted.gen.ts\n/local.ts\n",
      "pkg/wanted.gen.ts": "",
      "pkg/other.gen.ts": "",
      "pkg/local.ts": "",
      "pkg/deep/local.ts": "",
      "other/local.ts": "",
    });
    expect(files).toEqual([".gitignore", "other/local.ts", "pkg/.gitignore", "pkg/deep/local.ts", "pkg/wanted.gen.ts"]);
  });

  it("a nested .gitignore cannot reach outside its directory", () => {
    const files = walk({ "a/.gitignore": "b.ts\n", "a/b.ts": "", "b.ts": "", "c/b.ts": "" });
    expect(files).toEqual(["a/.gitignore", "b.ts", "c/b.ts"]);
  });

  it("comments, blank lines, escaped '#' and '**' follow git", () => {
    const files = walk({
      ".gitignore": "# a comment\n\n\\#hash.ts\nlogs/**/debug.ts\n",
      "#hash.ts": "",
      "logs/debug.ts": "",
      "logs/a/b/debug.ts": "",
      "logs/info.ts": "",
    });
    expect(files).toEqual([".gitignore", "logs/info.ts"]);
  });

  it("matching is case-sensitive, so nothing git would keep is hidden", () => {
    expect(walk({ ".gitignore": "Build/\n", "build/a.ts": "", "Build/b.ts": "" })).toEqual([".gitignore", "build/a.ts"]);
  });

  it("a .gitignore that is a symbolic link is not read", () => {
    const files = walk({ "rules.txt": "*.ts\n", ".gitignore": { symlink: "rules.txt" }, "a.ts": "" });
    expect(files).toContain("a.ts");
  });
});

describe("default exclusions and configuration patterns", () => {
  it("dependencies, version-control data, build output and minified files are not walked", () => {
    const files = walk({
      "node_modules/x/index.js": "",
      ".git/config": "",
      "dist/app.js": "",
      ".next/server.js": "",
      "src/vendor.min.js": "",
      "src/app.ts": "",
      "web/node_modules/y.js": "",
    });
    expect(files).toEqual(["src/app.ts"]);
  });

  it("exclude prunes; include keeps only what it matches", () => {
    const spec = { "src/a.ts": "", "src/b.vue": "", "test/c.ts": "", "docs/d.ts": "" };
    expect(walk(spec, [], ["test/"])).toEqual(["docs/d.ts", "src/a.ts", "src/b.vue"]);
    expect(walk(spec, ["src/"])).toEqual(["src/a.ts", "src/b.vue"]);
    expect(walk(spec, ["*.vue", "docs/"], ["docs/"])).toEqual(["src/b.vue"]);
  });

  it("counts what it removed", () => {
    const root = tempDir("walk-count");
    writeTree(root, { ".gitignore": "*.log\n", "a.log": "", "b.log": "", "node_modules/x.js": "", "c.ts": "" });
    expect(walkTarget(root, nodeFs, { include: [], exclude: [] }).ignoredCount).toBe(3);
  });
});

describe("order", () => {
  const spec: TreeSpec = {
    ".gitignore": "ignored/\n",
    "b/z.ts": "",
    "b/a.ts": "",
    "a.ts": "",
    "a/b.ts": "",
    "a.b/c.ts": "",
    "ignored/x.ts": "",
    "B.ts": "",
  };

  it("files are sorted by path in code-unit order", () => {
    expect(walk(spec)).toEqual([".gitignore", "B.ts", "a.b/c.ts", "a.ts", "a/b.ts", "b/a.ts", "b/z.ts"]);
  });

  it("a file system that lists directories in reverse gives the same result", () => {
    const root = tempDir("walk-rev");
    writeTree(root, spec);
    const forward = walkTarget(root, nodeFs, { include: [], exclude: [] });
    const backward = walkTarget(root, reversedFs, { include: [], exclude: [] });
    expect(nodeFs.readdir(root).map((e) => e.name)).not.toEqual(reversedFs.readdir(root).map((e) => e.name));
    expect(backward).toEqual(forward);
  });

  it("records each file's kind and size", () => {
    const root = tempDir("walk-kind");
    writeTree(root, { "src/a.ts": "12345", "package.json": "{}" });
    expect(walkTarget(root, nodeFs, { include: [], exclude: [] }).files).toEqual([
      { path: "package.json", kind: "package-json", size: 2 },
      { path: "src/a.ts", kind: "ts", size: 5 },
    ]);
  });
});
