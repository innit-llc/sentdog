// No secret key's value in any output, found by where it is written: for every option the knowledge
// base names as carrying a key that is not public by design (KbKey.initOptions), verified or not, a
// tree holds one init of each of the row's shapes with its own synthetic value at that option, and
// every command that reads a target (scan, inventory, baseline), in every format, written to stdout
// or to a file, prints none of them. The tree is built from the knowledge base itself, so a row
// added later is planted without editing this file.
//
// And every key the knowledge base marks as not public by design either has a pattern, or names
// where it is written (an init option or an environment variable), or is listed below with the
// reason no init of the knowledge base can carry it.

import { rmSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { loadKnowledgeBase } from "../../src/kb/load.ts";
import type { InitShapeMatch } from "../../src/types.ts";
import { tempDir, writeTree, type TreeSpec } from "../harness/tree.ts";
import { runCli } from "../report/ci-tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const kb = loadKnowledgeBase();

/**
 * Keys not public by design with no pattern and no row saying where they are written, each with why
 * no init the knowledge base reads can carry it. A key that gets a row must leave this list.
 */
const NOT_WRITTEN_AT_AN_INIT: Record<string, string> = {
  "amplitude | secret key": "used only by the vendor's HTTP APIs (basic authentication), never by an init the knowledge base reads",
  "customerio | secret key sk_ (server)": "the server client's init shape (cio-node) has no machine match, so no init of it is found",
  "matomo | token_auth": "a parameter of the tracking HTTP API, never an option of an init the knowledge base reads",
  "statsig | Server Secret key": "the vendor's server packages have no init shape in the knowledge base",
};

let seed = 0x51d2c3;
function value(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  let out = "";
  for (let i = 0; i < 28; i += 1) {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    out += alphabet[(seed >>> 8) % alphabet.length];
  }
  return out;
}

/** An object literal with `text` at `path`. */
function nested(path: readonly string[], text: string): string {
  return path.reduceRight((inner, seg) => `{ ${JSON.stringify(seg)}: ${inner} }`, JSON.stringify(text));
}

interface Planted {
  what: string;
  value: string;
  shapeId: string;
  vendor: string;
}

/** One file per option row and shape: an init of that shape with a fresh value at the row's path. */
function initSource(match: InitShapeMatch, pkg: string, path: readonly string[], text: string, n: number): { file: string; source: string } | null {
  if (match.kind === "jsx") {
    const name = match.exportNames[0] as string;
    const props = path.length === 1 && match.configFromProps === true ? `${path[0]}=${JSON.stringify(text)}` : path.length === 0 && match.keyProp !== undefined && match.keyProp !== null ? `${match.keyProp}=${JSON.stringify(text)}` : match.configProp !== undefined && match.configProp !== null ? `${match.configProp}={${nested(path, text)}}` : null;
    if (props === null) return null;
    return { file: `src/k${n}.tsx`, source: [`import { ${name} } from ${JSON.stringify(pkg)};`, `export const C${n} = () => <${name} ${props} />;`, ""].join("\n") };
  }
  if (match.kind !== "new" && match.kind !== "call") return null;
  const exportPath = match.exportPaths[0];
  if (exportPath === undefined) return null;
  const [head, ...rest] = exportPath as [string, ...string[]];
  const local = `m${n}`;
  const imported = head === "default" ? `import ${local} from ${JSON.stringify(pkg)};` : `import { ${head} as ${local} } from ${JSON.stringify(pkg)};`;
  const callee = [local, ...rest].join(".");
  const args: string[] = [];
  const configAt = match.configArgIndex ?? null;
  const keyAt = match.keyArgIndex ?? null;
  const width = Math.max(configAt ?? -1, keyAt ?? -1) + 1;
  for (let i = 0; i < width; i += 1) {
    if (path.length === 0 && i === keyAt) args.push(JSON.stringify(text));
    else if (path.length > 0 && i === configAt) args.push(nested(path, text));
    else if (i === keyAt) args.push('"public-id"');
    else args.push("{}");
  }
  if (path.length > 0 && configAt === null) return null;
  if (path.length === 0 && keyAt === null) return null;
  return { file: `src/k${n}.ts`, source: [imported, `export const v${n} = ${match.kind === "new" ? "new " : ""}${callee}(${args.join(", ")});`, ""].join("\n") };
}

const planted: Planted[] = [];
const unplantable: string[] = [];
const files: TreeSpec = {};
const packages = new Set<string>();
for (const v of kb.vendors) {
  for (const k of v.keys) {
    if (k.publicByDesign !== false) continue;
    for (const o of k.initOptions ?? []) {
      for (const shapeId of o.shapes) {
        const shape = v.initShapes.find((s) => s.id === shapeId);
        const pkg = shape?.importFrom?.[0];
        const n = planted.length + unplantable.length;
        const text = value();
        const src = shape?.match === undefined || pkg === undefined ? null : initSource(shape.match, pkg, o.path, text, n);
        const what = `${v.vendor} | ${k.name} | ${shapeId} | ${o.path.join(".") || "(key argument)"} (${o.status})`;
        if (src === null || pkg === undefined) {
          unplantable.push(what);
          continue;
        }
        files[src.file] = src.source;
        packages.add(pkg);
        planted.push({ what, value: text, shapeId, vendor: v.vendor });
      }
    }
  }
}
files["package.json"] = JSON.stringify({ name: "option-keys", version: "1.0.0", private: true, dependencies: Object.fromEntries([...packages].sort().map((p) => [p, "1.0.0"])) }, null, 2);

describe("no value written at a secret key's option in any output", () => {
  it("every key not public by design has a pattern, names where it is written, or is listed with the reason it cannot be", () => {
    const silent = kb.vendors
      .flatMap((v) => v.keys.filter((k) => k.publicByDesign === false && k.pattern === null && (k.initOptions ?? []).length === 0 && (k.envVars ?? []).length === 0).map((k) => `${v.vendor} | ${k.name}`))
      .sort();
    expect(silent).toEqual(Object.keys(NOT_WRITTEN_AT_AN_INIT).sort());
  });

  it("every option row of every status is planted, unverified rows included", () => {
    expect(unplantable).toEqual([]);
    expect(planted.some((p) => p.what.endsWith("(unverified)"))).toBe(true);
    expect(planted.length).toBeGreaterThan(15);
  });

  const root = tempDir("option-key-redaction");
  dirs.push(root);
  writeTree(root, files);
  const runs: [string, string[]][] = [
    ["scan (terminal, --verbose)", ["scan", "--target", root, "--verbose"]],
    ["scan json", ["scan", "--target", root, "--format", "json"]],
    ["scan sarif", ["scan", "--target", root, "--format", "sarif"]],
    ["scan md", ["scan", "--target", root, "--format", "md"]],
    ["scan json --out", ["scan", "--target", root, "--format", "json", "--out", "scan.json", "--verbose"]],
    ["inventory (terminal, --verbose)", ["inventory", "--target", root, "--verbose"]],
    ["inventory json", ["inventory", "--target", root, "--format", "json"]],
    ["inventory json --out", ["inventory", "--target", root, "--format", "json", "--out", "inventory.json", "--verbose"]],
    ["baseline", ["baseline", "--target", root, "--out", "baseline.json"]],
  ];
  const outputs = new Map(
    runs.map(([name, args]) => {
      const run = runCli(args);
      return [name, `${run.out}\n${run.err}\n${run.written.map((w) => w.text).join("\n")}`];
    }),
  );

  it("the inits are found (the test is not empty): every planted shape is an init in the inventory", () => {
    const inv = JSON.parse(outputs.get("inventory json") as string) as { inits: { site: { vendor: string; shapeId: string } }[] };
    const found = new Set(inv.inits.map((i) => `${i.site.vendor} ${i.site.shapeId}`));
    expect(planted.filter((p) => !found.has(`${p.vendor} ${p.shapeId}`)).map((p) => p.what)).toEqual([]);
    expect(outputs.get("inventory json")).toContain("<redacted>");
  });

  for (const [name] of runs) {
    it(`${name}: no planted value`, () => {
      const text = outputs.get(name) as string;
      expect(planted.filter((p) => text.includes(p.value)).map((p) => p.what)).toEqual([]);
    });
  }
});
