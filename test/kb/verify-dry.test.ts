// A dry run of kb:verify on local tarballs written for this test (no network), and an inspection of
// the two knowledge-base scripts: they fetch and read text only, never install and never run what
// they fetch.

import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { parse } from "@babel/parser";
import { describe, expect, it } from "vitest";
import { PACKAGE_ROOT } from "../harness/paths.ts";
import { tempDir } from "../harness/tree.ts";

const VERIFY = path.join(PACKAGE_ROOT, "scripts", "kb-verify.mjs");
const IMPORT = path.join(PACKAGE_ROOT, "scripts", "kb-import.mjs");
const PRESENCE_IMPORT = path.join(PACKAGE_ROOT, "scripts", "presence-import.mjs");

/** A minimal ustar archive with every file under "package/", gzipped like an npm tarball. */
function tgz(files: Record<string, string>): Buffer {
  const blocks: Buffer[] = [];
  for (const [name, text] of Object.entries(files)) {
    const body = Buffer.from(text, "utf8");
    const h = Buffer.alloc(512);
    h.write(`package/${name}`, 0, "utf8");
    h.write("0000644\0", 100);
    h.write("0000000\0", 108);
    h.write("0000000\0", 116);
    h.write(body.length.toString(8).padStart(11, "0") + "\0", 124);
    h.write("00000000000\0", 136);
    h.write("        ", 148);
    h.write("0", 156);
    h.write("ustar\0", 257);
    h.write("00", 263);
    let sum = 0;
    for (const b of h) sum += b;
    h.write(sum.toString(8).padStart(6, "0") + "\0 ", 148);
    blocks.push(h, body, Buffer.alloc((512 - (body.length % 512)) % 512));
  }
  blocks.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(blocks));
}

const V1 = ["// synthetic recorder", "const maskAll = true;", "function start() {", "  return 1;", "}", "export { maskAll, start };"].join("\n");
const V2 = ["// synthetic recorder, next release", "const unrelated = 0;", "const maskAll = true;", "export { maskAll };"].join("\n");

const ev = (line: number | null, excerpt: string, file = "dist/index.js", pkg = "example-recorder", version = "1.0.0") => ({
  kind: "tarball",
  package: pkg,
  version,
  file,
  line,
  excerpt,
});

const VENDOR = {
  vendor: "rrweb",
  checked: "2026-01-02",
  options: [
    {
      id: "example.maskAll",
      defaults: [{ versions: "=1.0.0", appliesTo: { kind: "semver", range: "=1.0.0" }, checkedVersions: ["1.0.0"], status: "verified-code", evidence: [ev(2, "const maskAll = true;")] }],
    },
    {
      id: "example.start",
      defaults: [{ versions: "=1.0.0", appliesTo: { kind: "semver", range: "=1.0.0" }, checkedVersions: ["1.0.0"], status: "verified-code", evidence: [ev(3, "function start() { … return 1;")] }],
    },
  ],
  markers: [
    {
      name: "statuses",
      status: "verified-code",
      evidence: [
        ev(4, "function start() {"),
        ev(2, "const maskAll = false;"),
        ev(1, "anything", "dist/missing.js"),
        ev(null, "no occurrence of record()"),
        ev(1, "anything", "dist/index.js", "other-package"),
      ],
    },
  ],
};

function dryRun() {
  const root = tempDir("kb-verify-");
  const kbDir = path.join(root, "kb");
  const tbDir = path.join(root, "tarballs");
  mkdirSync(kbDir);
  mkdirSync(tbDir);
  writeFileSync(path.join(kbDir, "rrweb.json"), JSON.stringify(VENDOR));
  writeFileSync(path.join(tbDir, "example-recorder-1.0.0.tgz"), tgz({ "dist/index.js": V1 }));
  writeFileSync(path.join(tbDir, "example-recorder-1.1.0.tgz"), tgz({ "dist/index.js": V2 }));
  const out = path.join(root, "report.json");
  const res = spawnSync(process.execPath, [VERIFY, "--kb", kbDir, "--tarballs", tbDir, "--kinds", "tarball", "--latest", "--out", out], { encoding: "utf8" });
  return { res, report: JSON.parse(readFileSync(out, "utf8")) };
}

