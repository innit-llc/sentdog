// The tool never runs or installs the code it reads.
//
// Layers: (1) the bundle's syntax tree has no child_process, vm, require() or import(), and the one
// worker thread in the source is the tool's own bundle (the scan worker, src/cli/worker.ts, which runs a
// scan with a heap sized from the machine's memory); (2) a scan of a target full of traps (an install
// script, files that write a marker when they are run or imported) leaves no marker, run without any
// sandbox so that execution would show, and the audit guard lets through no worker but the bundle
// itself; (3) the same scan under Node's permission model, which refuses child processes (and workers,
// unless --allow-worker), ends without an access error and prints the same with or without the worker.
// Each detector is first shown to fire.

import { existsSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parse } from "@babel/parser";
import { describe, expect, it } from "vitest";
import { auditBundleSource } from "../harness/bundle-audit.ts";
import { BUNDLE_PATH, PACKAGE_ROOT } from "../harness/paths.ts";
import { runNode } from "../harness/run-bundle.ts";
import { SAMPLE_TARGET, tempDir, writeTree, type TreeSpec } from "../harness/tree.ts";

const MARKERS = ["SETUP-RAN", "CJS-RAN", "ESM-RAN", "CONFIG-RAN", "TS-RAN"];

/** Files that leave a marker next to themselves if anything runs or imports them. Written from scratch. */
const TRAPS: TreeSpec = {
  ...SAMPLE_TARGET,
  "src/side-effect.cjs": 'require("node:fs").writeFileSync(require("node:path").join(__dirname, "CJS-RAN"), "x");\n',
  "src/side-effect.mjs": 'import { writeFileSync } from "node:fs";\nwriteFileSync(new URL("./ESM-RAN", import.meta.url), "x");\n',
  "sentry.client.config.js":
    'require("node:fs").writeFileSync(require("node:path").join(__dirname, "CONFIG-RAN"), "x");\nconst Sentry = require("@sentry/browser");\nSentry.init({ dsn: "" });\n',
  "src/side-effect.ts": 'import { writeFileSync } from "node:fs";\nwriteFileSync(new URL("./TS-RAN", import.meta.url), "x");\n',
};

function markersIn(root: string): string[] {
  const found: string[] = [];
  for (const m of MARKERS) {
    for (const dir of ["", "src", "scripts"]) if (existsSync(path.join(root, dir, m))) found.push(path.posix.join(dir, m));
  }
  return found.sort();
}

describe("detectors fire on deliberate execution", () => {
  it("the traps leave their markers when they are actually run", () => {
    const target = tempDir("trap-self-test");
    writeTree(target, TRAPS);
    for (const file of ["src/side-effect.cjs", "src/side-effect.mjs", "src/side-effect.ts", "sentry.client.config.js", "scripts/setup.js"]) {
      runNode([], { cwd: target, script: path.join(target, file), audit: false });
    }
    expect(markersIn(target)).toEqual(["CONFIG-RAN", "scripts/SETUP-RAN", "src/CJS-RAN", "src/ESM-RAN", "src/TS-RAN"]);
  });

  it("the audit guard records an attempt to start a process or a worker", () => {
    const dir = tempDir("probe-exec");
    const probe = path.join(dir, "probe.mjs");
    writeFileSync(
      probe,
      [
        'import cp from "node:child_process";',
        'import { Worker } from "node:worker_threads";',
        'import vm from "node:vm";',
        'try { cp.execFileSync("true"); } catch {}',
        'try { new Worker("1", { eval: true }); } catch {}',
        'try { vm.runInNewContext("1"); } catch {}',
      ].join("\n"),
    );
    const run = runNode([], { cwd: dir, script: probe });
    expect(run.audit?.exec).toEqual(["child_process.execFileSync", "worker_threads.Worker", "vm.runInNewContext"]);
  });

  it("the permission model refuses a child process", () => {
    const dir = tempDir("probe-perm");
    const probe = path.join(dir, "probe.mjs");
    writeFileSync(probe, 'import cp from "node:child_process";\ntry { cp.execFileSync("true"); console.log("ran"); } catch (e) { console.log(e.code); }\n');
    const run = runNode([], { cwd: dir, script: probe, audit: false, permission: { read: [dir], write: [] } });
    expect(run.stdout.trim()).toBe("ERR_ACCESS_DENIED");
  });
});

type SourceNode = { type: string; [key: string]: unknown };

