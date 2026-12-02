// Test-only preload (`node --import <this file> <bundle> ...`): records and blocks what the tool must
// never do, so the safety tests can assert on it. Never part of the bundle.
//
// - Network: net / tls / dgram / dns / http / https / http2 / fetch / WebSocket are blocked
//   and recorded.
// - Execution: child_process, worker_threads.Worker and node:vm entry points are blocked and
//   recorded. One worker is let through and listed under `workers`: the tool's scan worker, which is the
//   script being run, started again on the main thread (src/cli/worker.ts), never with `eval`.
// - Reads: every path read or listed is recorded with its real path.
// - Writes: every path written, created, renamed or removed is recorded.
//
// The log is written at exit, with the original writeFileSync, to the file named by AUDIT_LOG; a worker
// thread (this preload runs in it too) writes its own log beside it, `<AUDIT_LOG>.thread-<id>`, and
// run-bundle.ts reads them all.
// Node's permission model is the second layer (run-bundle.ts): it does not see reads through a
// symbolic link inside an allowed directory, which is why reads are recorded here.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { syncBuiltinESMExports } from "node:module";
import net from "node:net";
import tls from "node:tls";
import dgram from "node:dgram";
import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import http2 from "node:http2";
import childProcess from "node:child_process";
import workerThreads from "node:worker_threads";
import vm from "node:vm";

const logPath = process.env.AUDIT_LOG;
const originalWrite = fs.writeFileSync;
const originalRealpath = fs.realpathSync;
const log = { network: [], exec: [], reads: [], writes: [], workers: [] };

/** An absolute path from what fs was given: a path, a Buffer, a URL or a "file:" URL string. */
function toPath(p) {
  if (p instanceof URL) return fileURLToPath(p);
  const s = String(p);
  return s.startsWith("file:") ? fileURLToPath(s) : path.resolve(s);
}

function real(p) {
  const abs = toPath(p);
  try {
    return originalRealpath(abs);
  } catch {
    return abs;
  }
}

function blocked(kind, what) {
  log[kind].push(what);
  const err = new Error(`blocked by the test guard: ${what}`);
  err.code = "GUARD_BLOCKED";
  throw err;
}

// Network
const net0 = (what) => () => blocked("network", what);
net.Socket.prototype.connect = function connect() {
  return blocked("network", "net.Socket.connect");
};
net.connect = net0("net.connect");
net.createConnection = net0("net.createConnection");
tls.connect = net0("tls.connect");
dgram.createSocket = net0("dgram.createSocket");
for (const name of ["lookup", "lookupService", "resolve", "resolve4", "resolve6", "resolveAny", "reverse"]) {
  dns[name] = net0(`dns.${name}`);
  if (dns.promises) dns.promises[name] = net0(`dns.promises.${name}`);
}
for (const [mod, label] of [[http, "http"], [https, "https"]]) {
  mod.request = net0(`${label}.request`);
  mod.get = net0(`${label}.get`);
}
http2.connect = net0("http2.connect");
globalThis.fetch = net0("fetch");
for (const name of ["WebSocket", "EventSource", "XMLHttpRequest"]) {
  globalThis[name] = class {
    constructor() {
      blocked("network", name);
    }
  };
}

// Execution
for (const name of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]) {
  childProcess[name] = () => blocked("exec", `child_process.${name}`);
}
const OriginalWorker = workerThreads.Worker;
// The script being run, on the main thread only (a worker's own preload lets no worker through).
const runScript = workerThreads.isMainThread && process.argv[1] ? real(process.argv[1]) : null;
workerThreads.Worker = class {
  constructor(filename, options) {
    const isPath = typeof filename === "string" || filename instanceof URL;
    if (runScript !== null && isPath && !options?.eval && real(filename) === runScript) {
      const worker = new OriginalWorker(filename, options);
      log.workers.push(runScript);
      return worker;
    }
    blocked("exec", "worker_threads.Worker");
  }
};
for (const name of ["runInContext", "runInNewContext", "runInThisContext", "compileFunction", "createContext"]) {
  vm[name] = () => blocked("exec", `vm.${name}`);
}
vm.Script = class {
  constructor() {
    blocked("exec", "vm.Script");
  }
};

// Reads and writes
function recordRead(name, fn) {
  return function (p, ...rest) {
    if (typeof p === "string" || p instanceof URL || Buffer.isBuffer(p)) log.reads.push({ call: name, path: real(p) });
    return fn.call(this, p, ...rest);
  };
}
function recordWrite(name, fn) {
  return function (p, ...rest) {
    if (typeof p === "string" || p instanceof URL || Buffer.isBuffer(p)) log.writes.push({ call: name, path: toPath(p) });
    return fn.call(this, p, ...rest);
  };
}
const WRITE_FLAGS = /[wa+]/;
const originalOpenSync = fs.openSync;
fs.openSync = function openSync(p, flags, ...rest) {
  if (typeof flags === "string" && WRITE_FLAGS.test(flags)) log.writes.push({ call: "openSync", path: toPath(p) });
  else log.reads.push({ call: "openSync", path: real(p) });
  return originalOpenSync.call(this, p, flags, ...rest);
};
for (const name of ["readFileSync", "readdirSync", "opendirSync", "readFile", "readdir", "opendir", "createReadStream"]) {
  fs[name] = recordRead(name, fs[name]);
}
for (const name of ["readFile", "readdir", "opendir", "open"]) {
  fs.promises[name] = recordRead(`promises.${name}`, fs.promises[name]);
}
for (const name of [
  "writeFileSync",
  "appendFileSync",
  "mkdirSync",
  "renameSync",
  "unlinkSync",
  "rmSync",
  "rmdirSync",
  "copyFileSync",
  "cpSync",
  "symlinkSync",
  "linkSync",
  "truncateSync",
  "chmodSync",
  "utimesSync",
  "writeFile",
  "appendFile",
  "mkdir",
  "rename",
  "unlink",
  "rm",
  "copyFile",
  "createWriteStream",
]) {
  fs[name] = recordWrite(name, fs[name]);
}
for (const name of ["writeFile", "appendFile", "mkdir", "rename", "unlink", "rm", "copyFile", "cp", "symlink", "truncate"]) {
  fs.promises[name] = recordWrite(`promises.${name}`, fs.promises[name]);
}

syncBuiltinESMExports();

process.on("exit", () => {
  if (logPath) originalWrite(workerThreads.isMainThread ? logPath : `${logPath}.thread-${workerThreads.threadId}`, JSON.stringify(log));
});
