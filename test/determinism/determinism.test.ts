// The same input gives the same bytes: no time, fixed order, and no dependence on the order the
// file system lists a directory in or on where the target sits on disk.
//
// (1) The bundle, run on two copies of one tree written in opposite orders at two different paths,
// prints identical bytes, and never prints the absolute target path. (2) In process, the pipeline
// run on a file system that lists every directory in reverse gives the same JSON as the real one.
// The detector is first shown to fire: reversed listings really are reversed.

import { realpathSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { defaultConfig } from "../../src/config/config.ts";
import { nodeFs } from "../../src/io/target-fs.ts";
import { runInventory, runScan } from "../../src/pipeline.ts";
import { renderJson } from "../../src/report/json.ts";
import type { ReadOnlyFs } from "../../src/types.ts";
import { orSkipStub, runNode } from "../harness/run-bundle.ts";
import { SAMPLE_TARGET, tempDir, writeTree } from "../harness/tree.ts";

const reversedFs: ReadOnlyFs = {
  ...nodeFs,
  readdir: (dir) => [...nodeFs.readdir(dir)].sort((a, b) => (a.name < b.name ? 1 : a.name > b.name ? -1 : 0)),
};

const sortedFs: ReadOnlyFs = {
  ...nodeFs,
  readdir: (dir) => [...nodeFs.readdir(dir)].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)),
};

function twoCopies(): [string, string] {
  const a = realpathSync(tempDir("det-a"));
  const b = realpathSync(tempDir("det-b-longer-path"));
  writeTree(a, SAMPLE_TARGET, "given");
  writeTree(b, SAMPLE_TARGET, "reversed");
  return [a, b];
}

describe("the detector fires", () => {
  it("the reversed file system lists a directory in the opposite order", () => {
    const [a] = twoCopies();
    const forward = sortedFs.readdir(a).map((e) => e.name);
    const backward = reversedFs.readdir(a).map((e) => e.name);
    expect(forward.length).toBeGreaterThan(2);
    expect(backward).toEqual([...forward].reverse());
  });
});

describe("the bundle's output does not depend on order or location", () => {
  for (const command of [["scan", "--format", "json"], ["inventory", "--format", "json"], ["scan"], ["inventory"]]) {
    it(`\`${command.join(" ")}\` prints the same bytes for two copies`, () => {
      const [a, b] = twoCopies();
      const runA = runNode([...command, "--target", "."], { cwd: a, audit: false });
      const runB = runNode([...command, "--target", "."], { cwd: b, audit: false });
      const again = runNode([...command, "--target", "."], { cwd: a, audit: false });
      expect(runB).toEqual(runA);
      expect(again).toEqual(runA);
      for (const run of [runA, runB]) {
        expect(run.stdout + run.stderr).not.toContain(a);
        expect(run.stdout + run.stderr).not.toContain(b);
      }
    });
  }
});

describe("the pipeline does not depend on directory listing order", () => {
  it("inventory gives the same JSON for forward and reversed listings", (ctx) => {
    const [a] = twoCopies();
    const config = defaultConfig();
    const forward = orSkipStub(ctx, () => runInventory({ target: a, config, experimental: false, fs: sortedFs }));
    const backward = orSkipStub(ctx, () => runInventory({ target: a, config, experimental: false, fs: reversedFs }));
    expect(renderJson(backward.report)).toBe(renderJson(forward.report));
  });

  it("scan gives the same JSON for forward and reversed listings", (ctx) => {
    const [a] = twoCopies();
    const config = defaultConfig();
    const forward = orSkipStub(ctx, () => runScan({ target: a, config, experimental: false, fs: sortedFs }));
    const backward = orSkipStub(ctx, () => runScan({ target: a, config, experimental: false, fs: reversedFs }));
    expect(renderJson(backward)).toBe(renderJson(forward));
  });
});
