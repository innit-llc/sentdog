// Runs the bundle (or a probe script) in a child process under the safety guards. The child process
// is the test's own; the tool itself never starts one.

import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { NotImplementedError } from "../../src/errors.ts";
import { AUDIT_GUARD, BUNDLE_PATH } from "./paths.ts";

export interface AuditLog {
  network: string[];
  exec: string[];
  reads: { call: string; path: string }[];
  writes: { call: string; path: string }[];
  /** Worker threads the guard let through: only the script being run (the tool's scan worker). */
  workers: string[];
}

export interface RunOptions {
  cwd: string;
  env?: Record<string, string>;
  /**
   * Node's permission model: only these paths may be read and written. Child processes are never
   * allowed. Worker threads are allowed (`--allow-worker`) unless `worker` is false: the tool runs a scan in
   * one, on its own bundle, and the audit guard blocks any other; refused, the tool scans on the main
   * thread. Null runs without it (to see what the tool would do unhindered).
   */
  permission?: { read: string[]; write: string[]; worker?: boolean } | null;
  /** Record and block network, execution, reads and writes (default true). */
  audit?: boolean;
  /** Run inside a Linux network namespace with no interfaces (`unshare -rn`). */
  netns?: boolean;
  /** The script to run instead of the bundle (probes and bundle copies). */
  script?: string;
}

export interface RunResult {
  status: number | null;
  stdout: string;
  stderr: string;
  audit: AuditLog | null;
}

let netnsAvailable: boolean | null = null;

/** Whether `unshare -rn` works here (unprivileged user and network namespaces). */
export function canUseNetns(): boolean {
  if (netnsAvailable === null) {
    const r = spawnSync("unshare", ["-rn", "true"], { stdio: "ignore" });
    netnsAvailable = r.status === 0;
  }
  return netnsAvailable;
}

export function runNode(args: readonly string[], options: RunOptions): RunResult {
  const script = options.script ?? BUNDLE_PATH;
  const audit = options.audit ?? true;
  const logDir = mkdtempSync(path.join(os.tmpdir(), "audit-"));
  const logPath = path.join(logDir, "log.json");
  const nodeArgs: string[] = [];
  if (options.permission) {
    nodeArgs.push("--permission");
    for (const p of [...options.permission.read, script, AUDIT_GUARD]) nodeArgs.push(`--allow-fs-read=${p}`);
    for (const p of [...options.permission.write, logDir]) nodeArgs.push(`--allow-fs-write=${p}`);
    // Node warns on stderr that --allow-worker weakens the permission model; the tests compare stderr.
    if (options.permission.worker !== false) nodeArgs.push("--allow-worker", "--disable-warning=SecurityWarning");
  }
  if (audit) nodeArgs.push(`--import=${AUDIT_GUARD}`);
  nodeArgs.push(script, ...args);

  const env: Record<string, string> = {
    PATH: process.env["PATH"] ?? "",
    // The run's own temporary folder (test/harness/global-setup.ts), so nothing a child makes is left behind.
    ...(process.env["TMPDIR"] === undefined ? {} : { TMPDIR: process.env["TMPDIR"] }),
    NO_COLOR: "1",
    AUDIT_LOG: logPath,
    ...options.env,
  };
  const [cmd, cmdArgs] = options.netns
    ? ["unshare", ["-rn", process.execPath, ...nodeArgs]]
    : [process.execPath, nodeArgs];
  const r = spawnSync(cmd, cmdArgs as string[], { cwd: options.cwd, env, encoding: "utf8", timeout: 60_000 });
  if (r.error) throw r.error;
  const log = audit && existsSync(logPath) ? readAuditLogs(logDir, path.basename(logPath)) : null;
  if (log) {
    // Node's module loader reads the entry script through the same fs functions; that read is not the tool's.
    const self = realpathSync(script);
    log.reads = log.reads.filter((r) => r.path !== self);
  }
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, audit: log };
}

/** The main thread's log and every worker thread's (`<log>.thread-<id>`), as one log. */
function readAuditLogs(logDir: string, mainName: string): AuditLog {
  const all: AuditLog = { network: [], exec: [], reads: [], writes: [], workers: [] };
  for (const name of readdirSync(logDir).sort()) {
    if (name !== mainName && !name.startsWith(`${mainName}.thread-`)) continue;
    const one = JSON.parse(readFileSync(path.join(logDir, name), "utf8")) as AuditLog;
    for (const key of ["network", "exec", "reads", "writes", "workers"] as const) (all[key] as unknown[]).push(...one[key]);
  }
  return all;
}

/** True when the run stopped at a stage that is not built yet (a stub). */
export function stoppedAtStub(run: RunResult): boolean {
  return run.status === 2 && run.stderr.includes("not built yet");
}

/** Runs an in-process stage; a stage that is not built yet skips the test with the stage's name. */
export function orSkipStub<T>(ctx: { skip: (note?: string) => never }, fn: () => T): T {
  try {
    return fn();
  } catch (err) {
    if (err instanceof NotImplementedError) return ctx.skip(`waits for a stage that is not built yet: ${err.stage}`);
    throw err;
  }
}
