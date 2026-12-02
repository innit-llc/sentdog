// Lightness measurements. A dev script: it starts the built bundle in child processes and is never
// part of the bundle.
//
//   node scripts/measure.mjs [--work <dir>] [--out <file>] [--runs 5]
//
// - versionStart: `--version` of dist/<name>.mjs, median of `runs` wall times (target 150 ms).
// - npxStart: `npx` from a local tarball (`npm pack`) with an empty npm cache, offline, so no time is
//   spent fetching from the registry (target 1.5 s); median of 3, each with a new empty cache.
// - scanTypical: `scan` of 5,000 synthetic files (20 MB, 2% initialise an SDK), median of 3 (target 3 s).
// - scanWorst: the same with every file initialising an SDK, median of 3 (target 20 s).
// - memory: the largest resident set size of the two scan runs; the worst case against the running major's limit (rssLimitFor)
//   (scripts/gen-synthetic.mjs; test/timing/memory.test.ts also checks the scan under MEMORY_LIMITS.heapCapMb).
// The machine (Node version, platform, CPU count) is part of the record. Prints the record as JSON.

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { generateSynthetic, rssLimitFor } from "./gen-synthetic.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { values } = parseArgs({ options: { work: { type: "string" }, out: { type: "string" }, runs: { type: "string" } }, strict: true });
const RUNS = values.runs ? Number(values.runs) : 5;
const work = mkdtempSync(path.join(values.work ? path.resolve(values.work) : os.tmpdir(), "measure-"));
const pkg = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8"));
const bundle = path.join(ROOT, pkg.bin[pkg.name]);
if (!existsSync(bundle)) {
  console.error("build first: npm run build");
  process.exit(2);
}

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// Records the child's largest resident set size (kilobytes) in a file named by the environment.
const rssPreload = path.join(work, "rss.mjs");
writeFileSync(rssPreload, `import { writeFileSync } from "node:fs";\nprocess.on("exit", () => { if (process.env.MEASURE_RSS_OUT) writeFileSync(process.env.MEASURE_RSS_OUT, String(process.resourceUsage().maxRSS)); });\n`);

function timed(cmd, args, opts = {}) {
  const t0 = process.hrtime.bigint();
  const r = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 1 << 30, ...opts });
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  if (r.status !== 0 && r.status !== 1) throw new Error(`${cmd} ${args.join(" ")} exited ${r.status}: ${(r.stderr || "").slice(0, 400)}`);
  return { ms, stdout: r.stdout };
}

function scanRuns(target, label) {
  const times = [];
  let rssKb = 0;
  let inits = null;
  for (let i = 0; i < 3; i++) {
    const rssOut = path.join(work, `rss-${label}-${i}.txt`);
    const r = timed(process.execPath, ["--import", rssPreload, bundle, "scan", "--target", target, "--format", "json"], { env: { ...process.env, MEASURE_RSS_OUT: rssOut, NO_COLOR: "1" } });
    times.push(r.ms);
    rssKb = Math.max(rssKb, Number(readFileSync(rssOut, "utf8")));
    if (inits === null) {
      const report = JSON.parse(r.stdout);
      inits = { files: report.files, vendors: report.vendors.length, findings: report.findings.length, filesNotRead: report.filesNotRead.length };
    }
  }
  return { runsMs: times.map((t) => Math.round(t)), medianMs: Math.round(median(times)), maxRssMb: Math.round(rssKb / 1024), output: inits };
}

const record = {
  measured: "lightness",
  machine: { node: process.version, platform: `${os.platform()} ${os.release()}`, cpus: os.cpus().length },
  bundleBytes: readFileSync(bundle).length,
};

// The start of `--version`
const versionTimes = [];
for (let i = 0; i < RUNS; i++) versionTimes.push(timed(process.execPath, [bundle, "--version"]).ms);
const baseline = [];
for (let i = 0; i < RUNS; i++) baseline.push(timed(process.execPath, ["-e", "0"]).ms);
record.versionStart = { targetMs: 150, runsMs: versionTimes.map(Math.round), medianMs: Math.round(median(versionTimes)), nodeEmptyMedianMs: Math.round(median(baseline)) };

// The start through npx
const packDir = path.join(work, "pack");
mkdirSync(packDir);
const pack = spawnSync("npm", ["pack", "--pack-destination", packDir, "--ignore-scripts"], { cwd: ROOT, encoding: "utf8" });
if (pack.status !== 0) throw new Error(`npm pack failed: ${pack.stderr}`);
const tarball = path.join(packDir, readdirSync(packDir).find((f) => f.endsWith(".tgz")));
const npxTimes = [];
for (let i = 0; i < 3; i++) {
  const cache = path.join(work, `npm-cache-${i}`);
  const r = timed("npx", ["--yes", "--offline", "--cache", cache, "--package", tarball, "--", pkg.name, "--version"], { cwd: work, env: { ...process.env, npm_config_update_notifier: "false" } });
  if (!r.stdout.includes(pkg.version)) throw new Error(`npx printed ${JSON.stringify(r.stdout)}`);
  npxTimes.push(r.ms);
}
record.npxStart = { targetMs: 1500, tarballBytes: readFileSync(tarball).length, runsMs: npxTimes.map(Math.round), medianMs: Math.round(median(npxTimes)) };

// The two scans (the memory record from both)
const typical = path.join(work, "synthetic-2pct");
const worst = path.join(work, "synthetic-all");
record.trees = { typical: generateSynthetic(typical, { sdkShare: 0.02 }), worst: generateSynthetic(worst, { sdkShare: 1 }) };
record.scanTypical = { targetMs: 3000, ...scanRuns(typical, "typical") };
record.scanWorst = { targetMs: 20000, ...scanRuns(worst, "worst") };
record.memory = { targetWorstMaxRssMb: rssLimitFor().limitMb, typicalMaxRssMb: record.scanTypical.maxRssMb, worstMaxRssMb: record.scanWorst.maxRssMb };
record.pass = {
  versionStart: record.versionStart.medianMs <= 150,
  npxStart: record.npxStart.medianMs <= 1500,
  scanTypical: record.scanTypical.medianMs <= 3000,
  scanWorst: record.scanWorst.medianMs <= 20000,
  memory: record.memory.worstMaxRssMb <= record.memory.targetWorstMaxRssMb,
};

rmSync(work, { recursive: true, force: true });
const text = JSON.stringify(record, null, 2) + "\n";
if (values.out) writeFileSync(path.resolve(values.out), text);
process.stdout.write(text);
