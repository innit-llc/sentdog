// The scan worker (src/cli/worker.ts): the commands that read a target run in a worker thread whose heap is
// sized from the machine; one that runs out of memory says so in plain words, exits 2 and writes nothing.
// Its output is the main thread's, byte for byte: test/safety/no-exec.test.ts compares the worker with the
// main-thread fallback, and these tests the terminal (colour and elapsed time under a pseudo-terminal).

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { HEAP_LIMIT_ENV, TOOL_NAME } from "../../src/name.ts";
import { createStyle } from "../../src/report/style.ts";
import { heapFlagGiven, machineMemoryBytes, outOfMemoryText, scanHeapLimit, targetCommand } from "../../src/cli/worker.ts";
import { BUNDLE_PATH } from "../harness/paths.ts";
import { runNode } from "../harness/run-bundle.ts";
import { SAMPLE_TARGET, tempDir, writeTree } from "../harness/tree.ts";
// @ts-expect-error a plain .mjs dev script without types
import { generateSynthetic } from "../../scripts/gen-synthetic.mjs";

const MiB = 1024 * 1024;
const GiB = 1024 * MiB;

describe("the scan's heap limit", () => {
  it("is half of the machine's memory when that is more than Node's default", () => {
    expect(scanHeapLimit(2096 * MiB, 16 * GiB, {}, false)).toEqual({ mb: 8192, from: "machine" });
  });

  it("is Node's default when half of the machine is less", () => {
    expect(scanHeapLimit(2096 * MiB, 2 * GiB, {}, false)).toEqual({ mb: 2096, from: "node" });
  });

  it("is a --max-old-space-size given to Node as it is, larger or smaller (V8 applies it to the worker too)", () => {
    expect(scanHeapLimit(6048 * MiB, 16 * GiB, {}, true)).toEqual({ mb: 6048, from: "flag" });
    expect(scanHeapLimit(1584 * MiB, 16 * GiB, { [HEAP_LIMIT_ENV]: "48" }, true)).toEqual({ mb: 1584, from: "flag" });
  });

  it(`takes ${HEAP_LIMIT_ENV} (a whole number of MB) in place of the machine-sized limit, and ignores anything else in it`, () => {
    expect(scanHeapLimit(2096 * MiB, 16 * GiB, { [HEAP_LIMIT_ENV]: "48" }, false)).toEqual({ mb: 48, from: "env" });
    for (const bad of ["", "0", "-1", "1.5", "48MB", "99999999"]) {
      expect(scanHeapLimit(2096 * MiB, 16 * GiB, { [HEAP_LIMIT_ENV]: bad }, false), bad).toEqual({ mb: 8192, from: "machine" });
    }
  });

  it("uses a container's memory limit when it is below the machine's", () => {
    expect(machineMemoryBytes(16 * GiB, 4 * GiB)).toBe(4 * GiB);
    expect(machineMemoryBytes(16 * GiB, 0)).toBe(16 * GiB);
    expect(machineMemoryBytes(16 * GiB, undefined)).toBe(16 * GiB);
    expect(machineMemoryBytes(16 * GiB, 64 * GiB)).toBe(16 * GiB);
  });

  it("sees --max-old-space-size on Node's command line or in NODE_OPTIONS", () => {
    expect(heapFlagGiven(["--max-old-space-size=4096"], undefined)).toBe(true);
    expect(heapFlagGiven([], "--enable-source-maps --max_old_space_size=4096")).toBe(true);
    expect(heapFlagGiven(["--max-semi-space-size=64"], "--trace-gc")).toBe(false);
    expect(heapFlagGiven([], undefined)).toBe(false);
  });
});

describe("which commands run in the worker", () => {
  it("the commands that read a target, wherever their options are", () => {
    expect(targetCommand(["scan"])).toBe("scan");
    expect(targetCommand(["--verbose", "scan", "--target", "."])).toBe("scan");
    expect(targetCommand(["inventory", "--format", "json"])).toBe("inventory");
    expect(targetCommand(["baseline", "--out", "b.json"])).toBe("baseline");
  });

  it("not help, version, explain, kb show or a usage error", () => {
    for (const argv of [[], ["--help"], ["--version"], ["explain", "SR-001"], ["kb", "show", "sentry"], ["scan", "--no-such-option"]]) {
      expect(targetCommand(argv), argv.join(" ")).toBeNull();
    }
  });
});

