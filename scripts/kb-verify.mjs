#!/usr/bin/env node
// Knowledge-base source check.
//
// Re-reads the source of every evidence item in kb/<vendor>.json:
// - tarball: the package tarball is fetched from the npm registry (the same file `npm pack`
//   would download), its sha512 integrity is checked, it is written into a NEW EMPTY directory
//   created for that one tarball, and read back and unpacked IN MEMORY. Nothing is extracted to
//   disk, nothing is installed, and no fetched file is ever run or imported: only the text of the
//   cited file is read, and the excerpt is looked for at the cited line (a multi-line excerpt may
//   continue on the next four lines; "…" separates fragments). A match that starts up to five
//   lines away is reported as moved.
// - doc: the page is fetched and the quote is looked for in its text (tags, Markdown emphasis and
//   backticks removed, whitespace collapsed). GitHub "blob" pages are read from their raw form.
// - cdn: the script is fetched and the excerpt is looked for (at the line when one is given).
// Absence claims (tarball evidence with line null) are listed as not checked.
//
// --latest repeats every tarball excerpt on the latest published version of the package and prints,
// per default row, either a range-widening suggestion (every excerpt still holds) or a notice that
// the default may have changed. Suggestions are never applied here.
//
// Development only: this script makes network requests and is never part of the bundle.
//
//   node scripts/kb-verify.mjs [--kb <dir>] [--vendor sentry,posthog] [--kinds tarball,doc,cdn]
//                              [--work <dir>] [--tarballs <dir>] [--latest] [--out <file>] [--keep]
//
// --tarballs <dir> reads <name>-<version>.tgz files (npm pack names: "@scope/pkg" -> "scope-pkg")
// from a local directory instead of the registry, and takes the highest version present there as
// "latest" (dry runs and tests). Exit status: 0 when everything checked holds, 1 otherwise, 2 for
// wrong arguments.

import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { gunzipSync } from "node:zlib";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REGISTRY = "https://registry.npmjs.org";
const USER_AGENT = "kb-verify (knowledge-base source check)";
const NEAR = 5;
const SPAN = 8;

// ---------------------------------------------------------------------------------------------
// Tar reading in memory (ustar, pax "x" headers, GNU "L" long names). Paths lose their first
// segment ("package/"). Only the files in `wanted` are kept.

