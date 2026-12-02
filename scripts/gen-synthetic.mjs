// Synthetic target trees for the lightness measurements.
//
//   node scripts/gen-synthetic.mjs --out <dir> [--files 5000] [--bytes 20000000] [--sdk-share 0.02]
//
// Writes `files` TypeScript/TSX source files of about bytes/files bytes each, spread over 50
// directories, plus a package.json and an npm v3 lockfile. A share `sdk-share` of the files (0.02 by
// default, 1 for the worst case) initialises an analytics or error-monitoring SDK; the others never
// mention one. The content depends only on the arguments, so two runs give the same bytes. Nothing in
// the tree is run; it is read as text by the checker.

import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const WORDS = ["order", "invoice", "account", "basket", "ledger", "report", "ticket", "schedule", "shipment", "catalog", "review", "booking"];

function plainBlock(i, j) {
  const w = WORDS[(i + j) % WORDS.length];
  const W = w[0].toUpperCase() + w.slice(1);
  return `
export interface ${W}Row${j} {
  id: string;
  total: number;
  createdAt: string;
  lines: { sku: string; quantity: number; price: number }[];
}

export function summarise${W}${j}(rows: ${W}Row${j}[]): { count: number; sum: number } {
  let sum = 0;
  for (const row of rows) {
    for (const line of row.lines) sum += line.quantity * line.price;
  }
  return { count: rows.length, sum: Math.round(sum * 100) / 100 };
}

export const ${w}Labels${j} = ["draft", "open", "closed", "archived"].map((s, k) => ({ key: s, order: k + ${j} }));
`;
}

function sdkBlock(i) {
  if (i % 2 === 0) {
    return `import * as Sentry from "@sentry/react";

Sentry.init({
  dsn: "https://0123456789abcdef0123456789abcdef@o1.ingest.sentry.io/1",
  replaysSessionSampleRate: 0.1,
  replaysOnErrorSampleRate: 1.0,
  integrations: [Sentry.replayIntegration({ maskAllText: true, blockAllMedia: true })],
});
`;
  }
  return `import posthog from "posthog-js";

posthog.init("phc_${"0123456789abcdefABCDEF".repeat(2)}", {
  api_host: "https://eu.i.posthog.com",
  session_recording: { maskAllInputs: true },
});
`;
}

/**
 * Memory on the worst case (`sdkShare: 1`, every tree kept for the whole run): the scan finishes with its
 * JavaScript heap capped at `heapCapMb` (every Node.js major), and its largest resident set stays within
 * `maxRssMb`. Measured 2026-11-26 (Node 22.19, linux x64): live heap at most 1,194 MB after collection, resident set
 * 1,386-1,412 MB, no finish with a 1,024 MB heap; the limits leave about 30 % and 20 % above that.
 * The resident set beside the same heap differs by Node.js major, so a major may have a limit of its own
 * (`maxRssMbByMajor`), each from a measurement written in RSS_LIMIT_SOURCES; a major without one uses `maxRssMb`.
 * test/timing/memory.test.ts checks both and prints the resident set it measured, the limit and its source;
 * scripts/measure.mjs records the resident set against the running major's limit.
 */
export const MEMORY_LIMITS = { heapCapMb: 1536, maxRssMb: 1700, maxRssMbByMajor: { 24: 2120 } };

/** Where each resident-set limit comes from. */
export const RSS_LIMIT_SOURCES = {
  default: "Node 22.19, linux x64, 2026-11-26: 1,386-1,412 MB measured here, plus about 20 %",
  24: "Node 24.22.3, linux x64: 1,764 MB measured once by the public repository's CI (2026-12-02), plus about 20 %; to be set again from three CI runs",
};

/** The resident-set limit (MB) for a Node.js major (default: the running one), with where it comes from. */
export function rssLimitFor(major = Number(process.versions.node.split(".")[0])) {
  const own = MEMORY_LIMITS.maxRssMbByMajor[major];
  return own === undefined ? { limitMb: MEMORY_LIMITS.maxRssMb, source: RSS_LIMIT_SOURCES.default } : { limitMb: own, source: RSS_LIMIT_SOURCES[major] };
}

/** Writes the tree; returns the number of files and bytes written (source files only). */
export function generateSynthetic(root, { files = 5000, bytes = 20_000_000, sdkShare = 0.02 } = {}) {
  const perFile = Math.max(200, Math.floor(bytes / files));
  const sdkEvery = sdkShare <= 0 ? Infinity : Math.max(1, Math.round(1 / sdkShare));
  let written = 0;
  for (let i = 0; i < files; i++) {
    const dir = path.join(root, "src", `area${String(i % 50).padStart(2, "0")}`);
    mkdirSync(dir, { recursive: true });
    const tsx = i % 3 === 0;
    let text = i % sdkEvery === 0 ? sdkBlock(Math.floor(i / sdkEvery)) : "";
    for (let j = 0; text.length < perFile; j++) text += plainBlock(i, j);
    if (tsx) text += `\nexport function View${i}() {\n  return <section className="panel">{"item ${i}"}</section>;\n}\n`;
    const file = path.join(dir, `module${String(i).padStart(4, "0")}.${tsx ? "tsx" : "ts"}`);
    writeFileSync(file, text);
    written += Buffer.byteLength(text);
  }
  const deps = { "@sentry/react": "10.78.0", "posthog-js": "1.300.0", react: "19.0.0" };
  writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "synthetic-app", private: true, main: "src/area00/module0000.tsx", dependencies: deps }, null, 2) + "\n");
  const packages = { "": { name: "synthetic-app", dependencies: deps } };
  for (const [name, version] of Object.entries(deps)) packages[`node_modules/${name}`] = { version };
  writeFileSync(path.join(root, "package-lock.json"), JSON.stringify({ name: "synthetic-app", lockfileVersion: 3, requires: true, packages }, null, 2) + "\n");
  return { files, bytes: written, sdkFiles: sdkEvery === Infinity ? 0 : Math.ceil(files / sdkEvery) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({
    options: { out: { type: "string" }, files: { type: "string" }, bytes: { type: "string" }, "sdk-share": { type: "string" } },
    strict: true,
  });
  if (!values.out) {
    console.error("usage: node scripts/gen-synthetic.mjs --out <dir> [--files 5000] [--bytes 20000000] [--sdk-share 0.02]");
    process.exit(2);
  }
  const result = generateSynthetic(path.resolve(values.out), {
    files: values.files ? Number(values.files) : undefined,
    bytes: values.bytes ? Number(values.bytes) : undefined,
    sdkShare: values["sdk-share"] ? Number(values["sdk-share"]) : undefined,
  });
  console.log(JSON.stringify(result));
}
