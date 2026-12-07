// Before any test runs: builds the bundle once, so the bundle tests always see the current source; and
// gives the run one temporary folder of its own.
//
// The temporary folder: every test makes its trees with os.tmpdir() (tempDir in tree.ts, mkdtempSync,
// the scripts and child processes they start) and none removes them. So the run makes one folder in
// the system's temporary folder, points TMPDIR at it (os.tmpdir() reads TMPDIR on each call; the
// workers and child processes inherit it), and removes it when the run ends, passed or failed. A run
// killed before its teardown leaves that one folder; the next run removes run folders older than a day.

import { lstatSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildBundle } from "../../scripts/build.mjs";
import { TOOL_NAME } from "../../src/name.ts";

/** The prefix of a run's temporary folder in the system's temporary folder. */
export const RUN_DIR_PREFIX = `${TOOL_NAME}-test-run-`;

/** Set (to "1") by a run that must not rebuild the bundle (test/safety/temp-cleanup: a run started inside a run). */
export const NO_BUILD_ENV = `${TOOL_NAME.toUpperCase()}_TEST_NO_BUILD`;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Removes run folders of RUN_DIR_PREFIX in `parent` last changed more than a day before `now` (folders only). */
export function removeStaleRunDirs(parent: string, now: number): void {
  let names: string[];
  try {
    names = readdirSync(parent);
  } catch {
    return;
  }
  for (const name of names) {
    if (!name.startsWith(RUN_DIR_PREFIX)) continue;
    const abs = path.join(parent, name);
    try {
      // Only a folder (never a file, never a link, whatever it points at) is a run folder.
      const st = lstatSync(abs);
      if (st.isDirectory() && now - st.mtimeMs > DAY_MS) rmSync(abs, { recursive: true, force: true });
    } catch {
      // Gone already, or not ours to remove: left as it is.
    }
  }
}

export default async function setup(): Promise<() => void> {
  const parent = os.tmpdir();
  removeStaleRunDirs(parent, Date.now());
  const runDir = mkdtempSync(path.join(parent, RUN_DIR_PREFIX));
  const before = process.env["TMPDIR"];
  process.env["TMPDIR"] = runDir;
  if (process.env[NO_BUILD_ENV] !== "1") await buildBundle();
  return () => {
    if (before === undefined) delete process.env["TMPDIR"];
    else process.env["TMPDIR"] = before;
    rmSync(runDir, { recursive: true, force: true });
  };
}
