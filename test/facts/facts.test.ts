// Stage 5: imports, environment reads, key-shaped strings, JSX elements merged with markup elements,
// and vendor snippets inside string literals (listed, not analysed).

import { describe, expect, it } from "vitest";
import { project } from "./helpers.ts";
import { TEST_KB } from "./test-kb.ts";

const PHC = `phc_${"A1b2C3d4".repeat(5)}`;
const PHX = `phx_${"Z9y8X7w6".repeat(6)}`;

describe("facts: imports", () => {
  it("collects import, require, dynamic import and export-from, and skips type-only ones", () => {
    const p = project(
      {
        "a.ts": [
          'import * as Sentry from "@sentry/react";',
          'import ph, { type PostHog, usePostHog } from "posthog-js";',
          'import type { Options } from "@sentry/core";',
          'import "./side-effect";',
          'const { init: sInit } = require("@sentry/node");',
          'const def = require("lib").default;',
          'require("./plain");',
          'const lazy = import("./lazy");',
          'export { replayIntegration as replay } from "@sentry/browser";',
          'export * from "./shared";',
          'export * as ns from "./ns";',
          'export type { Thing } from "./types";',
        ].join("\n"),
      },
      TEST_KB,
    );
    const f = p.facts("a.ts");
    expect(f.imports.map((i) => [i.kind, i.source, i.bindings.map((b) => `${b.local}=${b.imported}`).join(","), i.location.startLine])).toEqual([
      ["import", "@sentry/react", "Sentry=*", 1],
      ["import", "posthog-js", "ph=default,usePostHog=usePostHog", 2],
      ["import", "./side-effect", "", 4],
      ["require", "@sentry/node", "sInit=init", 5],
      ["require", "lib", "def=default", 6],
      ["require", "./plain", "", 7],
      ["dynamic-import", "./lazy", "", 8],
      ["export-from", "@sentry/browser", "replay=replayIntegration", 9],
      ["export-from", "./shared", "*=*", 10],
      ["export-from", "./ns", "ns=*", 11],
    ]);
  });
});

describe("facts: environment reads", () => {
  it("collects process.env and import.meta.env reads, also destructured", () => {
    const p = project(
      {
        "a.ts": [
          "const a = process.env.SENTRY_DSN;",
          "const b = process.env['POSTHOG_KEY'];",
          "const c = import.meta.env.VITE_HOST;",
          "const { NEXT_PUBLIC_A, B: renamed } = process.env;",
          "const d = process.env;",
        ].join("\n"),
      },
      TEST_KB,
    );
    expect(p.facts("a.ts").envReads.map((e) => `${e.source}.${e.name}@${e.location.startLine}:${e.location.startColumn}`)).toEqual([
      "process.env.SENTRY_DSN@1:11",
      "process.env.POSTHOG_KEY@2:11",
      "import.meta.env.VITE_HOST@3:11",
      "process.env.NEXT_PUBLIC_A@4:9",
      "process.env.B@4:24",
    ]);
  });
});

describe("facts: key-shaped strings", () => {
  it("finds key shapes in literals, templates and markup attributes, marks environment fallbacks, and skips unverified patterns", () => {
    const p = project(
      {
        "a.ts": [
          `const dsn = "https://abc123@o1.ingest.example.io/42";`,
          `const token = process.env.KEY || "${PHC}";`,
          `const { T = "${PHC}" } = process.env;`,
          "const tpl = `" + PHC + "`;",
          `const personal = "${PHX}";`,
          `const plain = "not a key";`,
        ].join("\n"),
        "index.html": `<!doctype html>\n<div data-k="${PHC}"></div>\n<script src="https://u:p@cdn.example.com/x.js"></script>\n`,
      },
      TEST_KB,
    );
    expect(p.facts("a.ts").keyStrings.map((k) => `${k.vendor}/${k.keyName}@${k.location.startLine}${k.isEnvFallback ? " fallback" : ""}`)).toEqual([
      "sentry/DSN@1",
      "posthog/project token@2 fallback",
      "posthog/project token@3 fallback",
      "posthog/project token@4",
    ]);
    // The test extractor only keeps <script> elements: the Loader-style URL with credentials is seen.
    expect(p.facts("index.html").keyStrings.map((k) => `${k.vendor}/${k.keyName}@${k.location.startLine}`)).toEqual(["sentry/DSN@3"]);
  });
});

