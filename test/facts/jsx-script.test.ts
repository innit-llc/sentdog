import { describe, expect, it } from "vitest";
import { inlineScripts, scriptComponentNames } from "../../src/facts/jsx-script.ts";
import { parseBlock } from "../../src/parse/parse.ts";
import type { ScriptBlock } from "../../src/types.ts";

function blocksOf(code: string): ScriptBlock[] {
  const block: ScriptBlock = { file: "app/page.tsx", lang: "tsx", code, startLine: 1, startColumn0: 0, origin: "whole-file" };
  const parsed = parseBlock(block);
  if (!parsed.ok) throw new Error("fixture does not parse");
  return inlineScripts(block, parsed.ast).map((i) => i.block);
}

describe("inline code of a JSX script element", () => {
  it("reads a template child as a script block at its place in the file", () => {
    const code = 'import Script from "next/script";\nexport const A = () => (\n  <Script id="s">\n    {`track("a");\nsend(1);`}\n  </Script>\n);\n';
    const [b, more] = blocksOf(code);
    expect(more).toBeUndefined();
    expect(b?.code).toBe('track("a");\nsend(1);');
    expect([b?.startLine, b?.startColumn0, b?.origin, b?.lang]).toEqual([4, 6, "script-tag", "js"]);
    expect(b?.enclosing?.map((e) => e.kind)).toEqual(["component-instance"]);
    expect(parseBlock(b as ScriptBlock).ok).toBe(true);
  });

  it("reads __html written as a string, a template or a const bound to one, and a script component under another name", () => {
    const code = [
      'import Loader from "next/script";',
      "const SETUP = `a(1);`;",
      "export const A = () => (<>",
      '  <script dangerouslySetInnerHTML={{ __html: "b(2);" }} />',
      "  <script dangerouslySetInnerHTML={{ __html: SETUP }} />",
      '  <Loader id="x">{"c(3);"}</Loader>',
      "</>);",
    ].join("\n");
    expect(blocksOf(code).map((b) => [b.code, b.startLine])).toEqual([
      ["b(2);", 4],
      ["a(1);", 2],
      ["c(3);", 6],
    ]);
  });

  it("keeps a template's parts as values the scan cannot read, with every position intact", () => {
    const code = "export const A = () => <script>{`f(${id}, '${name}x', \"${k}\");`}</script>;\n";
    const [b] = blocksOf(code);
    // In code: a name; in a string: a `+` of that name; a short part in a string stays text.
    expect(b?.code).toBe("f(_    , ''+_+'  x', \"_   \");");
    expect(b?.code.length).toBe("f(${id}, '${name}x', \"${k}\");".length);
    expect(parseBlock(b as ScriptBlock).ok).toBe(true);
    // In a template of the inline code (its backticks escaped in the file): `${_}`.
    const [t] = blocksOf("export const B = () => <script>{`g(\\`t${v}\\`);`}</script>;\n");
    expect(t?.code).toBe("g(`t${_}`);");
  });

  it("does not read a script with a src, a type that is not JavaScript, or another element's inner HTML", () => {
    const code = [
      "export const A = () => (<>",
      '  <script src="/a.js">{`a(1);`}</script>',
      '  <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: `{"a":1}` }} />',
      '  <div dangerouslySetInnerHTML={{ __html: "b(2);" }} />',
      '  <script type="text/partytown">{`c(3);`}</script>',
      "</>);",
    ].join("\n");
    const blocks = blocksOf(code);
    expect(blocks.map((b) => b.code)).toEqual(["c(3);"]);
    expect(blocks[0]?.enclosing?.map((e) => e.kind)).toEqual(["component-instance", "script-type"]);
  });

  it("knows a framework's script component by its import, not a component of another module", () => {
    const code = 'import NextScript from "next/script";\nimport { Script as GScript } from "gatsby";\nimport Other from "./script";\n';
    const parsed = parseBlock({ file: "a.tsx", lang: "tsx", code, startLine: 1, startColumn0: 0, origin: "whole-file" });
    if (!parsed.ok) throw new Error("fixture does not parse");
    expect([...scriptComponentNames(parsed.ast.program as never)].sort()).toEqual(["GScript", "NextScript"]);
  });
});
