// The resolver reads literals, constants in the same file and in imported files (3 import hops,
// then depth-limit), spreads, ternary and logical operators (sets of values), environment variables
// (named unknowns) and anything else as a located unknown. Synthetic trees only.

import { describe, expect, it } from "vitest";
import type { Node as BabelNode } from "@babel/types";
import { walk } from "../../src/facts/ast.ts";
import { resolveImportPath } from "../../src/resolve/resolve.ts";
import type { ResolvedValue } from "../../src/types.ts";
import { project, type TestProject } from "../facts/helpers.ts";
import { TEST_KB } from "../facts/test-kb.ts";

/** Resolves the initialiser of `const probe = ...` in `file`. */
function probe(p: TestProject, file: string, name = "probe"): ResolvedValue {
  const facts = p.facts(file);
  let found: BabelNode | null = null;
  for (const { ast } of facts.asts) {
    walk(ast.program, (n) => {
      if (n.type === "VariableDeclarator" && n.id.type === "Identifier" && n.id.name === name && n.init) found = n.init as BabelNode;
    });
  }
  if (found === null) throw new Error(`no ${name} in ${file}`);
  return p.resolver.resolve({ file, node: found });
}

/** A compact view of a value for assertions. */
function view(v: ResolvedValue): unknown {
  switch (v.kind) {
    case "literal":
      return v.value;
    case "undefined":
      return "<undefined>";
    case "regex":
      return `/${v.pattern}/${v.flags}`;
    case "template":
      return { template: v.quasis, expressions: v.expressions.map(view) };
    case "object":
      return { ...Object.fromEntries(v.properties.map((p) => [p.key, view(p.value)])), ...(v.opaque.length ? { "<opaque>": v.opaque.map(view) } : {}) };
    case "array":
      return v.elements.map(view);
    case "one-of":
      return { [v.operator]: v.options.map(view), test: v.testText };
    case "env":
      return `<env ${v.source}.${v.name}>`;
    case "call":
      return { call: `${v.callee.module ?? "<global>"}:${v.callee.path.join(".")}`, new: v.isNew, args: v.args.map(view) };
    case "function":
      return "<function>";
    case "unknown":
      return `<unknown ${v.reason}: ${v.text}>`;
  }
}

describe("literals and same-file constants", () => {
  it("reads literals, regexes, templates, negative numbers and folded booleans", () => {
    const p = project(
      {
        "a.ts": [
          'const probe = { s: "x", n: 0.5, neg: -1, b: true, nul: null, u: undefined, v: void 0, re: /ab+c/gi, t: `plain`, tt: `a${1}b`, minT: !0, minF: !1 };',
        ].join("\n"),
      },
      TEST_KB,
    );
    expect(view(probe(p, "a.ts"))).toEqual({
      s: "x",
      n: 0.5,
      neg: -1,
      b: true,
      nul: null,
      u: "<undefined>",
      v: "<undefined>",
      re: "/ab+c/gi",
      t: "plain",
      tt: { template: ["a", "b"], expressions: [1] },
      minT: true,
      minF: false,
    });
  });

  it("follows const, destructuring with defaults, members and array indexes in the same file", () => {
    const p = project(
      {
        "a.ts": [
          "const RATE = 0.25;",
          "const CFG = { replay: { rate: RATE, list: [1, 2] } } as const;",
          "const { replay: { rate }, missing = 7 } = CFG;",
          "const probe = { rate, missing, deep: CFG.replay.rate, idx: CFG.replay.list[1], key: CFG['replay'].rate, absent: CFG.nothing };",
        ].join("\n"),
      },
      TEST_KB,
    );
    expect(view(probe(p, "a.ts"))).toEqual({ rate: 0.25, missing: 7, deep: 0.25, idx: 2, key: 0.25, absent: "<undefined>" });
  });

  it("records where the value was written and the references followed, use site first", () => {
    const p = project({ "a.ts": ["const RATE = 0.25;", "const ALIAS = RATE;", "const probe = ALIAS;"].join("\n") }, TEST_KB);
    const v = probe(p, "a.ts");
    expect(v.kind).toBe("literal");
    expect(v.origin.at).toMatchObject({ file: "a.ts", startLine: 1, startColumn: 14, endColumn: 18 });
    expect(v.origin.via.map((l) => `${l.startLine}:${l.startColumn}`)).toEqual(["3:15", "2:15"]);
  });

  it("does not trust names assigned again or objects changed after their declaration", () => {
    const p = project(
      {
        "a.js": [
          "let rate = 0;",
          "if (window.prod) rate = 0.5;",
          "const cfg = { maskAllText: true };",
          "cfg.maskAllText = false;",
          "const other = { maskAllText: true };",
          "other[window.k] = false;",
          "const probe = { rate, cfg, other };",
        ].join("\n"),
      },
      TEST_KB,
    );
    expect(view(probe(p, "a.js"))).toEqual({
      rate: "<unknown expression: rate>",
      // The declared value may be replaced by the write: it is that value or another (run 1 defect).
      // A write that names a declared key changes that key only (U2-MUTATION reads named keys one by
      // one): no other key may have been added, so no opaque part (DG4's M).
      cfg: { maskAllText: { test: "cfg.maskAllText", "||": [true, "<unknown expression: cfg is changed after it is declared>"] } },
      // A write under a computed key may add any key, or replace a declared one: opaque, as before.
      other: {
        maskAllText: { test: "other.maskAllText", "||": [true, "<unknown expression: other is changed after it is declared>"] },
        "<opaque>": ["<unknown expression: other is changed after it is declared>"],
      },
    });
  });
});

