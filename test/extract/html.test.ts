// Markup extraction for HTML: the cases the design measured against parse5, written from scratch, plus the
// script-data "double escaped" state.

import { describe, expect, it } from "vitest";
import { attrs, blocks, extract, startsWhereItSays } from "./helpers.ts";

describe("HTML <script> content", () => {
  it("a consent-gated text/plain script is read; other non-JS types are not", () => {
    const text = [
      '<script type="text/plain" data-cookieconsent="statistics">posthog.init("k")</script>',
      '<script type="application/ld+json">{"a": 1}</script>',
      '<script type="text/plain">just text</script>',
      '<script type="module">import "x";</script>',
      '<script type="text/javascript; charset=utf-8">a()</script>',
      "",
    ].join("\n");
    expect(blocks(extract("a.html", "html", text))).toEqual([
      'script-tag js 1:58 posthog.init("k")',
      'script-tag js 4:22 import "x";',
      "script-tag js 5:46 a()",
    ]);
  });

  it('"</script>" inside a JS string ends the block, as in a browser', () => {
    const r = extract("b.html", "html", '<script>var s = "</script>";</script>\n');
    expect(blocks(r)).toEqual(['script-tag js 1:8 var s = "']);
  });

  it("an escaped <\\/script> does not end the block", () => {
    expect(blocks(extract("c.html", "html", '<script>var s = "<\\/script>"; go();</script>\n'))).toEqual(['script-tag js 1:8 var s = "<\\/script>"; go();']);
  });

  it("a commented-out script is not read", () => {
    expect(extract("d.html", "html", "<!-- <script>posthog.init('k')</script> -->\n").scripts).toEqual([]);
  });

  it("a <script> inside <textarea>, <noscript> or <title> is text", () => {
    const text = "<textarea><script>a()</script></textarea><noscript><script>b()</script></noscript><title><script>c()</script></title>\n";
    expect(extract("e.html", "html", text).scripts).toEqual([]);
  });

  it("a CDN script keeps its src (character references decoded) and has no block", () => {
    const r = extract("f.html", "html", '<script src="https://cdn.example.test/sdk/10.1.0/bundle.js?a=1&amp;b=2" crossorigin="anonymous"></script>\n');
    expect(r.scripts).toEqual([]);
    expect(r.elements[0]).toMatchObject({ tag: "script", scriptSrc: "https://cdn.example.test/sdk/10.1.0/bundle.js?a=1&b=2", source: "markup" });
    expect(r.elements[0]?.location).toEqual({ file: "f.html", startLine: 1, startColumn: 1, endLine: 1, endColumn: 97 });
  });

  it("the double-escaped state: a <script> inside <!-- --> inside a script does not end it", () => {
    const text = '<script><!-- document.write("<script>x()</script>"); go(); --></script><p class="after">t</p>\n';
    const r = extract("g.html", "html", text);
    expect(blocks(r)).toEqual(['script-tag js 1:8 <!-- document.write("<script>x()</script>"); go(); -->']);
    expect(attrs(r, "p")).toEqual([{ class: "after" }]);
  });

  it("in the escaped state (no inner <script>), </script> does end it", () => {
    const r = extract("h.html", "html", "<script><!-- a(); </script><p class=after></p>\n");
    expect(blocks(r)).toEqual(["script-tag js 1:8 <!-- a();"]);
    expect(attrs(r, "p")).toEqual([{ class: "after" }]);
  });

  it("a mid-line block keeps its original line and column; tag names are lower-cased", () => {
    const text = "<html>\n  <body class=\"ph-no-capture\">\n    <SCRIPT>  posthog.init('k')\n    </SCRIPT>\n";
    const r = extract("i.html", "html", text);
    expect(blocks(r)).toEqual(["script-tag js 3:12 posthog.init('k')"]);
    expect(startsWhereItSays(text.replace("<SCRIPT>  ", "<SCRIPT>  "), r)).toBe(true);
    expect(attrs(r, "body")).toEqual([{ class: "ph-no-capture" }]);
    expect(r.elements.map((e) => e.tag)).toEqual(["html", "body", "script"]);
  });

  it("attribute values: unquoted, single-quoted, empty and valueless; attribute locations", () => {
    const r = extract("j.html", "html", "<div a=1 b='two' c=\"\" d data-x=\"&quot;q&quot;\"></div>\n");
    expect(attrs(r, "div")).toEqual([{ a: "1", b: "two", c: "", d: null, "data-x": '"q"' }]);
    expect(r.elements[0]?.attributes[1]?.location).toMatchObject({ startLine: 1, startColumn: 10, endColumn: 17 });
  });

  it("inline event handlers, including a script's onload, become event-attribute blocks", () => {
    const text = '<script src="https://cdn.example.test/sdk.js" onload="Sentry.init({ dsn: \'x\' })"></script>\n<button onclick="posthog.opt_in_capturing()">ok</button><a onclick="go(&quot;x&quot;)">x</a>\n';
    const r = extract("k.html", "html", text);
    expect(blocks(r)).toEqual(["event-attribute js 1:54 Sentry.init({ dsn: 'x' })", "event-attribute js 2:17 posthog.opt_in_capturing()"]);
    expect(r.scripts[0]?.enclosing.map((e) => e.kind)).toEqual(["event-handler"]);
    expect(startsWhereItSays(text, r)).toBe(true);
  });

  it("CRLF line endings give the same lines", () => {
    const r = extract("l.html", "html", "<p>\r\n</p>\r\n<script>\r\na()</script>\r\n");
    expect(blocks(r)).toEqual(["script-tag js 3:8 a()"]);
  });

  it("unterminated constructs do not throw and do not invent blocks", () => {
    for (const text of ["<script>a(", "<div class=\"x", "<!-- open", "<p", "<script><!-- <script>", "<"]) {
      expect(() => extract("m.html", "html", text)).not.toThrow();
    }
    expect(blocks(extract("n.html", "html", "<script>a()"))).toEqual(["script-tag js 1:8 a()"]);
  });
});
