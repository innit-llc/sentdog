// Markup extraction for HTML-like server templates: template tags are skipped as units, output tags inside a
// <script> become a same-length placeholder, a control tag in code position stops the block, and
// every block records the template conditions around it.

import { describe, expect, it } from "vitest";
import { parseBlock } from "../../src/parse/parse.ts";
import { attrs, blocks, extract } from "./helpers.ts";

const under = (tag: string): string => "_".repeat(tag.length);

describe("server templates", () => {
  it("an output tag in code becomes a same-length identifier; one inside a string is left alone", () => {
    const text = "<script>posthog.init({{ key|tojson }}, { api_host: '{{ host }}' });</script>\n";
    const r = extract("base.j2", "template", text);
    expect(r.scripts[0]?.code).toBe(`posthog.init(${under("{{ key|tojson }}")}, { api_host: '{{ host }}' });`);
    expect(r.scripts[0]?.code.length).toBe("posthog.init({{ key|tojson }}, { api_host: '{{ host }}' });".length);
    const parsed = parseBlock(r.scripts[0]!);
    expect(parsed.ok).toBe(true);
  });

  it("ERB, EJS, PHP and FreeMarker output tags are neutralized the same way; comment tags become spaces", () => {
    const cases: [string, string, string][] = [
      ["a.html.erb", "<script>Sentry.init({ dsn: <%= dsn.to_json %> });</script>", `Sentry.init({ dsn: ${under("<%= dsn.to_json %>")} });`],
      ["a.ejs", "<script>go(<%- JSON.stringify(cfg) %>) <%# note %></script>", `go(${under("<%- JSON.stringify(cfg) %>")}) ${" ".repeat("<%# note %>".length)}`],
      ["a.php", "<script>init(<?= json_encode($k) ?>);</script>", `init(${under("<?= json_encode($k) ?>")});`],
      ["a.ftl", "<script>init('${key}', ${opts});</script>", `init('\${key}', ${under("${opts}")});`],
      ["a.hbs", "<script>init({{{config}}});</script>", `init(${under("{{{config}}}")});`],
    ];
    for (const [file, text, code] of cases) expect(extract(file, "template", text).scripts[0]?.code).toBe(code);
  });

  it("a control tag in code position stops the block and lists it; one inside a string does not", () => {
    const text = "<script>\n{% if debug %}posthog.debug();{% endif %}\n</script>\n<script>var t = '{% if a %}x{% endif %}';</script>\n";
    const r = extract("page.html", "template", text);
    expect(r.problems).toEqual([{ file: "page.html", reason: "unsupported-language", detail: "server template code inside a <script> block is not parsed", line: 2, column: 1 }]);
    expect(blocks(r)).toEqual(["script-tag js 4:8 var t = '{% if a %}x{% endif %}';"]);
  });

  it("every block from a server template says so, and carries the conditions open around it", () => {
    const text = [
      "{% if request.consent %}",
      "  <script>posthog.init('k')</script>",
      "{% endif %}",
      "<script>always()</script>",
      "{{#if consent}}<script>a()</script>{{/if}}",
      "{{ if .Site.Params.analytics }}<script>b()</script>{{ end }}",
      "<% if consent? %><script>c()</script><% end %>",
      "<#if consent><script>d()</script></#if>",
      '<script th:if="${consent}">e()</script>',
      "",
    ].join("\n");
    const r = extract("layout.html", "html", text);
    const view = r.scripts.map((s) => [s.code, s.enclosing.map((e) => (e.kind === "template-block" ? e.text : e.kind))]);
    expect(view).toEqual([
      ["posthog.init('k')", ["server-template", "{% if request.consent %}"]],
      ["always()", ["server-template"]],
      ["a()", ["server-template", "{{#if consent}}"]],
      ["b()", ["server-template", "{{ if .Site.Params.analytics }}"]],
      ["c()", ["server-template", "<% if consent? %>"]],
      ["d()", ["server-template", "<#if consent>"]],
      ["e()", ["server-template", 'th:if="${consent}"']],
    ]);
  });

  it("brace-style scriptlets (EJS, JSP, PHP) open and close conditions", () => {
    const text = "<% if (consent) { %><script>a()</script><% } else { %><script>b()</script><% } %><script>c()</script>\n";
    const r = extract("v.ejs", "template", text);
    expect(r.scripts.map((s) => s.enclosing.filter((e) => e.kind === "template-block").length)).toEqual([1, 1, 0]);
  });

  it("Blade directives in .blade.php files", () => {
    const text = "@production\n<script>posthog.init('k')</script>\n@endproduction\n<script>x()</script>\n";
    const r = extract("resources/views/app.blade.php", "template", text);
    expect(r.scripts.map((s) => s.enclosing.filter((e) => e.kind === "template-block").map((e) => e.text))).toEqual([["@production"], []]);
  });

  it("a plain HTML page is not a server template", () => {
    const r = extract("index.html", "html", "<p>{{ angular }}</p><script>a()</script>\n");
    expect(r.scripts[0]?.enclosing).toEqual([]);
  });

  it("template tags inside a start tag do not end it", () => {
    const r = extract("t.j2", "template", '<body {% if x > 1 %}class="ph-no-capture"{% endif %} data-a="{{ "q" }}">\n');
    expect(attrs(r, "body")).toEqual([{ class: "ph-no-capture", "data-a": '{{ "q" }}' }]);
  });

  it("PHP files: markup and scripts are read, and the PHP code is listed as not read", () => {
    const r = extract("header.php", "template", "<?php wp_head(); ?>\n<script>posthog.init('k')</script>\n");
    expect(blocks(r)).toEqual(["script-tag js 2:8 posthog.init('k')"]);
    expect(r.problems).toEqual([{ file: "header.php", reason: "unsupported-language", detail: "PHP code is not parsed; only its <script> blocks and markup are read", line: 1, column: 1 }]);
  });

  it("an event handler holding a template tag stays in the attributes only", () => {
    const text = "<a onclick=\"track('{{ id }}')\">x</a><b onclick=\"go()\">y</b>\n";
    const r = extract("e.j2", "template", text);
    expect(blocks(r)).toEqual([`event-attribute js 1:${text.indexOf("go()")} go()`]);
    expect(attrs(r, "a")).toEqual([{ onclick: "track('{{ id }}')" }]);
  });
});
