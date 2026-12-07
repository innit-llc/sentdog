// The scan worker.
//
// The commands that read a target (scan, inventory, baseline) run in a worker thread whose JavaScript heap
// is sized from the machine instead of Node's default limit (about 2 GB on a 64-bit machine, whatever its
// memory): a scan holds every syntax tree it reads to the end (ARCHITECTURE.md, Memory), so a large
// repository needs more than the default where the machine has it. A scan that still does not fit ends
// the worker with ERR_WORKER_OUT_OF_MEMORY instead of a V8 abort, and the command says so in plain words
// and exits 2.
//
// The worker is the tool's own bundle, started again with WORKER_ROLE in its workerData; it runs main()
// unchanged and hands back, in order, everything main() would have written, with the exit code. The main
// thread writes it only when the worker finished: a scan that ran out of memory writes nothing, so no
// report or file that looks complete is left behind.

import os from "node:os";
import { getHeapStatistics } from "node:v8";
import { Worker, parentPort, workerData } from "node:worker_threads";
import { CONFIG_FILE_NAME, HEAP_LIMIT_ENV, TOOL_NAME } from "../name.ts";
import { createStyle, shouldUseColor, type Style } from "../report/style.ts";
import { parseCommand } from "./args.ts";
import { EXIT_TOOL_FAILURE } from "./exit.ts";
import { mainWithRemote, toolErrorText } from "./main.ts";

const MB = 1024 * 1024;

/** Marks the worker's workerData, so the entry file knows which side it runs on. */
const WORKER_ROLE = `${TOOL_NAME}-scan-worker`;

/**
 * The worker's stack. V8 gives JavaScript 984 KB of the main thread's stack by default (--stack-size), and Node
 * keeps 192 KB of a worker's stack for itself: the worker gets the same depth as the main thread, so a file
 * nested too deeply to parse (src/parse/parse.ts) is the same file in both.
 */
const STACK_SIZE_MB = (984 + 192) / 1024;

export interface HeapLimit {
  mb: number;
  /** Where the number comes from, for the out-of-memory message. */
  from: "machine" | "node" | "flag" | "env";
}

/** The memory this process may use: the machine's, or a smaller container (cgroup) limit when there is one. */
export function machineMemoryBytes(total: number, constrained: number | undefined): number {
  return constrained !== undefined && constrained > 0 && constrained < total ? constrained : total;
}

/** True when Node was given --max-old-space-size, on its command line or in NODE_OPTIONS. */
export function heapFlagGiven(execArgv: readonly string[], nodeOptions: string | undefined): boolean {
  const flag = /^--max[-_]old[-_]space[-_]size(=|$)/;
  return [...execArgv, ...(nodeOptions ?? "").split(/\s+/)].some((a) => flag.test(a));
}

/**
 * The scan's heap limit (the worker's old generation): the larger of Node's default heap limit and half of
 * the machine's memory. A --max-old-space-size given to Node is the limit as it is, larger or smaller: V8
 * applies the flag to every thread and the worker's own limit gives way to it. HEAP_LIMIT_ENV, a whole
 * number of MB, replaces the machine-sized limit (tests).
 */
export function scanHeapLimit(nodeHeapLimitBytes: number, machineBytes: number, env: Readonly<Record<string, string | undefined>>, flagGiven: boolean): HeapLimit {
  const node = Math.floor(nodeHeapLimitBytes / MB);
  if (flagGiven) return { mb: node, from: "flag" };
  const given = env[HEAP_LIMIT_ENV];
  if (given !== undefined && /^[1-9][0-9]{0,6}$/.test(given)) return { mb: Number(given), from: "env" };
  const half = Math.floor(machineBytes / 2 / MB);
  return half > node ? { mb: half, from: "machine" } : { mb: node, from: "node" };
}

export type TargetCommand = "scan" | "inventory" | "baseline";

/** The command, when it reads a target; null for the others (help, version, explain, kb show, a usage error), which run on the main thread. */
export function targetCommand(argv: readonly string[]): TargetCommand | null {
  try {
    const name = parseCommand(argv).name;
    return name === "scan" || name === "inventory" || name === "baseline" ? name : null;
  } catch {
    return null;
  }
}

function thousands(n: number): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** What the user reads when the scan ran out of memory: what happened, how far it got, how to give it more. */
export function outOfMemoryText(command: TargetCommand, filesRead: number, limit: HeapLimit, style: Style): string {
  const from = { machine: "half of this machine's memory", node: "Node's default", flag: "the --max-old-space-size given to Node", env: `set by ${HEAP_LIMIT_ENV}` }[limit.from];
  const larger = Math.ceil((limit.mb * 1.5) / 1024) * 1024;
  return [
    `${style.red("error:")} the ${command} ran out of memory and stopped before it finished. Nothing was written.`,
    `  It had read ${thousands(filesRead)} source file${filesRead === 1 ? "" : "s"}, with ${thousands(limit.mb)} MB of memory for its JavaScript heap (${from}).`,
    "  To give it more, set a larger limit in NODE_OPTIONS and run it again, for example:",
    `    ${style.bold(`NODE_OPTIONS=--max-old-space-size=${larger} ${TOOL_NAME} ${command} ...`)}`,
    `  The machine needs that much free memory. Or check a part of the repository: --target <folder>, or "exclude" in ${CONFIG_FILE_NAME}.`,
    "",
  ].join("\n");
}

