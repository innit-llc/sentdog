// A block that cannot be parsed is never an exception: it becomes a FileNotRead with the reason and
// the original-file position.

import { describe, expect, it } from "vitest";
import { wholeFileBlock } from "../../src/extract/extract.ts";
import { MAX_BLOCK_CHARS, parseBlock } from "../../src/parse/parse.ts";
import type { ScriptBlock } from "../../src/types.ts";

describe("files with syntax errors", () => {
  it("a syntax error gives reason, detail and a 1-based position", () => {
    const outcome = parseBlock(wholeFileBlock("src/legacy/widget.js", "js", "function a() {\n  const broken = ;\n}\n"));
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.notRead).toEqual({ file: "src/legacy/widget.js", reason: "syntax-error", detail: "syntax error at 2:18", line: 2, column: 18 });
  });

  it("the position is in the original file for an embedded block", () => {
    const block: ScriptBlock = { file: "a.vue", lang: "ts", code: "\nconst x = ;\n", startLine: 10, startColumn0: 8, origin: "script-tag" };
    const outcome = parseBlock(block);
    expect(outcome.ok ? null : outcome.notRead).toMatchObject({ reason: "syntax-error", line: 11, column: 11 });
  });

  it("when both JavaScript attempts fail, the error furthest into the file is reported", () => {
    // Flow reads the annotation on line 1; both fail at the stray token on line 3.
    const outcome = parseBlock(wholeFileBlock("a.js", "js", "function f(x: number) {\n  return x;\n} }\n"));
    expect(outcome.ok ? null : outcome.notRead).toMatchObject({ reason: "syntax-error", line: 3 });
  });

  it("never throws, whatever the input", () => {
    const inputs = ["<", "}", "`${", "/*", "@", "#!/x\n<<<<", "\u0000\u0001", "import", "<div><", "a?.b?.(", "class { @ }"];
    for (const code of inputs) {
      for (const lang of ["js", "jsx", "ts", "tsx"] as const) {
        expect(() => parseBlock({ file: "f", lang, code, startLine: 1, startColumn0: 0, origin: "whole-file" })).not.toThrow();
      }
    }
  });

  it("deep nesting is reported as too large instead of crashing", () => {
    const code = `x = ${"(".repeat(50_000)}1${")".repeat(50_000)};`;
    const outcome = parseBlock(wholeFileBlock("deep.js", "js", code));
    expect(outcome.ok ? null : outcome.notRead).toMatchObject({ reason: "too-large", detail: "nested too deeply to parse" });
  });

  it("a block over the size limit is not parsed and is listed", () => {
    const code = `// ${"x".repeat(MAX_BLOCK_CHARS)}\n`;
    const outcome = parseBlock(wholeFileBlock("big.js", "js", code));
    expect(outcome.ok ? null : outcome.notRead).toMatchObject({ file: "big.js", reason: "too-large", line: 1, column: 1 });
  });
});