export function readTgz(bytes, wanted) {
  const tar = gunzipSync(bytes);
  const out = new Map();
  let off = 0;
  let longName = null;
  while (off + 512 <= tar.length) {
    const h = tar.subarray(off, off + 512);
    if (h.every((b) => b === 0)) break;
    const str = (a, b) => h.subarray(a, b).toString("utf8").replace(/\0.*$/s, "");
    const size = parseInt(str(124, 136).trim() || "0", 8);
    const type = String.fromCharCode(h[156] || 48);
    const body = tar.subarray(off + 512, off + 512 + size);
    off += 512 + Math.ceil(size / 512) * 512;
    if (type === "x") {
      const m = /(?:^|\n)\d+ path=([^\n]*)\n/.exec(body.toString("utf8"));
      if (m) longName = m[1];
      continue;
    }
    if (type === "L") {
      longName = body.toString("utf8").replace(/\0.*$/s, "");
      continue;
    }
    const prefix = str(345, 500);
    const name = longName ?? (prefix ? `${prefix}/${str(0, 100)}` : str(0, 100));
    longName = null;
    if (type !== "0" && type !== "\0" && type !== "7") continue;
    const rel = name.replace(/^\.?\/?[^/]+\//, "");
    if (!wanted || wanted.has(rel)) out.set(rel, Buffer.from(body));
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Matching.

const norm = (s) => s.replace(/\s+/g, " ").trim();

function fragments(excerpt) {
  return excerpt
    .split(/…|\.\.\./)
    .map(norm)
    .filter((f) => f !== "");
}

function inOrder(haystack, frags) {
  let from = 0;
  let first = -1;
  for (const f of frags) {
    const i = haystack.indexOf(f, from);
    if (i < 0) return -1;
    if (first < 0) first = i;
    from = i + f.length;
  }
  return first;
}

/**
 * Bundler interop noise the drafts leave out of their excerpts: `(0, ns.fn)` calls,
 * `<module>_namespaceObject.` prefixes and the `*` that continues a block comment.
 */
export function canonical(line) {
  return line
    .replace(/\(0,\s*[\w$]+\.([\w$]+)\)/g, "$1")
    .replace(/\b[\w$]+_namespaceObject\./g, "")
    .replace(/^\s*\*(?!\/)\s?/, "");
}

/** Where the excerpt starts relative to `line` (0 = at it), or null. Raw text first, then canonical. */
export function findExcerpt(text, line, excerpt) {
  const raw = text.split(/\r?\n/);
  const frags = fragments(excerpt);
  if (frags.length === 0) return null;
  for (const [lines, fr] of [
    [raw, frags],
    [raw.map(canonical), frags.map((f) => norm(canonical(f)))],
  ]) {
    const at = (start) => {
      if (start < 1 || start > lines.length) return false;
      const first = norm(lines[start - 1]);
      const joined = norm(lines.slice(start - 1, start - 1 + 1 + SPAN).join(" "));
      const i = inOrder(joined, fr);
      return i >= 0 && i < Math.max(first.length, 1);
    };
    if (at(line)) return 0;
    for (let d = 1; d <= NEAR; d++) {
      if (at(line - d)) return -d;
      if (at(line + d)) return d;
    }
  }
  return null;
}

export function anywhere(text, excerpt) {
  if (inOrder(norm(text), fragments(excerpt)) >= 0) return true;
  const canon = norm(text.split(/\r?\n/).map(canonical).join(" "));
  return inOrder(canon, fragments(excerpt).map((f) => norm(canonical(f)))) >= 0;
}

export function pageText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;|&#160;/g, " ")
    .replace(/&quot;|&#34;/g, '"')
    .replace(/&#39;|&#x27;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, "&");
}

export function plainQuote(s) {
  return norm(s.replace(/\*\*|__|`/g, "").replace(/[‘’]/g, "'").replace(/[“”]/g, '"'));
}

// ---------------------------------------------------------------------------------------------
// Collecting evidence.

function esc(s) {
  return s.replace(/~/g, "~0").replace(/\//g, "~1");
}

export function collectEvidence(vendorJson) {
  const out = [];
  const walk = (v, p) => {
    if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${p}/${i}`));
    else if (v && typeof v === "object") {
      if (Array.isArray(v.evidence)) v.evidence.forEach((e, i) => out.push({ pointer: `${p}/evidence/${i}`, owner: p, evidence: e }));
      for (const [k, x] of Object.entries(v)) if (k !== "evidence") walk(x, `${p}/${esc(k)}`);
    }
  };
  walk(vendorJson, "");
  return out;
}

const tgzName = (pkg, version) => `${pkg.replace(/^@/, "").replace(/\//g, "-")}-${version}.tgz`;

// ---------------------------------------------------------------------------------------------
// Fetching.

async function fetchText(url) {
  const res = await fetch(url, { headers: { "user-agent": USER_AGENT }, redirect: "follow", signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return await res.text();
}

function rawGithub(url) {
  const m = /^https:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\/(.+)$/.exec(url);
  return m ? `https://raw.githubusercontent.com/${m[1]}/${m[2]}/${m[3]}` : url;
}

function makeSource(opts) {
  const memo = new Map();
  const latestMemo = new Map();
  const local = opts.tarballs ? readdirSync(opts.tarballs).filter((f) => f.endsWith(".tgz")) : null;
  async function bytesOf(pkg, version) {
    if (local) {
      const f = tgzName(pkg, version);
      if (!local.includes(f)) throw new Error(`no local tarball ${f}`);
      return readFileSync(path.join(opts.tarballs, f));
    }
    const meta = JSON.parse(await fetchText(`${REGISTRY}/${pkg.replace("/", "%2f")}/${version}`));
    const url = meta?.dist?.tarball;
    const integrity = meta?.dist?.integrity;
    if (typeof url !== "string" || !url.startsWith("https://")) throw new Error("registry gave no tarball URL");
    const res = await fetch(url, { headers: { "user-agent": USER_AGENT }, signal: AbortSignal.timeout(120_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status} for the tarball`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (typeof integrity === "string" && integrity.startsWith("sha512-")) {
      const got = `sha512-${createHash("sha512").update(buf).digest("base64")}`;
      if (got !== integrity) throw new Error("integrity mismatch");
    }
    // One new empty directory per tarball; the file is read back from it, never run.
    const dir = mkdtempSync(path.join(opts.work, "tb-"));
    const file = path.join(dir, tgzName(pkg, version));
    writeFileSync(file, buf);
    const back = readFileSync(file);
    if (!opts.keep) rmSync(dir, { recursive: true, force: true });
    return back;
  }
  return {
    async files(pkg, version, wanted) {
      const k = `${pkg}@${version}`;
      if (!memo.has(k)) memo.set(k, bytesOf(pkg, version).then((b) => readTgz(b, wanted)));
      return memo.get(k);
    },
    async latest(pkg) {
      if (!latestMemo.has(pkg)) {
        latestMemo.set(
          pkg,
          (async () => {
            if (local) {
              const prefix = `${pkg.replace(/^@/, "").replace(/\//g, "-")}-`;
              const versions = local
                .filter((f) => f.startsWith(prefix))
                .map((f) => f.slice(prefix.length, -4))
                .filter((v) => /^\d+\.\d+\.\d+$/.test(v))
                .sort(cmpVersions);
              if (versions.length === 0) throw new Error(`no local tarball for ${pkg}`);
              return versions[versions.length - 1];
            }
            const meta = JSON.parse(await fetchText(`${REGISTRY}/${pkg.replace("/", "%2f")}/latest`));
            if (typeof meta?.version !== "string") throw new Error("registry gave no latest version");
            return meta.version;
          })(),
        );
      }
      return latestMemo.get(pkg);
    },
  };
}

function cmpVersions(a, b) {
  const x = a.split(/[.-]/).map(Number);
  const y = b.split(/[.-]/).map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i], i);
      }
    }),
  );
  return out;
}

