// The assignment init shape: a snippet that hands the SDK its settings by assigning an
// object to a global (`X.init = { ... }`, `window._xConfig = { ... }`, `var _xConfig = { ... }` at a
// classic script's top level) is an init site whose config is the assigned object. Vendor-free: a
// synthetic vendor with an assignment shape, beside the synthetic knowledge base.

import { describe, expect, it } from "vitest";
import { findInitSites } from "../../src/facts/init.ts";
import { buildNeedles } from "../../src/walk/prefilter.ts";
import { validateKbVendor } from "../../src/kb/schema.ts";
import type { InitSite, KbVendor, KnowledgeBase, ResolvedValue, VendorId } from "../../src/types.ts";
import { project } from "./helpers.ts";
import { TEST_KB } from "./test-kb.ts";

const ACME = "acme" as VendorId;

const acme: KbVendor = {
  vendor: ACME,
  checked: "2026-11-30",
  packages: [],
  markers: [],
  regions: [],
  scrubbingHooks: [],
  notVisibleFromCode: [],
  keys: [],
  options: [],
  initShapes: [
    {
      id: "acme-assign",
      shape: "ACME.init = { ... } | window._acmeConfig = { ... }",
      importFrom: [],
      configArgIndex: null,
      match: { kind: "assign", globalPaths: [["ACME", "init"], ["_acmeConfig"]] },
    },
  ],
};

const KB: KnowledgeBase = { ...TEST_KB, vendors: [...TEST_KB.vendors, acme] };

function sites(files: Record<string, string>): InitSite[] {
  const p = project(files, KB);
  return findInitSites(p.allFacts(), KB, p.resolver).filter((s) => s.vendor === ACME);
}

function keys(v: ResolvedValue | null): string {
  if (v === null) return "null";
  if (v.kind !== "object") return v.kind;
  return v.properties.map((p) => p.key).sort().join(",");
}

const page = (...lines: string[]): string => ["<!doctype html>", "<html>", "<head>", "<script>", ...lines, "</script>", "</head>", "</html>"].join("\n");

describe("assignment init shape", () => {
  it("reads the object assigned to a global path as the config of a snippet site", () => {
    const got = sites({ "index.html": page("window.ACME || (ACME = {});", "ACME.init = { replay: { enabled: true }, mask: '' };") });
    expect(got.map((s) => [s.shapeId, s.delivery, s.package, s.location.startLine, s.location.startColumn, keys(s.config), s.key])).toEqual([["acme-assign", "snippet", null, 6, 1, "mask,replay", null]]);
  });

  it("reads the assignment through window, globalThis or self, and a top-level var of a classic script", () => {
    expect(sites({ "a.html": page("window._acmeConfig = { a: 1 };") }).map((s) => keys(s.config))).toEqual(["a"]);
    expect(sites({ "b.html": page("globalThis.ACME = globalThis.ACME || {};", "globalThis.ACME.init = { b: 1 };") }).map((s) => keys(s.config))).toEqual(["b"]);
    expect(sites({ "c.html": page("var _acmeConfig = { c: 1 };") }).map((s) => keys(s.config))).toEqual(["c"]);
    expect(sites({ "d.js": "var NAME = 1;\nself._acmeConfig = { d: 1 };\n" }).map((s) => keys(s.config))).toEqual(["d"]);
  });

  it("follows a constant the assignment names, as a call's argument is followed", () => {
    const got = sites({ "index.html": page("const settings = { replay: { enabled: false } };", "ACME.init = settings;") });
    expect(got.map((s) => keys(s.config))).toEqual(["replay"]);
  });

  it("is no site where the name is a local binding, an import, another path or another operator", () => {
    expect(sites({ "a.html": page("function setup() {", "  var _acmeConfig = { a: 1 };", "  return _acmeConfig;", "}") })).toEqual([]);
    expect(sites({ "b.html": page("function setup(ACME) {", "  ACME.init = { a: 1 };", "}") })).toEqual([]);
    expect(sites({ "c.ts": 'import ACME from "elsewhere";\nACME.init = { a: 1 };\n' })).toEqual([]);
    expect(sites({ "d.html": page("ACME.init.replay = { a: 1 };", "ACME.initial = { a: 1 };", "ACME.init ||= { a: 1 };") })).toEqual([]);
    expect(sites({ "e.html": page("let _acmeConfig = { a: 1 };", "const other = { _acmeConfig: { a: 1 } };") })).toEqual([]);
  });

  it("is one site per assignment, at the assignment, and the prefilter keeps a file that holds one", () => {
    const got = sites({ "index.html": page("ACME.init = { a: 1 };", "ACME.init = { b: 1 };") });
    expect(got.map((s) => `${s.location.startLine} ${keys(s.config)}`)).toEqual(["5 a", "6 b"]);
    // Needles are lower-cased and a needle inside another is dropped: "acme" keeps both roots' files.
    expect(buildNeedles({ ...KB, vendors: [acme] }).strings).toEqual(["acme"]);
  });

  it("is a match kind the schema accepts, with global paths and optional concerns", () => {
    expect(validateKbVendor(JSON.parse(JSON.stringify(acme))).filter((i) => i.pointer.includes("/match"))).toEqual([]);
    const bad = JSON.parse(JSON.stringify(acme));
    bad.initShapes[0].match = { kind: "assign", globalPaths: [] };
    expect(validateKbVendor(bad).map((i) => i.pointer)).toContain("/initShapes/0/match/globalPaths");
  });
});