describe("facts: elements", () => {
  it("adds JSX elements (with script src) to markup elements, sorted by location", () => {
    const p = project(
      {
        "a.tsx": [
          "export const A = () => (",
          '  <PostHogProvider apiKey="k" options={{ api_host: "/ingest" }} client={ph} flag>',
          '    <script src="https://cdn.example.com/s.js" />',
          '    <div className={"ph-no-capture"} />',
          "  </PostHogProvider>",
          ");",
        ].join("\n"),
      },
      TEST_KB,
    );
    const els = p.facts("a.tsx").elements;
    expect(els.map((e) => `${e.tag}@${e.location.startLine}:${e.location.startColumn} ${e.source} src=${e.scriptSrc}`)).toEqual([
      "PostHogProvider@2:3 jsx src=null",
      "script@3:5 jsx src=https://cdn.example.com/s.js",
      "div@4:5 jsx src=null",
    ]);
    expect(els[0]?.attributes.map((a) => `${a.name}=${a.value}`)).toEqual(["apiKey=k", "options=null", "client=null", "flag=null"]);
    expect(els[2]?.attributes.map((a) => `${a.name}=${a.value}`)).toEqual(["className=ph-no-capture"]);
  });

  it("reads a script URL written in code by any route: a JSX src expression, an element found by id or by a script selector", () => {
    const p = project(
      {
        "a.tsx": [
          'const BASE = "https://cdn.example.com/";',
          "export const A = ({ id, url }: { id: string; url: string }) => (",
          "  <>",
          "    <script src={`${BASE}loader/${id}.js`} />",
          "    <script src={BASE + id + \".js\"} />",
          "    <script src={url} />",
          '    <script id="late" />',
          "  </>",
          ");",
          "export function late(id: string) {",
          '  document.getElementById("late").src = `https://cdn.example.com/late/${id}.js`;',
          '  const held = document.querySelector("script#other");',
          '  held.setAttribute("src", "https://cdn.example.com/other.js");',
          '  document.getElementById("frame").src = "https://cdn.example.com/frame.js";',
          '  document.querySelector(".box").src = "https://cdn.example.com/box.js";',
          "}",
        ].join("\n"),
      },
      TEST_KB,
    );
    const els = p.facts("a.tsx").elements.filter((e) => e.tag === "script");
    expect(els.map((e) => `${e.location.startLine} ${e.source} src=${e.scriptSrc}`)).toEqual([
      "4 jsx src=https://cdn.example.com/loader/*.js",
      "5 jsx src=https://cdn.example.com/*.js",
      "6 jsx src=null",
      "7 jsx src=null",
      "11 code src=https://cdn.example.com/late/*.js",
      "13 code src=https://cdn.example.com/other.js",
    ]);
  });
});

describe("facts: snippets inside strings (listed, never analysed)", () => {
  it("lists a vendor snippet found in a string literal or a template", () => {
    const snippet = "!function(t,e){e.__SV||(window.posthog=e)}(document,window.posthog||[]);posthog.init('k',{})";
    const p = project(
      {
        "docs.tsx": [`const code = ${JSON.stringify(snippet)};`, "const other = `<script>" + snippet + "</script>`;", 'const mention = "window.posthog only";'].join("\n"),
      },
      TEST_KB,
    );
    expect(p.facts("docs.tsx").snippetsInStrings.map((s) => `${s.vendor}@${s.location.startLine}:${s.location.startColumn}`)).toEqual([
      "posthog@1:14",
      "posthog@2:15",
    ]);
  });
});