/** What the main thread writes for the process. */
export interface ProcessIo {
  stdout(text: string): void;
  stderr(text: string): void;
  writeFile(absPath: string, text: string): void;
  env: Readonly<Record<string, string | undefined>>;
  stdoutIsTTY: boolean;
  stderrIsTTY: boolean;
  setExitCode(code: number): void;
}

interface WorkerInput {
  role: string;
  argv: string[];
  stdoutIsTTY: boolean;
  stderrIsTTY: boolean;
  /** One Int32 counter: the files the scan has read, readable after the worker died. */
  filesRead: SharedArrayBuffer;
}

type Output = { to: "stdout" | "stderr"; text: string } | { to: "file"; path: string; text: string };

interface WorkerResult {
  outputs: Output[];
  code: number;
}

/** True inside the scan worker. */
export function isScanWorker(): boolean {
  return (workerData as { role?: unknown } | null)?.role === WORKER_ROLE;
}

/** The worker's side: main() with its writes collected, then one message with all of them and the exit code. */
export function runWorker(): void {
  const input = workerData as WorkerInput;
  const filesRead = new Int32Array(input.filesRead);
  const outputs: Output[] = [];
  const done = (code: number): void => {
    const result: WorkerResult = { outputs, code };
    parentPort?.postMessage(result);
  };
  const code = mainWithRemote(input.argv, {
    stdout: (text) => {
      outputs.push({ to: "stdout", text });
    },
    stderr: (text) => {
      outputs.push({ to: "stderr", text });
    },
    cwd: process.cwd(),
    env: process.env,
    stdoutIsTTY: input.stdoutIsTTY,
    stderrIsTTY: input.stderrIsTTY,
    writeFile: (path, text) => {
      outputs.push({ to: "file", path, text });
    },
    now: () => performance.now(),
    fileRead: () => {
      Atomics.add(filesRead, 0, 1);
    },
  });
  if (typeof code === "number") done(code);
  else void code.then(done);
}

/** Writes the worker's outputs in order. A failed --out write ends the command as it does on the main thread (main.ts). */
function emit(result: WorkerResult, io: ProcessIo, style: Style): number {
  for (const out of result.outputs) {
    if (out.to === "file") {
      try {
        io.writeFile(out.path, out.text);
      } catch (err) {
        io.stderr(toolErrorText(err, style));
        return EXIT_TOOL_FAILURE;
      }
    } else if (out.to === "stdout") {
      io.stdout(out.text);
    } else {
      io.stderr(out.text);
    }
  }
  return result.code;
}

/**
 * The main thread's side: starts the worker on `entry` (the bundle itself) and writes its result. Under Node's
 * permission model without --allow-worker, a worker is refused, and the command runs on the main thread
 * (`runHere`) with Node's own heap limit, as it did before the worker.
 */
export function runInWorker(entry: URL, command: TargetCommand, argv: readonly string[], io: ProcessIo, runHere: () => number | Promise<number>): void {
  const style = createStyle(shouldUseColor(io.env, io.stderrIsTTY));
  const limit = scanHeapLimit(getHeapStatistics().heap_size_limit, machineMemoryBytes(os.totalmem(), process.constrainedMemory()), io.env, heapFlagGiven(process.execArgv, io.env["NODE_OPTIONS"]));
  const filesRead = new SharedArrayBuffer(4);
  const input: WorkerInput = { role: WORKER_ROLE, argv: [...argv], stdoutIsTTY: io.stdoutIsTTY, stderrIsTTY: io.stderrIsTTY, filesRead };
  let worker: Worker;
  try {
    worker = new Worker(entry, { workerData: input, resourceLimits: { maxOldGenerationSizeMb: limit.mb, stackSizeMb: STACK_SIZE_MB } });
  } catch (err) {
    if ((err as { code?: unknown } | null)?.code === "ERR_ACCESS_DENIED") {
      const code = runHere();
      if (typeof code === "number") io.setExitCode(code);
      else void code.then((c) => io.setExitCode(c));
      return;
    }
    io.stderr(toolErrorText(err, style));
    io.setExitCode(EXIT_TOOL_FAILURE);
    return;
  }
  let result: WorkerResult | null = null;
  let failure: unknown = null;
  worker.on("message", (message: WorkerResult) => {
    result = message;
  });
  worker.on("error", (err) => {
    failure = err;
  });
  worker.on("exit", () => {
    if (result !== null) {
      io.setExitCode(emit(result, io, style));
      return;
    }
    if ((failure as { code?: unknown } | null)?.code === "ERR_WORKER_OUT_OF_MEMORY") {
      io.stderr(outOfMemoryText(command, Atomics.load(new Int32Array(filesRead), 0), limit, style));
    } else {
      io.stderr(toolErrorText(failure ?? new Error("the scan stopped without a result"), style));
    }
    io.setExitCode(EXIT_TOOL_FAILURE);
  });
}
