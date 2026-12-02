// The tool writes only where --out (or baseline --out) points, and never into the target.
//
// Layers: (1) the target's hash is the same before and after; (2) the audit guard's write log names
// only the --out file; (3) under Node's permission model with writes allowed only in the output
// directory, the run ends without an access error. Each detector is first shown to fire.

import { readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { runNode } from "../harness/run-bundle.ts";
import { SAMPLE_TARGET, hashTree, tempDir, writeTree } from "../harness/tree.ts";

describe("detectors fire on deliberate writes", () => {
  it("the tree hash changes when one byte changes", () => {
    const target = tempDir("hash-self-test");
    writeTree(target, SAMPLE_TARGET);
    const before = hashTree(target);
    writeFileSync(path.join(target, "src", "settings.ts"), "export const REPLAY_RATE = 0.6;\n");
    expect(hashTree(target)).not.toBe(before);
  });

  it("the audit guard records writes, and the permission model refuses one into the target", () => {
    const target = tempDir("probe-write-target");
    const out = tempDir("probe-write-out");
    const probe = path.join(out, "probe.mjs");
    writeFileSync(
      probe,
      [
        'import fs from "node:fs";',
        `try { fs.writeFileSync(${JSON.stringify(path.join(target, "x.txt"))}, "x"); console.log("wrote"); } catch (e) { console.log(e.code); }`,
        `try { fs.mkdirSync(${JSON.stringify(path.join(target, "d"))}); } catch {}`,
      ].join("\n"),
    );
    const run = runNode([], { cwd: out, script: probe, permission: { read: [out], write: [out] } });
    expect(run.stdout.trim()).toBe("ERR_ACCESS_DENIED");
    expect(run.audit?.writes.map((w) => w.call)).toEqual(["writeFileSync", "mkdirSync"]);
  });
});

describe("the bundle writes nothing but --out", () => {
  for (const command of [["scan", "--format", "json"], ["inventory", "--format", "json"], ["scan"]]) {
    it(`leaves the target unchanged and writes nothing during \`${command.join(" ")}\``, () => {
      const target = tempDir("target-write");
      writeTree(target, SAMPLE_TARGET);
      const before = hashTree(target);
      const run = runNode([...command, "--target", "."], { cwd: target, permission: { read: [target], write: [] } });
      expect(hashTree(target)).toBe(before);
      expect(run.audit?.writes).toEqual([]);
      expect(run.stderr).not.toContain("ERR_ACCESS_DENIED");
    });
  }

  for (const command of [["scan", "--format", "json"], ["inventory", "--format", "json"]]) {
    it(`writes at most the --out file during \`${command.join(" ")} --out\``, () => {
      const target = tempDir("target-write-out");
      const out = tempDir("out");
      writeTree(target, SAMPLE_TARGET);
      const before = hashTree(target);
      const outFile = path.join(out, "report.json");
      const run = runNode([...command, "--target", ".", "--out", outFile], {
        cwd: target,
        permission: { read: [target], write: [out] },
      });
      expect(hashTree(target)).toBe(before);
      expect(run.stderr).not.toContain("ERR_ACCESS_DENIED");
      for (const w of run.audit?.writes ?? []) expect(w.path).toBe(outFile);
      expect(readdirSync(out).filter((n) => n !== "report.json")).toEqual([]);
    });
  }
});
