// Markup extraction for Svelte and Astro: `{}` depth inside start tags, frontmatter, module and inline scripts,
// and the template blocks a nested <script> sits in.

import { describe, expect, it } from "vitest";
import { attrs, blocks, extract, startsWhereItSays } from "./helpers.ts";

describe("`{}` depth in start tags (Svelte and Astro)", () => {
  for (const [file, kind] of [["A.svelte", "svelte"], ["A.astro", "astro"]] as const) {
    it(`${kind}: '>' inside {...} does not end the tag, so the next attribute is kept`, () => {
      const r = extract(file, kind, "<div class={n > 1 ? 'ph-no-capture' : 'b'} data-sentry-mask>t</div>\n");
      expect(attrs(r, "div")).toEqual([{ class: "{n > 1 ? 'ph-no-capture' : 'b'}", "data-sentry-mask": null }]);
    });
  }

  it("in plain HTML a '{' in a start tag is literal text", () => {
    const r = extract("a.html", "html", "<div title={a>b}>t</div>\n");
    expect(attrs(r, "div")).toEqual([{ title: "{a" }]);
  });

  it("shorthand and spread attributes, braces inside quoted values, and strings holding braces", () => {
    const r = extract("B.svelte", "svelte", "<Foo {name} {...rest} class=\"a {x ? '}' : 'b'} c\" />\n");
    expect(attrs(r, "Foo")).toEqual([{ "{name}": null, "{...rest}": null, class: "a {x ? '}' : 'b'} c" }]);
  });
});

describe("Svelte scripts", () => {
  it("instance and module scripts; only the instance script runs per component", () => {
    const text = '<script module lang="ts">export const a = 1;</script>\n<script lang="ts">import posthog from "posthog-js";</script>\n<p class="ph-no-capture">x</p>\n';
    const r = extract("C.svelte", "svelte", text);
    expect(blocks(r)).toEqual(["script-tag ts 1:25 export const a = 1;", 'script-tag ts 2:18 import posthog from "posthog-js";']);
    expect(r.scripts.map((s) => s.enclosing.map((e) => e.kind))).toEqual([[], ["component-instance"]]);
    expect(startsWhereItSays(text, r)).toBe(true);
  });

  it("a script inside {#if} carries the block; it is closed by {/if}", () => {
    const text = "<svelte:head>{#if consent}<script>posthog.init('k')</script>{/if}<script>later()</script></svelte:head>\n";
    const r = extract("D.svelte", "svelte", text);
    expect(r.scripts.map((s) => s.enclosing.filter((e) => e.kind === "template-block").map((e) => e.text))).toEqual([["{#if consent}"], []]);
  });

  it("an event handler in braces becomes an event-attribute block", () => {
    const text = "<button on:click={() => posthog.capture('x')} onclick={go}>b</button>\n";
    const r = extract("E.svelte", "svelte", text);
    expect(blocks(r)).toEqual(["event-attribute js 1:18 () => posthog.capture('x')", `event-attribute js 1:${text.indexOf("{go}") + 1} go`]);
  });
});

describe("Astro", () => {
  it("frontmatter is one TypeScript block at its original position", () => {
    const text = '---\nimport posthog from "posthog-js";\nconst key: string = import.meta.env.PUBLIC_KEY;\n---\n<html><body class="ph-no-capture"></body></html>\n';
    const r = extract("F.astro", "astro", text);
    expect(blocks(r)).toEqual(['frontmatter ts 2:0 import posthog from "posthog-js";\nconst key: string = import.meta.env.PUBLIC_KEY;']);
    expect(attrs(r, "body")).toEqual([{ class: "ph-no-capture" }]);
  });

  it("processed scripts are TypeScript; is:inline and define:vars scripts are JavaScript", () => {
    const text = '<script>import { init } from "x"; const a: number = 1;</script>\n<script is:inline define:vars={{ key, opts: { a: 1 } }}>posthog.init(key)</script>\n';
    const r = extract("G.astro", "astro", text);
    expect(blocks(r)).toEqual(['script-tag ts 1:8 import { init } from "x"; const a: number = 1;', "script-tag js 2:56 posthog.init(key)"]);
    expect(attrs(r, "script")[1]).toEqual({ "is:inline": null, "define:vars": "{{ key, opts: { a: 1 } }}" });
  });

  it("a script inside a text expression carries the expression", () => {
    const text = "<head>{import.meta.env.PROD && <script is:inline>posthog.init('k')</script>}</head>\n<script is:inline>always()</script>\n";
    const r = extract("H.astro", "astro", text);
    expect(r.scripts.map((s) => s.enclosing.filter((e) => e.kind === "template-block").map((e) => e.text))).toEqual([["{import.meta.env.PROD &&"], []]);
  });

  it("an unclosed frontmatter fence is listed as not read", () => {
    const r = extract("I.astro", "astro", "---\nconst a = 1;\n<div></div>\n");
    expect(r.problems).toEqual([{ file: "I.astro", reason: "syntax-error", detail: "the frontmatter fence is not closed", line: 1, column: 4 }]);
    expect(r.scripts).toEqual([]);
  });

  it("a file without frontmatter is markup from the first character", () => {
    expect(blocks(extract("J.astro", "astro", "<script>a()</script>\n"))).toEqual(["script-tag ts 1:8 a()"]);
  });
});
