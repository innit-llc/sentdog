// The byte-identical output gate for changes that must not change any output (speed work). A dev
// script: it starts the built bundle in child processes and is never part of the bundle.
//
//   node scripts/output-gate.mjs record --bundle <file> --out <dir> [--jobs 4] [--variants a,b] [--each <dir>]... [<tree>...]
//   node scripts/output-gate.mjs record-inproc --out <dir> [--each <dir>]... [<tree>...]
//   node scripts/output-gate.mjs compare <dirA> <dirB>
//
// record: runs the bundle over every tree (each positional argument is one tree; every directory
// directly under an --each directory is one tree) in every output variant below, with NO_COLOR=1,
// output not a terminal and the floor invariant check in strict mode, and writes stdout, stderr and
// the exit code of each run to <out>/<tree key>/<variant>.txt. A tree's key is its name, under the
// name of its --each directory.
// record-inproc: runs this package's sources in this process (Node strips the types) over every tree,
// with a test rule that reports every setting not protected (so that the findings path is exercised
// without the real rules), with and without experimental rules, and writes the scan report as
// JSON and as terminal text, the inventory report, the per-file reading (the floor) and the floor
// losses to <out>/<tree key>/inproc-*.txt. The test rule's findings on a large tree are large: give
// Node more heap (`node --max-old-space-size=4096 ...`) or use a smaller tree of the same shape.
// compare: lists every file that differs or exists on one side only; exits 1 if there is any.

import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const VARIANTS = {
  "scan-json": ["scan", "--format", "json"],
  "scan-pretty": ["scan"],
  "scan-sarif": ["scan", "--format", "sarif"],
  "scan-md": ["scan", "--format", "md"],
  "scan-experimental-json": ["scan", "--experimental", "--format", "json"],
  "scan-fail-on-note": ["scan", "--fail-on", "note"],
  "inventory-json": ["inventory", "--format", "json"],
  "inventory-pretty": ["inventory"],
};

function usage() {
  console.error("usage: node scripts/output-gate.mjs record --bundle <file> --out <dir> [--jobs 4] [--variants a,b] [--each <dir>]... [<tree>...]");
  console.error("       node scripts/output-gate.mjs record-inproc --out <dir> [--each <dir>]... [<tree>...]");
  console.error("       node scripts/output-gate.mjs compare <dirA> <dirB>");
  process.exit(2);
}

function run(bundle, args, invariantEnv) {
  return new Promise((resolve) => {
    const env = { ...process.env, NO_COLOR: "1", [invariantEnv]: "strict" };
    delete env.FORCE_COLOR;
    execFile(process.execPath, [bundle, ...args], { encoding: "utf8", maxBuffer: 1 << 30, env }, (error, stdout, stderr) => {
      const code = error === null ? 0 : typeof error.code === "number" ? error.code : `signal ${error.signal ?? "?"}`;
      resolve(`${stdout}\n--- stderr ---\n${stderr}\n--- exit ${code} ---\n`);
    });
  });
}

async function record(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    options: { bundle: { type: "string" }, out: { type: "string" }, jobs: { type: "string" }, variants: { type: "string" }, each: { type: "string", multiple: true } },
    allowPositionals: true,
    strict: true,
  });
  if (!values.bundle || !values.out) usage();
  const bundle = path.resolve(values.bundle);
  const out = path.resolve(values.out);
  const pkg = JSON.parse(readFileSync(path.join(path.dirname(path.dirname(bundle)), "package.json"), "utf8"));
  const invariantEnv = `${pkg.name.toUpperCase()}_INVARIANT`;
  const names = values.variants ? values.variants.split(",") : Object.keys(VARIANTS);
  for (const n of names) if (!(n in VARIANTS)) throw new Error(`unknown variant ${n}; known: ${Object.keys(VARIANTS).join(", ")}`);
  const trees = treesOf(positionals, values.each);
  const jobs = [];
  for (const t of trees) for (const v of names) jobs.push({ t, v });
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const { t, v } = jobs[next++];
      const text = await run(bundle, [...VARIANTS[v], "--target", t.dir], invariantEnv);
      mkdirSync(path.join(out, t.key), { recursive: true });
      writeFileSync(path.join(out, t.key, `${v}.txt`), text);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Number(values.jobs ?? 4)) }, worker));
  console.log(`recorded ${trees.length} trees x ${names.length} variants = ${jobs.length} runs in ${out}`);
}