describe("kb:verify dry run on local tarballs", () => {
  const { res, report } = dryRun();
  const status = (pointer: string) => report.results.find((r: { pointer: string }) => r.pointer === pointer)?.status;

  it("exits 1 when an excerpt does not hold", () => {
    expect(res.status).toBe(1);
    expect(report.failed).toBe(3);
  });

  it("checks each excerpt at its line, across lines and around a moved line", () => {
    expect(status("/options/0/defaults/0/evidence/0")).toBe("ok");
    expect(status("/options/1/defaults/0/evidence/0")).toBe("ok");
    expect(status("/markers/0/evidence/0")).toBe("moved");
  });

  it("reports a wrong excerpt, a missing file, an unavailable package and an absence claim apart", () => {
    expect(status("/markers/0/evidence/1")).toBe("mismatch");
    expect(status("/markers/0/evidence/2")).toBe("missing-file");
    expect(status("/markers/0/evidence/4")).toBe("fetch-failed");
    expect(status("/markers/0/evidence/3")).toBe("not-checked");
  });

  it("--latest suggests widening where every excerpt holds, and flags a possible change elsewhere", () => {
    expect(report.latest).toEqual([
      { vendor: "rrweb", pointer: "/options/0/defaults/0", option: "example.maskAll", versions: "=1.0.0", result: "widen", detail: "every excerpt holds in 1.1.0; the range may extend to <=1.1.0" },
      {
        vendor: "rrweb",
        pointer: "/options/1/defaults/0",
        option: "example.start",
        versions: "=1.0.0",
        result: "may-have-changed",
        detail: 'example-recorder@1.1.0:dist/index.js no longer contains "function start() { … return 1;"',
      },
    ]);
  });

  it("gives the same report twice", () => {
    expect(dryRun().report).toEqual(report);
  });
});

describe("the knowledge-base scripts fetch and read, never install or run", () => {
  // ./presence-import.mjs: the presence list's derivation, a pure function of the bytes it is given
  // (checked below as well).
  const ALLOWED = new Set(["node:crypto", "node:fs", "node:path", "node:url", "node:util", "node:zlib", "../src/kb/schema.ts", "../src/version/semver.ts", "./presence-import.mjs"]);
  const FORBIDDEN_NAMES = new Set(["require", "eval", "Function", "spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork", "Worker", "runInNewContext", "runInThisContext"]);

  for (const file of [VERIFY, IMPORT, PRESENCE_IMPORT]) {
    it(`${path.basename(file)} imports only file, path and crypto modules and calls nothing that runs code`, () => {
      const source = readFileSync(file, "utf8");
      const ast = parse(source, { sourceType: "module" });
      const problems: string[] = [];
      const visit = (node: unknown) => {
        if (!node || typeof node !== "object") return;
        if (Array.isArray(node)) return node.forEach(visit);
        const n = node as { type?: string; [k: string]: unknown };
        if (n.type === "ImportDeclaration") {
          const src = (n["source"] as { value: string }).value;
          if (!ALLOWED.has(src)) problems.push(`imports ${src}`);
        }
        if (n.type === "ImportExpression" || (n.type === "CallExpression" && (n["callee"] as { type?: string })?.type === "Import")) problems.push("dynamic import");
        if (n.type === "CallExpression" || n.type === "NewExpression") {
          const callee = n["callee"] as { type?: string; name?: string; property?: { name?: string } };
          const name = callee?.type === "Identifier" ? callee.name : callee?.type === "MemberExpression" ? callee.property?.name : undefined;
          if (name && FORBIDDEN_NAMES.has(name) && !(name === "exec" && callee?.type === "MemberExpression")) problems.push(`calls ${name}`);
        }
        if ((n.type === "StringLiteral" || n.type === "TemplateElement") && /npm (install|ci|i)\b|node_modules\/\.bin/.test(JSON.stringify(n["value"]))) problems.push("names an install command");
        for (const [k, v] of Object.entries(n)) if (k !== "loc" && k !== "start" && k !== "end") visit(v);
      };
      visit(ast.program);
      expect(problems).toEqual([]);
    });
  }

  it("kb-verify writes each fetched tarball into a new empty directory and unpacks in memory only", () => {
    const source = readFileSync(VERIFY, "utf8");
    expect(source).toMatch(/mkdtempSync\(path\.join\(opts\.work, "tb-"\)\)/);
    expect(source).not.toMatch(/createWriteStream|extract\(/);
  });
});