describe("a scan that runs out of memory", () => {
  it("says what happened, how far it got and how to give it more, in plain words", () => {
    const text = outOfMemoryText("scan", 4766, { mb: 5477, from: "machine" }, createStyle(false));
    expect(text).toContain("the scan ran out of memory and stopped before it finished. Nothing was written.");
    expect(text).toContain("It had read 4,766 source files, with 5,477 MB of memory for its JavaScript heap (half of this machine's memory).");
    expect(text).toContain(`NODE_OPTIONS=--max-old-space-size=9216 ${TOOL_NAME} scan ...`);
    expect(text).not.toContain("\u001b[");
  });

  it("ends with exit code 2, nothing on stdout and no --out file, under a deliberately tiny heap", () => {
    const target = tempDir("worker-oom");
    (generateSynthetic as (root: string, o: { files: number; bytes: number; sdkShare: number }) => unknown)(target, { files: 400, bytes: 2_000_000, sdkShare: 1 });
    const out = path.join(tempDir("worker-oom-out"), "report.json");
    const run = runNode(["scan", "--target", ".", "--format", "json", "--out", out], { cwd: target, env: { [HEAP_LIMIT_ENV]: "48" }, audit: false });
    expect(run.status).toBe(2);
    expect(run.stdout).toBe("");
    expect(existsSync(out)).toBe(false);
    expect(run.stderr).toMatch(/^error: the scan ran out of memory and stopped before it finished\. Nothing was written\.\n {2}It had read [1-9][0-9]* source files, with 48 MB of memory for its JavaScript heap \(set by [A-Z_]+\)\.\n/);
    const read = Number(/It had read (\d+)/.exec(run.stderr)?.[1]);
    expect(read).toBeLessThan(400);
  });

  it("names a --max-old-space-size given to Node as the limit", () => {
    const target = tempDir("worker-oom-flag");
    (generateSynthetic as (root: string, o: { files: number; bytes: number; sdkShare: number }) => unknown)(target, { files: 400, bytes: 2_000_000, sdkShare: 1 });
    const r = spawnSync(process.execPath, ["--max-old-space-size=48", BUNDLE_PATH, "inventory", "--target", "."], { cwd: target, encoding: "utf8", env: { PATH: process.env["PATH"] ?? "", NO_COLOR: "1" } });
    expect(r.status).toBe(2);
    expect(r.stdout).toBe("");
    expect(r.stderr).toContain("the inventory ran out of memory");
    expect(r.stderr).toContain("(the --max-old-space-size given to Node)");
  });
});

describe("the worker's output on a terminal", () => {
  const canScript = spawnSync("script", ["-qec", "true", "/dev/null"], { stdio: "ignore" }).status === 0;

  it.skipIf(!canScript)("is in colour with the elapsed time, as on the main thread", () => {
    const target = tempDir("worker-tty");
    writeTree(target, SAMPLE_TARGET);
    const quote = (s: string): string => `'${s.replace(/'/g, "'\\''")}'`;
    const onTerminal = (nodeArgs: string[]): string => {
      const r = spawnSync("script", ["-qec", [process.execPath, ...nodeArgs, BUNDLE_PATH, "scan", "--target", "."].map(quote).join(" "), "/dev/null"], {
        cwd: target,
        encoding: "utf8",
        env: { PATH: process.env["PATH"] ?? "", TERM: "xterm-256color" },
      });
      // The elapsed time differs from run to run; the rest is the same bytes.
      return r.stdout.replace(/\d+\.\d s/g, "<elapsed>");
    };
    const inWorker = onTerminal([]);
    // Node's permission model without --allow-worker refuses the worker: the scan runs on the main thread.
    const here = onTerminal(["--permission", `--allow-fs-read=${target}`, `--allow-fs-read=${BUNDLE_PATH}`]);
    expect(inWorker).toContain("\u001b[");
    expect(inWorker).toContain("<elapsed>");
    expect(inWorker).toBe(here);
  });
});
