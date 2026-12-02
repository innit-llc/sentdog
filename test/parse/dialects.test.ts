// .js .jsx .mjs .cjs .ts .tsx .mts .cts are parsed with sourceType "unambiguous" and the Babel
// plugin set for their extension (.ts and .tsx with decorators-legacy); .js and .jsx are retried
// with Flow. Positions are original-file positions.

import { describe, expect, it } from "vitest";
import type { Node } from "@babel/types";
import { extractMarkup, wholeFileBlock } from "../../src/extract/extract.ts";
import { parseBlock } from "../../src/parse/parse.ts";
import { classifyFile } from "../../src/walk/walk.ts";
import type { ParseOutcome, ScriptBlock } from "../../src/types.ts";

function parseFile(path: string, code: string): ParseOutcome {
  return parseBlock(wholeFileBlock(path, classifyFile(path), code));
}

function ok(outcome: ParseOutcome): Extract<ParseOutcome, { ok: true }> {
  if (!outcome.ok) throw new Error(`expected a parse, got: ${outcome.notRead.detail}`);
  return outcome;
}

function callees(outcome: ParseOutcome): string[] {
  const out: string[] = [];
  const visit = (node: unknown): void => {
    if (node === null || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const n of node) visit(n);
      return;
    }
    const n = node as Node & Record<string, unknown>;
    if (n.type === "CallExpression" && n.callee.type === "MemberExpression" && n.callee.object.type === "Identifier" && n.callee.property.type === "Identifier") {
      out.push(`${n.callee.object.name}.${n.callee.property.name}@${n.loc?.start.line}:${n.loc?.start.column}`);
    }
    for (const [k, v] of Object.entries(n)) if (k !== "loc" && k !== "leadingComments" && k !== "trailingComments") visit(v);
  };
  visit(ok(outcome).ast.program);
  return out;
}

describe("dialects by extension", () => {
  it("ESM in .js and .mjs", () => {
    const code = 'import posthog from "posthog-js";\nposthog.init("k");\nexport const x = 1;\n';
    for (const path of ["a.js", "a.mjs"]) {
      const o = ok(parseFile(path, code));
      expect(o.dialect).toBe("babel-jsx");
      expect(o.ast.program.sourceType).toBe("module");
    }
  });

  it("CommonJS in .js and .cjs, including a top-level return", () => {
    const code = 'const Sentry = require("@sentry/node");\nif (!process.env.DSN) return;\nSentry.init({ dsn: process.env.DSN });\nmodule.exports = {};\n';
    for (const path of ["a.js", "a.cjs"]) {
      const o = ok(parseFile(path, code));
      expect(o.ast.program.sourceType).toBe("script");
      expect(callees(o)).toContain("Sentry.init@3:0");
    }
  });

  it("JSX in .jsx and .js", () => {
    const code = "export const App = () => <PostHogProvider client={posthog}><div className=\"a\" /></PostHogProvider>;\n";
    for (const path of ["a.jsx", "a.js"]) expect(ok(parseFile(path, code)).dialect).toBe("babel-jsx");
  });

  it("TypeScript in .ts, .mts and .cts, with decorators (Angular and NestJS style)", () => {
    const code = [
      'import { Component } from "@angular/core";',
      "@Component({ selector: 'app-root' })",
      "export class AppComponent {",
      "  @Input() name!: string;",
      "  constructor(private readonly s: Service) {}",
      "  run<T>(x: T): T { return <T>x; }",
      "}",
      "",
    ].join("\n");
    for (const path of ["a.ts", "a.mts", "a.cts"]) expect(ok(parseFile(path, code)).dialect).toBe("babel-ts");
  });

  it("a .ts angle-bracket cast is not JSX, and .tsx generic arrows and decorators parse", () => {
    expect(ok(parseFile("a.ts", "const s = <string>value;\n")).dialect).toBe("babel-ts");
    const tsx = "@observer\nclass View {}\nexport const f = <T,>(x: T) => <div>{x as unknown as string}</div>;\n";
    expect(ok(parseFile("a.tsx", tsx)).dialect).toBe("babel-tsx");
    expect(parseFile("a.tsx", "const s = <string>value;\n").ok).toBe(false);
  });

  it("decorators in plain JavaScript parse", () => {
    expect(ok(parseFile("store.js", "class Store { @observable items = []; }\n")).dialect).toBe("babel-jsx");
  });

  it("Flow in .js is read on the second attempt", () => {
    const code = "// @flow\nimport type { Config } from './types';\nfunction init(c: ?Config): void { analytics.load(c); }\n";
    const o = ok(parseFile("a.js", code));
    expect(o.dialect).toBe("babel-jsx-flow");
    expect(callees(o)).toContain("analytics.load@3:34");
  });

  it("declaration files parse", () => {
    expect(ok(parseFile("types/global.d.ts", "declare global { interface Window { posthog: unknown } }\nexport {};\n")).dialect).toBe("babel-ts");
  });

  it("a recoverable error keeps the tree", () => {
    const o = ok(parseFile("a.js", "let a = 1;\nlet a = 2;\nposthog.init('k');\n"));
    expect(callees(o)).toEqual(["posthog.init@3:0"]);
  });
});

describe("positions are original-file positions", () => {
  it("a block that starts mid-line shifts only its first line's columns", () => {
    const block: ScriptBlock = {
      file: "page.html",
      lang: "js",
      code: "posthog.init('k');\n  Sentry.init({});",
      startLine: 7,
      startColumn0: 8,
      origin: "script-tag",
    };
    const o = ok(parseBlock(block));
    expect(callees(o)).toEqual(["posthog.init@7:8", "Sentry.init@8:2"]);
    // node.start / node.end index into block.code.
    const first = o.ast.program.body[0];
    expect(block.code.slice(first?.start ?? 0, first?.end ?? 0)).toBe("posthog.init('k');");
  });

  it("lines end at LF, CR and CRLF only: U+2028 and U+2029 shift no later line", () => {
    const code = 'const a = "x\u2028y\u2029z";\r\nposthog.init("k");\rSentry.init({ b: "\u2028" }); Sentry.flush();\n';
    const block: ScriptBlock = { file: "page.html", lang: "js", code, startLine: 3, startColumn0: 4, origin: "script-tag" };
    expect(callees(ok(parseBlock(block)))).toEqual(["posthog.init@4:0", "Sentry.init@5:0", "Sentry.flush@5:25"]);
    // The markup around a block counts lines the same way.
    const page = '<p title="a\u2028b">x</p>\n<script>\nSentry.init({});\n</script>\n';
    const blocks = extractMarkup("page.html", "html", page).scripts;
    expect(blocks.map((b) => b.startLine)).toEqual([2]);
    expect(callees(ok(parseBlock(blocks[0] as ScriptBlock)))).toEqual(["Sentry.init@3:0"]);
  });

  it("the outcome carries the block it parsed", () => {
    const block = wholeFileBlock("a.ts", "ts", "export {};\n");
    expect(parseBlock(block).block).toBe(block);
  });
});