async function recordInproc(argv) {
  const { values, positionals } = parseArgs({ args: argv, options: { out: { type: "string" }, each: { type: "string", multiple: true } }, allowPositionals: true, strict: true });
  if (!values.out) usage();
  const out = path.resolve(values.out);
  const src = path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), "src");
  const { runInventory, runScanChecked } = await import(path.join(src, "pipeline.ts"));
  const { defaultConfig } = await import(path.join(src, "config", "config.ts"));
  const { renderJson } = await import(path.join(src, "report", "json.ts"));
  const { renderPrettyScan } = await import(path.join(src, "report", "pretty.ts"));
  const rule = {
    id: "SR-999",
    title: "every setting not protected (output gate only)",
    concern: "replay.text",
    experimental: false,
    remediation: "",
    evaluate(input) {
      const hits = [];
      for (const init of input.inits) {
        for (const s of init.effective) {
          if (s.state === "protected") continue;
          hits.push({ ruleId: "SR-999", initId: init.site.id, vendor: init.site.vendor, concern: s.concern, severity: "error", certainty: s.certainty, location: init.site.location, effective: s, message: { facts: [], inferences: [] } });
        }
      }
      return hits;
    },
  };
  const trees = treesOf(positionals, values.each);
  const capture = (fn) => {
    try {
      return fn();
    } catch (error) {
      return `thrown: ${String(error?.message ?? error)}\n`;
    }
  };
  for (const t of trees) {
    mkdirSync(path.join(out, t.key), { recursive: true });
    for (const experimental of [false, true]) {
      const opts = { target: t.dir, config: defaultConfig(), experimental };
      const tag = experimental ? "-experimental" : "";
      const text = capture(() => {
        const { report, floorLosses } = runScanChecked(opts, [rule]);
        return `${renderJson(report)}${renderPrettyScan(report, { color: false, elapsedMs: null }, { failOn: "note", rules: [rule] })}${JSON.stringify(floorLosses, null, 2)}\n`;
      });
      writeFileSync(path.join(out, t.key, `inproc-scan${tag}.txt`), text);
    }
    const inv = capture(() => {
      const run = runInventory({ target: t.dir, config: defaultConfig(), experimental: false });
      return `${renderJson(run.report)}${JSON.stringify({ floor: run.floor, floorLosses: run.floorLosses, calledMethods: [...run.calledMethods].sort() }, null, 2)}\n`;
    });
    writeFileSync(path.join(out, t.key, "inproc-inventory.txt"), inv);
  }
  console.log(`recorded ${trees.length} trees in process in ${out}`);
}

function treesOf(positionals, each) {
  const trees = [];
  for (const t of positionals) trees.push({ key: path.basename(path.resolve(t)), dir: path.resolve(t) });
  for (const e of each ?? []) {
    const parent = path.resolve(e);
    for (const name of readdirSync(parent).sort()) {
      const dir = path.join(parent, name);
      if (statSync(dir).isDirectory()) trees.push({ key: `${path.basename(parent)}/${name}`, dir });
    }
  }
  return trees;
}

function listFiles(root, rel = "", acc = []) {
  for (const name of readdirSync(path.join(root, rel)).sort()) {
    const r = rel === "" ? name : `${rel}/${name}`;
    if (statSync(path.join(root, r)).isDirectory()) listFiles(root, r, acc);
    else acc.push(r);
  }
  return acc;
}

function compare(a, b) {
  if (!a || !b || !existsSync(a) || !existsSync(b)) usage();
  const left = new Set(listFiles(a));
  const right = new Set(listFiles(b));
  const problems = [];
  for (const f of left) {
    if (!right.has(f)) problems.push(`only in ${a}: ${f}`);
    else if (!readFileSync(path.join(a, f)).equals(readFileSync(path.join(b, f)))) problems.push(`differs: ${f}`);
  }
  for (const f of right) if (!left.has(f)) problems.push(`only in ${b}: ${f}`);
  for (const p of problems) console.log(p);
  console.log(`${left.size} files compared; ${problems.length} difference(s)`);
  process.exitCode = problems.length === 0 ? 0 : 1;
}

const [command, ...rest] = process.argv.slice(2);
if (command === "record") await record(rest);
else if (command === "record-inproc") await recordInproc(rest);
else if (command === "compare") compare(rest[0], rest[1]);
else usage();
