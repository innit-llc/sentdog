// The tests' temporary folders are removed with the run (test/harness/global-setup.ts): a run inside
// this test, pointed at an empty folder, leaves nothing in it, whether it passes or fails; and it
// removes a run folder left by a run killed more than a day ago, but not a recent one (another run).

import { spawnSync } from "node:child_process";
import { lutimesSync, mkdirSync, mkdtempSync, readdirSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { NO_BUILD_ENV, RUN_DIR_PREFIX, removeStaleRunDirs } from "../harness/global-setup.ts";
import { PACKAGE_ROOT } from "../harness/paths.ts";

const VITEST = path.join(PACKAGE_ROOT, "node_modules", "vitest", "vitest.mjs");

function runProbe(parent: string, fail: boolean): number | null {
  const env: Record<string, string | undefined> = { ...process.env, TMPDIR: parent, [NO_BUILD_ENV]: "1", TEMP_CLEANUP_PROBE_FAIL: fail ? "1" : "0" };
  delete env["VITEST"];
  delete env["VITEST_WORKER_ID"];
  delete env["VITEST_POOL_ID"];
  const r = spawnSync(process.execPath, [VITEST, "run", "test/safety/temp-cleanup-probe.test.ts", "--reporter=dot"], { cwd: PACKAGE_ROOT, env, encoding: "utf8", timeout: 120_000 });
  return r.status;
}

describe("the test run's temporary folders", () => {
  it("leaves nothing behind, passed or failed; removes a day-old run folder and keeps a recent one", () => {
    const parent = mkdtempSync(path.join(os.tmpdir(), "temp-cleanup-"));
    const old = path.join(parent, `${RUN_DIR_PREFIX}killed`);
    const recent = path.join(parent, `${RUN_DIR_PREFIX}running`);
    mkdirSync(old);
    mkdirSync(recent);
    const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    utimesSync(old, twoDaysAgo, twoDaysAgo);
    expect(runProbe(parent, false)).toBe(0);
    expect(readdirSync(parent)).toEqual([`${RUN_DIR_PREFIX}running`]);
    expect(runProbe(parent, true)).toBe(1);
    expect(readdirSync(parent)).toEqual([`${RUN_DIR_PREFIX}running`]);
  });
});

describe("the day-old cleanup", () => {
  it("removes only folders with the run prefix: a day-old file or link with that prefix stays", () => {
    const parent = mkdtempSync(path.join(os.tmpdir(), "temp-cleanup-"));
    const old = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    const target = path.join(parent, "kept-target");
    mkdirSync(target);
    mkdirSync(path.join(parent, `${RUN_DIR_PREFIX}old-folder`));
    writeFileSync(path.join(parent, `${RUN_DIR_PREFIX}old-file`), "x");
    symlinkSync(target, path.join(parent, `${RUN_DIR_PREFIX}old-link`));
    for (const n of [`${RUN_DIR_PREFIX}old-folder`, `${RUN_DIR_PREFIX}old-file`, "kept-target"]) utimesSync(path.join(parent, n), old, old);
    lutimesSync(path.join(parent, `${RUN_DIR_PREFIX}old-link`), old, old);
    removeStaleRunDirs(parent, Date.now());
    expect(readdirSync(parent).sort()).toEqual(["kept-target", `${RUN_DIR_PREFIX}old-file`, `${RUN_DIR_PREFIX}old-link`].sort());
  });
});