describe("spreads", () => {
  it("applies spreads in order, last write wins, and keeps unknown spreads as opaque", () => {
    const p = project(
      {
        "a.ts": [
          "const base = { a: 1, b: 2 };",
          "declare const extra: Record<string, unknown>;",
          "const probe = { a: 0, ...base, b: 3, ...extra, ...null, c: [...[1, 2], 3] };",
        ].join("\n"),
      },
      TEST_KB,
    );
    const v = probe(p, "a.ts");
    expect(view(v)).toEqual({ a: 1, b: 3, c: [1, 2, 3], "<opaque>": ["<unknown expression: extra>"] });
    if (v.kind !== "object") throw new Error("object expected");
    expect(v.properties.map((q) => q.key)).toEqual(["a", "b", "c"]);
  });

  it("gives an unknown for a missing property of an object with opaque parts", () => {
    const p = project({ "a.js": ["const o = { ...window.cfg };", "const probe = o.rate;"].join("\n") }, TEST_KB);
    expect(view(probe(p, "a.js"))).toBe("<unknown expression: o.rate>");
  });
});

describe("ternary and logical operators", () => {
  it("gives the set of values with the test text", () => {
    const p = project(
      {
        "a.ts": [
          "declare const isProd: boolean;",
          "const probe = { t: isProd ? 0.1 : 0, or: window.rate || 0.5, and: window.on && 1, nn: window.x ?? 'd' };",
        ].join("\n"),
      },
      TEST_KB,
    );
    expect(view(probe(p, "a.ts"))).toEqual({
      t: { "?:": [0.1, 0], test: "isProd" },
      or: { "||": ["<unknown expression: window.rate>", 0.5], test: "window.rate" },
      and: { "&&": ["<unknown expression: window.on>", 1], test: "window.on" },
      nn: { "??": ["<unknown expression: window.x>", "d"], test: "window.x" },
    });
  });

  it("folds a literal test or left operand to the branch that runs", () => {
    const p = project({ "a.js": "const probe = { a: true ? 1 : 2, b: 0 || 'x', c: null ?? 3, d: '' && 4, e: 'k' || 5 };" }, TEST_KB);
    expect(view(probe(p, "a.js"))).toEqual({ a: 1, b: "x", c: 3, d: "", e: "k" });
  });

  it("reads a member of an expression with arms as each arm's member, as through a name bound to it", () => {
    const p = project(
      {
        "a.js": [
          "const probe = {",
          "  or: (window.p || {}).email,",
          "  nn: (window.p ?? { email: 'x' }).email,",
          "  t: (window.on ? window.p : {})['email'],",
          "  and: (window.on && window.p).email,",
          "  nested: (window.a || window.b || {}).email,",
          "  folded: (0 || window.p).email,",
          "};",
        ].join("\n"),
      },
      TEST_KB,
    );
    expect(view(probe(p, "a.js"))).toEqual({
      or: { "||": ["<unknown expression: window.p.email>", "<undefined>"], test: "window.p" },
      nn: { "??": ["<unknown expression: window.p.email>", "x"], test: "window.p" },
      t: { "?:": ["<unknown expression: window.p.email>", "<undefined>"], test: "window.on" },
      and: { "&&": ["<undefined>", "<unknown expression: window.p.email>"], test: "window.on" },
      nested: { "||": [{ "||": ["<unknown expression: window.a.email>", "<unknown expression: window.b.email>"], test: "window.a" }, "<undefined>"], test: "window.a || window.b" },
      folded: "<unknown expression: window.p.email>",
    });
  });

  it("reads a property through a set of objects", () => {
    const p = project({ "a.js": "const pick = window.p ? { r: 1 } : { r: 2 };\nconst probe = pick.r;" }, TEST_KB);
    expect(view(probe(p, "a.js"))).toEqual({ "?:": [1, 2], test: "window.p" });
  });
});