// ---------------------------------------------------------------------------------------------
// The check.

export async function verify(opts) {
  const files = readdirSync(opts.kb).filter((f) => f.endsWith(".json")).sort();
  const vendors = files
    .map((f) => JSON.parse(readFileSync(path.join(opts.kb, f), "utf8")))
    .filter((v) => !opts.vendors || opts.vendors.includes(v.vendor));
  const items = vendors.flatMap((v) => collectEvidence(v).map((x) => ({ vendor: v.vendor, ...x })));
  const src = makeSource(opts);
  const wanted = new Map();
  for (const it of items) {
    const e = it.evidence;
    if (e.kind !== "tarball") continue;
    const k = `${e.package}@${e.version}`;
    if (!wanted.has(k)) wanted.set(k, new Set());
    wanted.get(k).add(e.file);
  }
  const pages = new Map();
  const page = (url) => {
    if (!pages.has(url)) pages.set(url, fetchText(rawGithub(url)));
    return pages.get(url);
  };

  const results = await pool(items, opts.concurrency, async (it) => {
    const e = it.evidence;
    const base = { vendor: it.vendor, pointer: it.pointer, kind: e.kind };
    if (!opts.kinds.includes(e.kind)) return { ...base, status: "skipped", detail: "kind not selected" };
    try {
      if (e.kind === "tarball") {
        const where = `${e.package}@${e.version}:${e.file}:${e.line ?? "-"}`;
        if (e.line === null) return { ...base, status: "not-checked", detail: `absence claim, read by hand: ${where}` };
        const fs = await src.files(e.package, e.version, wanted.get(`${e.package}@${e.version}`));
        const buf = fs.get(e.file);
        if (!buf) return { ...base, status: "missing-file", detail: where };
        const d = findExcerpt(buf.toString("utf8"), e.line, e.excerpt);
        if (d === null) return { ...base, status: "mismatch", detail: where };
        return { ...base, status: d === 0 ? "ok" : "moved", detail: d === 0 ? where : `${where} (found at line ${e.line + d})` };
      }
      if (e.kind === "doc") {
        const text = plainQuote(pageText(await page(e.url)));
        return text.includes(plainQuote(e.quote))
          ? { ...base, status: "ok", detail: e.url }
          : { ...base, status: "not-found", detail: `${e.url} (the page may need JavaScript or have changed)` };
      }
      if (e.kind === "cdn") {
        const text = await page(e.url);
        const ok = typeof e.line === "number" ? findExcerpt(text, e.line, e.excerpt) !== null : anywhere(text, e.excerpt);
        return { ...base, status: ok ? "ok" : "not-found", detail: e.url };
      }
      return { ...base, status: "skipped", detail: "unknown kind" };
    } catch (err) {
      return { ...base, status: "fetch-failed", detail: `${e.package ? `${e.package}@${e.version}` : e.url}: ${err.message}` };
    }
  });

  const latest = opts.latest ? await checkLatest(vendors, src, opts) : [];
  const failed = results.filter((r) => ["missing-file", "mismatch", "not-found", "fetch-failed"].includes(r.status));
  const counts = {};
  for (const r of results) counts[r.status] = (counts[r.status] ?? 0) + 1;
  return { counts, failed: failed.length, results, latest };
}

