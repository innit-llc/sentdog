// Symbolic links that point outside the target are not followed, and nothing outside the target is
// read.
//
// Node's permission model does not see a read through a symbolic link inside an allowed directory,
// so the evidence is the audit guard's read log: every path the tool reads or lists must resolve
// inside the target. The TargetFs boundary is also checked directly.

import { realpathSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createTargetFs, nodeFs } from "../../src/io/target-fs.ts";
import type { ReadOnlyFs } from "../../src/types.ts";
import { runNode, stoppedAtStub } from "../harness/run-bundle.ts";
import { SAMPLE_TARGET, tempDir, writeTree } from "../harness/tree.ts";

function makeTargetWithLinksOut(): { root: string; target: string; outside: string } {
  const root = tempDir("links");
  const target = path.join(root, "target");
  const outside = path.join(root, "outside");
  writeTree(outside, {
    "secret.ts": 'import * as Sentry from "@sentry/browser";\nSentry.init({ dsn: "https://abc@o1.ingest.sentry.io/1" });\n',
    "pkg/package.json": '{ "name": "outside", "dependencies": { "posthog-js": "1.0.0" } }\n',
  });
  writeTree(target, {
    ...SAMPLE_TARGET,
    "src/linked-secret.ts": { symlink: "../../outside/secret.ts" },
    "linked-dir": { symlink: "../outside/pkg" },
    "src/absolute-link.ts": { symlink: path.join(outside, "secret.ts") },
    "src/broken.ts": { symlink: "../../outside/missing.ts" },
    "src/inner-link.ts": { symlink: "./settings.ts" },
  });
  return { root, target: realpathSync(target), outside: realpathSync(outside) };
}

describe("the TargetFs boundary", () => {
  it("refuses reads through links that leave the target, and paths that escape it", () => {
    const { target } = makeTargetWithLinksOut();
    const fs = createTargetFs(target);
    expect(fs.readText("src/linked-secret.ts")).toBeNull();
    expect(fs.refusal("src/linked-secret.ts")).toBe("outside-target");
    expect(fs.readText("src/absolute-link.ts")).toBeNull();
    expect(fs.readText("linked-dir/package.json")).toBeNull();
    expect(fs.readText("../outside/secret.ts")).toBeNull();
    expect(fs.refusal("../outside/secret.ts")).toBe("outside-target");
    expect(fs.readText("/etc/hostname")).toBeNull();
    expect(fs.readText("src/broken.ts")).toBeNull();
    expect(fs.exists("src/linked-secret.ts")).toBe(false);
    expect(fs.readText("src/inner-link.ts")).toBe("export const REPLAY_RATE = 0.5;\n");
    expect(fs.readText("src/settings.ts")).toBe("export const REPLAY_RATE = 0.5;\n");
  });

  it("the per-scan memo of exists() answers never lets a link out through", () => {
    const { target } = makeTargetWithLinksOut();
    const lstats = new Map<string, number>();
    const realpaths = new Map<string, number>();
    const readFiles: string[] = [];
    const counting: ReadOnlyFs = {
      readdir: (p) => nodeFs.readdir(p),
      lstat: (p) => {
        lstats.set(p, (lstats.get(p) ?? 0) + 1);
        return nodeFs.lstat(p);
      },
      realpath: (p) => {
        realpaths.set(p, (realpaths.get(p) ?? 0) + 1);
        return nodeFs.realpath(p);
      },
      readFile: (p) => {
        readFiles.push(p);
        return nodeFs.readFile(p);
      },
    };
    const fs = createTargetFs(target, counting);
    const out = ["src/linked-secret.ts", "src/absolute-link.ts", "linked-dir/package.json", "src/broken.ts", "../outside/secret.ts"];
    for (const rel of out) {
      // The reasons a TargetFs that has not been asked before gives, for an exists() and for a read.
      const askExists = createTargetFs(target);
      askExists.exists(rel);
      const askRead = createTargetFs(target);
      askRead.readText(rel);
      expect(askRead.refusal(rel)).not.toBeNull();
      expect(fs.exists(rel)).toBe(false);
      expect(fs.refusal(rel)).toBe(askExists.refusal(rel));
      for (let i = 0; i < 3; i += 1) {
        expect(fs.readText(rel)).toBeNull();
        expect(fs.refusal(rel)).toBe(askRead.refusal(rel));
        expect(fs.exists(rel)).toBe(false);
        expect(fs.refusal(rel)).toBe(askRead.refusal(rel));
      }
    }
    // The memo is used: a path is stat'ed once, however often it is asked.
    expect(lstats.get(path.join(target, "src", "linked-secret.ts"))).toBe(1);
    // A read never uses it: every read resolves the real path again (3 reads, plus the one exists).
    expect(realpaths.get(path.join(target, "src", "linked-secret.ts"))).toBe(4);
    expect(readFiles.filter((p) => !p.startsWith(`${target}${path.sep}`))).toEqual([]);

    // A link that pointed inside when exists() answered, and points outside when it is read: the
    // memoised answer is not a pass, the read is refused.
    expect(fs.exists("src/inner-link.ts")).toBe(true);
    expect(fs.exists("src/inner-link.ts")).toBe(true);
    unlinkSync(path.join(target, "src", "inner-link.ts"));
    symlinkSync("../../outside/secret.ts", path.join(target, "src", "inner-link.ts"));
    expect(fs.readText("src/inner-link.ts")).toBeNull();
    expect(fs.refusal("src/inner-link.ts")).toBe("outside-target");
    expect(readFiles.filter((p) => !p.startsWith(`${target}${path.sep}`))).toEqual([]);
    // The memo belongs to one TargetFs (one scan): a new one sees the link as it now is.
    expect(createTargetFs(target).exists("src/inner-link.ts")).toBe(false);
  });
});

describe("detectors fire on a deliberate read outside", () => {
  it("the audit guard records the real path of a read through a link", () => {
    const { target, outside } = makeTargetWithLinksOut();
    const probe = path.join(tempDir("probe-read"), "probe.mjs");
    writeFileSync(probe, `import fs from "node:fs";\nfs.readFileSync(${JSON.stringify(path.join(target, "src", "linked-secret.ts"))});\n`);
    const run = runNode([], { cwd: target, script: probe });
    expect([...new Set(run.audit?.reads.map((r) => r.path))]).toEqual([path.join(outside, "secret.ts")]);
  });
});

describe("the bundle reads nothing outside the target", () => {
  for (const command of [["scan", "--format", "json"], ["inventory", "--format", "json"], ["scan"]]) {
    it(`every read and listing during \`${command.join(" ")}\` resolves inside the target`, () => {
      const { target } = makeTargetWithLinksOut();
      const run = runNode([...command, "--target", "."], { cwd: target, permission: { read: [target], write: [] } });
      expect(run.stderr).not.toContain("ERR_ACCESS_DENIED");
      const outside = (run.audit?.reads ?? []).filter((r) => r.path !== target && !r.path.startsWith(target + path.sep));
      expect(outside).toEqual([]);
      // While a stage is a stub the run stops before reading anything; once it does not, it must have read the
      // target, or this test would pass without looking.
      if (!stoppedAtStub(run)) expect(run.audit?.reads.length ?? 0).toBeGreaterThan(0);
    });
  }
});