describe("environment variables", () => {
  it("names process.env and import.meta.env reads, destructured and aliased ones included", () => {
    const p = project(
      {
        "a.ts": [
          "const { SENTRY_DSN, OTHER = 'fallback' } = process.env;",
          "const env = import.meta.env;",
          "const probe = { a: process.env.PUBLIC_DSN, b: process.env['KEY'], c: import.meta.env.VITE_KEY, d: SENTRY_DSN, e: OTHER, f: env.VITE_HOST, g: process.env.X || 'y' };",
        ].join("\n"),
      },
      TEST_KB,
    );
    expect(view(probe(p, "a.ts"))).toEqual({
      a: "<env process.env.PUBLIC_DSN>",
      b: "<env process.env.KEY>",
      c: "<env import.meta.env.VITE_KEY>",
      d: "<env process.env.SENTRY_DSN>",
      e: { "??": ["<env process.env.OTHER>", "fallback"], test: "process.env.OTHER" },
      f: "<env import.meta.env.VITE_HOST>",
      g: { "||": ["<env process.env.X>", "y"], test: "process.env.X" },
    });
  });
});

describe("other expressions are located unknowns", () => {
  it("keeps the text and the location of what it cannot read", () => {
    const p = project(
      {
        "a.ts": [
          "function make(n: number) { const r = { rate: n }; return r; }",
          "const probe = { call: make(1), bin: 1 + 2, param: (x: number) => x, fn: make, method() { return 1; }, cls: class {}, aw: window.cfg };",
          "export function useIt(rate: number) { const probe2 = rate; return probe2; }",
          "function one(n: number) { return { rate: n, on: true }; }",
          "const probe3 = one(1);",
        ].join("\n"),
      },
      TEST_KB,
    );
    const v = probe(p, "a.ts");
    expect(view(v)).toEqual({
      call: "<unknown expression: make(1)>",
      bin: "<unknown expression: 1 + 2>",
      param: "<function>",
      fn: "<function>",
      method: "<function>",
      cls: "<unknown expression: class {}>",
      aw: "<unknown expression: window.cfg>",
    });
    if (v.kind !== "object") throw new Error("object expected");
    const call = v.properties.find((q) => q.key === "call")?.value;
    expect(call?.origin.at).toMatchObject({ startLine: 2, startColumn: 23, endColumn: 30 });
    expect(view(probe(p, "a.ts", "probe2"))).toBe("<unknown parameter: rate>");
    // A helper whose body is one `return` gives its expression, parameters unknown.
    expect(view(probe(p, "a.ts", "probe3"))).toEqual({ rate: "<unknown parameter: n>", on: true });
  });

  it("keeps calls whose callee resolves to an import or a global, with their arguments", () => {
    const p = project(
      {
        "a.ts": [
          'import * as Sentry from "@sentry/react";',
          'import { replayIntegration as replay } from "@sentry/react";',
          "const probe = [Sentry.replayIntegration({ maskAllText: false }), replay(), new Sentry.Replay(), window.Sentry.init({}), Object.freeze({ k: 1 })];",
        ].join("\n"),
      },
      TEST_KB,
    );
    expect(view(probe(p, "a.ts"))).toEqual([
      { call: "@sentry/react:replayIntegration", new: false, args: [{ maskAllText: false }] },
      { call: "@sentry/react:replayIntegration", new: false, args: [] },
      { call: "@sentry/react:Replay", new: true, args: [] },
      { call: "<global>:Sentry.init", new: false, args: [{}] },
      { k: 1 },
    ]);
  });

  it("stops on reference cycles", () => {
    const p = project({ "a.js": "var a = b;\nvar b = a;\nconst probe = a;" }, TEST_KB);
    expect(view(probe(p, "a.js"))).toMatch(/^<unknown depth-limit: /);
  });
});

