// Run by test/safety/temp-cleanup.test.ts in a run of its own: it makes temporary folders the three
// ways the tests do (tempDir, mkdtempSync on os.tmpdir(), a child process), and fails on purpose when
// TEMP_CLEANUP_PROBE_FAIL is "1". In the whole suite it makes the same folders, which the run removes.

import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { tempDir } from "../harness/tree.ts";

it("makes temporary folders the three ways the tests do", () => {
  writeFileSync(path.join(tempDir("probe-tree"), "a.txt"), "a");
  writeFileSync(path.join(mkdtempSync(path.join(os.tmpdir(), "probe-direct-")), "b.txt"), "b");
  const child = spawnSync(process.execPath, ["-e", 'const fs = require("node:fs"), os = require("node:os"), p = require("node:path"); fs.mkdtempSync(p.join(os.tmpdir(), "probe-child-"));'], { encoding: "utf8" });
  expect(child.status).toBe(0);
  expect(process.env["TEMP_CLEANUP_PROBE_FAIL"] === "1" ? "failed on purpose" : "ok").toBe("ok");
});
