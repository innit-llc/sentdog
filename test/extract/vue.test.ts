// Markup extraction for Vue single-file components: the cases the design measured against compiler-sfc,
// written from scratch.

import { describe, expect, it } from "vitest";
import { attrs, blocks, extract, startsWhereItSays } from "./helpers.ts";

describe("Vue", () => {
  it("two scripts, lang and setup, in source order with original positions", () => {
    const text = [
      "<template><div>{{ a }}</div></template>",
      '<script lang="ts">',
      "export default { name: 'A' };",
      "</script>",
      '<script setup lang="ts">import posthog from "posthog-js"; posthog.init("k");</script>',
      "",
    ].join("\n");
    const r = extract("A.vue", "vue", text);
    expect(blocks(r)).toEqual(["script-tag ts 2:18 export default { name: 'A' };", 'script-tag ts 5:24 import posthog from "posthog-js"; posthog.init("k");']);
    expect(startsWhereItSays(text, r)).toBe(true);
    expect(r.scripts[1]?.enclosing.map((e) => e.kind)).toEqual(["component-instance"]);
    expect(r.scripts[0]?.enclosing).toEqual([]);
  });

  it("a script with src is an element, not a block", () => {
    const r = extract("B.vue", "vue", '<script src="./analytics.ts"></script>\n');
    expect(r.scripts).toEqual([]);
    expect(r.elements[0]).toMatchObject({ tag: "script", scriptSrc: "./analytics.ts" });
  });

  it("nested <template v-if> does not end the template; markers inside are kept", () => {
    const text = '<template><template v-if="x"><p class="ph-no-capture">a</p></template><span data-sentry-mask>b</span></template>\n<script>x()</script>\n';
    const r = extract("C.vue", "vue", text);
    expect(attrs(r, "p")).toEqual([{ class: "ph-no-capture" }]);
    expect(attrs(r, "span")).toEqual([{ "data-sentry-mask": null }]);
    expect(blocks(r)).toEqual(["script-tag js 2:8 x()"]);
  });

  it("a commented-out script is not read", () => {
    const r = extract("D.vue", "vue", "<!-- <script>posthog.init('k')</script> -->\n<script>ok()</script>\n");
    expect(blocks(r)).toEqual(["script-tag js 2:8 ok()"]);
  });

  it("a pug template is listed as not read; the script still is", () => {
    const r = extract("E.vue", "vue", '<template lang="pug">\ndiv.ph-no-capture\n  template(v-if="a")\n</template>\n<script>ok()</script>\n');
    expect(r.problems).toEqual([{ file: "E.vue", reason: "unsupported-language", detail: 'a <template lang="pug"> block is not read', line: 1, column: 1 }]);
    expect(blocks(r)).toEqual(["script-tag js 5:8 ok()"]);
  });

  it("a custom block's content is raw text, even when it holds a <script>", () => {
    const r = extract("F.vue", "vue", '<i18n>{ "en": "<script>not code</script>" }</i18n>\n<script>ok()</script>\n');
    expect(blocks(r)).toEqual(["script-tag js 2:8 ok()"]);
  });

  it("'>' inside a quoted attribute does not end the tag", () => {
    const r = extract("G.vue", "vue", '<template><button @click="n > 3 && go()" class="ph-no-capture">x</button></template>\n');
    expect(attrs(r, "button")).toEqual([{ "@click": "n > 3 && go()", class: "ph-no-capture" }]);
  });

  it("an interpolation holding '<' is not read as a tag", () => {
    const r = extract("L.vue", "vue", '<template><p>{{ a <b }}</p><span class="ph-no-capture">x</span></template>\n');
    expect(r.elements.map((e) => e.tag)).toEqual(["template", "p", "span"]);
    expect(attrs(r, "span")).toEqual([{ class: "ph-no-capture" }]);
  });

  it("an upper-case end tag ends the script", () => {
    expect(blocks(extract("H.vue", "vue", "<script>a()</SCRIPT>\n<style>x{}</style>\n"))).toEqual(["script-tag js 1:8 a()"]);
  });

  it("a <script> inside the template is dropped by Vue and not read", () => {
    const r = extract("I.vue", "vue", "<template><div><script>posthog.init('k')</script></div></template>\n");
    expect(r.scripts).toEqual([]);
  });

  it("an unknown script language is listed as not read", () => {
    const r = extract("J.vue", "vue", '<script lang="coffee">x = 1</script>\n');
    expect(r.problems.map((p) => p.detail)).toEqual(['a <script lang="coffee"> block is not parsed']);
  });

  it("event handlers in the template become event-attribute blocks in the component's language", () => {
    const text = '<template><button @click="posthog.opt_in_capturing()" v-on:keyup.enter="go()">ok</button></template>\n<script setup lang="ts">const a = 1;</script>\n';
    const r = extract("K.vue", "vue", text);
    expect(blocks(r).filter((b) => b.startsWith("event-attribute"))).toEqual([
      "event-attribute ts 1:26 posthog.opt_in_capturing()",
      "event-attribute ts 1:72 go()",
    ]);
    expect(r.scripts[0]?.enclosing.map((e) => e.kind)).toEqual(["component-instance", "event-handler"]);
    expect(startsWhereItSays(text, r)).toBe(true);
  });
});