describe("imported constants, three hops", () => {
  const tree = {
    "src/index.ts": [
      'import { ONE } from "./one";',
      'import * as consts from "./one";',
      'import TWO_DEFAULT from "./two";',
      'import { THREE } from "./one";',
      'import { FOUR } from "./one";',
      'import { pkg } from "some-package";',
      'const { CJS } = require("./cjs");',
      "const probe = { one: ONE, ns: consts.ONE, def: TWO_DEFAULT, three: THREE, four: FOUR, pkg, cjs: CJS };",
    ].join("\n"),
    "src/one.ts": ['export const ONE = 1;', 'export { THREE, FOUR } from "./two";'].join("\n"),
    "src/two/index.ts": ['import { T } from "../three";', "export const THREE = T;", 'export * from "../three";', "export default 2;"].join("\n"),
    "src/three.js": ['export const T = 3;', 'export { F as FOUR } from "./four.js";'].join("\n"),
    "src/four.ts": "export const F = 4;\n",
    "src/cjs.cjs": "module.exports = { CJS: 'c' };\n",
  };

  it("follows up to three import hops and gives depth-limit after that", () => {
    const p = project(tree, TEST_KB);
    expect(view(probe(p, "src/index.ts"))).toEqual({
      one: 1,
      ns: 1,
      def: 2,
      three: 3,
      four: "<unknown depth-limit: FOUR>",
      pkg: "<unknown unresolved-import: pkg>",
      cjs: "c",
    });
  });

  it("reads import targets through the loader, whatever the prefilter kept", () => {
    const p = project(tree, TEST_KB);
    probe(p, "src/index.ts");
    expect(p.loader.loaded).toEqual(expect.arrayContaining(["src/one.ts", "src/two/index.ts", "src/three.js", "src/cjs.cjs"]));
  });

  it("records the reference in each file on the way", () => {
    const p = project(tree, TEST_KB);
    const v = probe(p, "src/index.ts");
    if (v.kind !== "object") throw new Error("object expected");
    const three = v.properties.find((q) => q.key === "three")?.value;
    expect(three?.origin.at.file).toBe("src/three.js");
    expect(three?.origin.via.map((l) => l.file)).toEqual(["src/index.ts", "src/two/index.ts"]);
  });
});