/** Every node of a source file's syntax tree, depth first. */
function nodesOf(file: string): SourceNode[] {
  const ast = parse(readFileSync(file, "utf8"), { sourceType: "module", plugins: ["typescript"] });
  const out: SourceNode[] = [];
  const stack: unknown[] = [ast.program];
  while (stack.length > 0) {
    const n = stack.pop();
    if (Array.isArray(n)) stack.push(...(n as unknown[]));
    else if (typeof n === "object" && n !== null && typeof (n as { type?: unknown }).type === "string") {
      out.push(n as SourceNode);
      for (const [k, v] of Object.entries(n)) if (k !== "loc" && typeof v === "object" && v !== null) stack.push(v);
    }
  }
  return out;
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? sourceFiles(path.join(dir, d.name)) : d.name.endsWith(".ts") ? [path.join(dir, d.name)] : []));
}

describe("the bundle never runs target code", () => {
  it("has no process, vm, require() or import() in its syntax tree, and imports only allowed modules", () => {
    const findings = auditBundleSource(readFileSync(BUNDLE_PATH, "utf8"));
    expect(findings.filter((f) => f.code !== "network-global")).toEqual([]);
  });

  it("starts one worker thread in its source, on its own bundle and never with eval", () => {
    const src = path.join(PACKAGE_ROOT, "src");
    const importers = sourceFiles(src).filter((f) => nodesOf(f).some((n) => n.type === "ImportDeclaration" && (n["source"] as { value: string }).value === "node:worker_threads"));
    expect(importers.map((f) => path.relative(src, f))).toEqual([path.join("cli", "worker.ts")]);
    const starts = nodesOf(path.join(src, "cli", "worker.ts")).filter((n) => n.type === "NewExpression" && (n["callee"] as SourceNode).type === "Identifier" && (n["callee"] as { name: string }).name === "Worker");
    expect(starts).toHaveLength(1);
    const [script, options] = starts[0]!["arguments"] as SourceNode[];
    // The script is runInWorker's `entry`, which the entry file gives as its own URL.
    expect(script).toMatchObject({ type: "Identifier", name: "entry" });
    expect((options!["properties"] as SourceNode[]).map((p) => (p["key"] as { name: string }).name)).not.toContain("eval");
    const calls = nodesOf(path.join(src, "cli", "bin.ts")).filter((n) => n.type === "CallExpression" && (n["callee"] as { name?: string }).name === "runInWorker");
    expect(calls).toHaveLength(1);
    const entry = (calls[0]!["arguments"] as SourceNode[])[0]!;
    expect(entry).toMatchObject({
      type: "NewExpression",
      callee: { name: "URL" },
      arguments: [{ type: "MemberExpression", object: { type: "MetaProperty", meta: { name: "import" }, property: { name: "meta" } }, property: { name: "url" } }],
    });
    expect((entry["arguments"] as SourceNode[]).length).toBe(1);
  });

  for (const command of [["scan", "--format", "json"], ["inventory", "--format", "json"], ["scan"]]) {
    it(`leaves no trap marker and starts nothing but its own scan worker during \`${command.join(" ")}\``, () => {
      const target = tempDir("target-exec");
      writeTree(target, TRAPS);
      const free = runNode([...command, "--target", "."], { cwd: target });
      expect(markersIn(target)).toEqual([]);
      expect(free.audit?.exec).toEqual([]);
      expect(free.audit?.workers).toEqual([realpathSync(BUNDLE_PATH)]);

      const sandboxed = runNode([...command, "--target", "."], { cwd: target, permission: { read: [target], write: [] } });
      expect(sandboxed.stderr).not.toContain("ERR_ACCESS_DENIED");
      expect([0, 1, 2]).toContain(sandboxed.status);
      expect(markersIn(target)).toEqual([]);
      // Refused a worker (--permission without --allow-worker), the tool scans on the main thread: same bytes.
      const here = runNode([...command, "--target", "."], { cwd: target, permission: { read: [target], write: [], worker: false } });
      expect(here.audit?.workers).toEqual([]);
      expect({ status: here.status, stdout: here.stdout, stderr: here.stderr }).toEqual({ status: sandboxed.status, stdout: sandboxed.stdout, stderr: sandboxed.stderr });
      expect({ status: here.status, stdout: here.stdout }).toEqual({ status: free.status, stdout: free.stdout });
      expect(markersIn(target)).toEqual([]);
    });
  }
});