async function checkLatest(vendors, src, opts) {
  const out = [];
  for (const v of vendors) {
    for (const [i, o] of (v.options ?? []).entries()) {
      for (const [j, d] of (o.defaults ?? []).entries()) {
        const ev = (d.evidence ?? []).filter((e) => e.kind === "tarball" && e.line !== null);
        if (ev.length === 0 || d.appliesTo?.kind !== "semver") continue;
        const top = [...d.checkedVersions].filter((x) => /^\d+\.\d+\.\d+$/.test(x)).sort(cmpVersions).pop();
        if (!top) continue;
        const notes = [];
        let holds = true;
        let latestOf = null;
        for (const e of ev) {
          try {
            const lat = await src.latest(e.package);
            latestOf = latestOf ?? lat;
            if (lat === e.version) continue;
            if (lat.split(".")[0] !== e.version.split(".")[0]) {
              holds = false;
              notes.push(`${e.package} has a new major ${lat}`);
              continue;
            }
            const fs = await src.files(e.package, lat, new Set([e.file]));
            const buf = fs.get(e.file);
            if (!buf || !anywhere(buf.toString("utf8"), e.excerpt)) {
              holds = false;
              notes.push(`${e.package}@${lat}:${e.file} no longer contains "${e.excerpt.slice(0, 60)}"`);
            }
          } catch (err) {
            holds = false;
            notes.push(`${e.package}: ${err.message}`);
          }
        }
        if (!latestOf || latestOf === top || cmpVersions(latestOf, top) <= 0) continue;
        out.push({
          vendor: v.vendor,
          pointer: `/options/${i}/defaults/${j}`,
          option: o.id,
          versions: d.versions,
          result: holds ? "widen" : "may-have-changed",
          detail: holds ? `every excerpt holds in ${latestOf}; the range may extend to <=${latestOf}` : notes.join("; "),
        });
      }
    }
  }
  return out;
}

async function main() {
  const { values } = parseArgs({
    options: {
      kb: { type: "string", default: path.join(ROOT, "kb") },
      vendor: { type: "string" },
      kinds: { type: "string", default: "tarball,doc,cdn" },
      work: { type: "string" },
      tarballs: { type: "string" },
      latest: { type: "boolean", default: false },
      out: { type: "string" },
      keep: { type: "boolean", default: false },
      concurrency: { type: "string", default: "6" },
    },
    strict: true,
  });
  if (!values.tarballs && !values.work) {
    process.stderr.write("usage: kb-verify [--kb <dir>] [--vendor a,b] [--kinds tarball,doc,cdn] (--work <dir> | --tarballs <dir>) [--latest] [--out <file>]\n");
    process.exitCode = 2;
    return;
  }
  if (values.work) mkdirSync(values.work, { recursive: true });
  const report = await verify({
    kb: values.kb,
    vendors: values.vendor ? values.vendor.split(",") : null,
    kinds: values.kinds.split(","),
    work: values.work,
    tarballs: values.tarballs,
    latest: values.latest,
    keep: values.keep,
    concurrency: Number(values.concurrency) || 6,
  });
  if (values.out) writeFileSync(values.out, JSON.stringify(report, null, 2) + "\n");
  const lines = [`evidence items: ${Object.entries(report.counts).sort().map(([k, n]) => `${k} ${n}`).join(", ")}`];
  for (const r of report.results.filter((x) => x.status !== "ok" && x.status !== "skipped" && x.status !== "not-checked")) {
    lines.push(`  ${r.status.padEnd(12)} ${r.vendor} ${r.pointer}  ${r.detail}`);
  }
  for (const l of report.latest) lines.push(`  latest: ${l.result.padEnd(16)} ${l.vendor} ${l.option} [${l.versions}]  ${l.detail}`);
  process.stdout.write(lines.join("\n") + "\n");
  process.exitCode = report.failed > 0 ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