describe("callees", () => {
  it("gives the export path for namespace, named, default and require imports, and the global path otherwise", () => {
    const p = project(
      {
        "src/a.ts": [
          'import * as S from "@sentry/react";',
          'import { init as sentryInit } from "@sentry/react";',
          'import ph from "posthog-js";',
          'const { addIntegration } = require("@sentry/browser");',
          'const SB = require("@sentry/browser");',
          "const alias = S;",
          'import client from "./client";',
          'import { init as reInit } from "./shim";',
          "declare const Ambient: { init(): void };",
          "S.init(); sentryInit(); ph.init(); addIntegration(); SB.getReplay().start(); alias.init(); window.posthog.init(); Sentry.init(); client.capture(); reInit(); local(); Ambient.init();",
          "function local() {}",
        ].join("\n"),
        "src/client.js": 'import posthog from "posthog-js";\nexport default posthog;\n',
        "src/shim.ts": 'export * from "@sentry/nextjs";\n',
      },
      TEST_KB,
    );
    const facts = p.facts("src/a.ts");
    const got: string[] = [];
    for (const { ast } of facts.asts) {
      walk(ast.program, (n) => {
        if (n.type === "CallExpression" && n.loc?.start.line === 10) {
          const c = p.resolver.resolveCallee({ file: "src/a.ts", node: n });
          got.push(c === null ? "null" : `${c.module ?? "<global>"}:${c.path.join(".")}`);
          return false;
        }
        return;
      });
    }
    expect(got).toEqual([
      "@sentry/react:init",
      "@sentry/react:init",
      "posthog-js:default.init",
      "@sentry/browser:addIntegration",
      "@sentry/browser:getReplay.start",
      "@sentry/react:init",
      "<global>:posthog.init",
      "<global>:Sentry.init",
      "posthog-js:default.capture",
      "@sentry/nextjs:init",
      "null",
      "<global>:Ambient.init",
    ]);
  });

  it("reads a local assigned to a property of the global object as that global (a loader stub's alias)", () => {
    const p = project(
      {
        "src/a.js": [
          "var q = window.q = window.q || [];",
          'var k = "r", r = window[k] = window[k] || [];',
          "var s = globalThis.s = [], t = self.t = [];",
          "var u = app.u = [];",
          "let v = window.v = []; v = [];",
          "var w = window.w += 1;",
          'let m = "x"; m = "y"; var x = window[m] = [];',
          "q.load(); r.load(); s.load(); t.load(); u.load(); v.load(); w.load(); x.load();",
          "function scoped(window) { var y = window.y = []; y.load(); }",
        ].join("\n"),
      },
      TEST_KB,
    );
    const facts = p.facts("src/a.js");
    const got: string[] = [];
    for (const { ast } of facts.asts) {
      walk(ast.program, (n) => {
        if (n.type === "CallExpression" && (n.loc?.start.line === 8 || n.loc?.start.line === 9)) {
          const c = p.resolver.resolveCallee({ file: "src/a.js", node: n });
          got.push(c === null ? "null" : `${c.module ?? "<global>"}:${c.path.join(".")}`);
          return false;
        }
        return;
      });
    }
    expect(got).toEqual(["<global>:q.load", "<global>:r.load", "<global>:s.load", "<global>:t.load", "null", "null", "null", "null", "null"]);
  });
});

describe("resolveImportPath", () => {
  it("tries extensions, then index files, maps .js to .ts, and refuses packages and paths outside the target", () => {
    const p = project(
      { "src/a.ts": "", "src/b.tsx": "", "src/lib/index.js": "", "src/c.ts": "", "src/vue/Comp.vue": "", "top.ts": "" },
      TEST_KB,
    );
    expect(resolveImportPath(p.fs, "src/x.ts", "./a")).toBe("src/a.ts");
    expect(resolveImportPath(p.fs, "src/x.ts", "./b")).toBe("src/b.tsx");
    expect(resolveImportPath(p.fs, "src/x.ts", "./lib")).toBe("src/lib/index.js");
    expect(resolveImportPath(p.fs, "src/x.ts", "./c.js")).toBe("src/c.ts");
    expect(resolveImportPath(p.fs, "src/x.ts", "./vue/Comp.vue")).toBe("src/vue/Comp.vue");
    expect(resolveImportPath(p.fs, "src/x.ts", "../top")).toBe("top.ts");
    expect(resolveImportPath(p.fs, "src/x.ts", "../../outside")).toBeNull();
    expect(resolveImportPath(p.fs, "src/x.ts", "@sentry/react")).toBeNull();
    expect(resolveImportPath(p.fs, "src/x.ts", "./missing")).toBeNull();
  });
});
