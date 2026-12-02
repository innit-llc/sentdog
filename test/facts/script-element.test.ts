// Vendor-free reading of script elements and of optional calls, driven by the knowledge base's own
// shapes and data calls (every vendor, no vendor named):
// - a framework's script component (`<Script>` of next/script) is a script element, as `<script>` is;
// - a script whose source is written as an expression is taken only by a shape known by its
//   attributes (InitShapeMatch `attributes`), by those attributes alone, never with one of the shape's
//   `unlessConfigKeys` settings on the element, and the same way from JSX and from Svelte markup;
// - an optional call on a vendor global (`g?.m(...)`, `g.m?.(...)`, `g?.("m", ...)`) is read as the
//   plain call is.

import { describe, expect, it } from "vitest";
import { defaultConfig } from "../../src/config/config.ts";
import { loadKnowledgeBase } from "../../src/kb/load.ts";
import { runInventory, runScan } from "../../src/pipeline.ts";
import { RULES } from "../../src/rules/index.ts";
import type { InitShapeMatch, KbDataCall } from "../../src/types.ts";
import { tempDir, writeTree } from "../harness/tree.ts";
import { sampleUrl } from "../harness/urls.ts";

type ScriptMatch = Extract<InitShapeMatch, { kind: "script-src" }>;

const PACKAGE = `${JSON.stringify({ name: "app", private: true }, null, 2)}\n`;

function inits(files: Record<string, string>, label: string): string[] {
  const root = tempDir(`script-element-${label}`);
  writeTree(root, { "package.json": PACKAGE, ...files });
  return runInventory({ target: root, config: defaultConfig(), experimental: false })
    .report.inits.map((i) => `${i.site.vendor} ${i.site.shapeId}`)
    .sort();
}

function scriptShapes(): { vendor: string; id: string; match: ScriptMatch }[] {
  const kb = loadKnowledgeBase();
  return kb.vendors.flatMap((v) =>
    v.initShapes.filter((s) => s.match?.kind === "script-src").map((s) => ({ vendor: v.vendor as string, id: s.id, match: s.match as ScriptMatch })),
  );
}

const attrs = (names: readonly string[]): string => names.map((a) => ` ${a}="a1b2c3"`).join("");

describe("script elements", () => {
  const shapes = scriptShapes();

  it("the knowledge base has script shapes of both kinds (known by URL, known by attribute)", () => {
    expect(shapes.some((s) => s.match.attributes === undefined)).toBe(true);
    expect(shapes.some((s) => s.match.attributes !== undefined)).toBe(true);
  });

  it("reads a framework's script component as a script element: every script shape is found from <Script> as from <script>", () => {
    const bad: string[] = [];
    for (const s of shapes) {
      const url = sampleUrl(s.match.urlPatterns[0] as string);
      const tag = (name: string): string => `<${name} src="${url}"${attrs(s.match.attributes ?? [])} />`;
      const lower = inits({ "src/Head.tsx": `export const Head = () => ${tag("script")};\n` }, `lower-${s.vendor}`);
      const upper = inits({ "src/Head.tsx": `import Script from "next/script";\nexport const Head = () => ${tag("Script")};\n` }, `upper-${s.vendor}`);
      // A Loader Script is a setup by itself; a CDN script only delivers the SDK to an init call.
      if (s.match.delivery === "loader-script" && !lower.includes(`${s.vendor} ${s.id}`)) bad.push(`${s.vendor} ${s.id}: <script src="${url}"> not found`);
      if (JSON.stringify(upper) !== JSON.stringify(lower)) bad.push(`${s.vendor} ${s.id}: <Script> gives ${upper.join(", ")}; <script> gives ${lower.join(", ")}`);
    }
    expect(bad).toEqual([]);
    expect(shapes.filter((s) => s.match.delivery === "loader-script").length).toBeGreaterThan(0);
  });

  it("delivers a CDN SDK to its init call from <Script> as from <script>", () => {
    const kb = loadKnowledgeBase();
    const bad: string[] = [];
    let compared = 0;
    for (const s of shapes.filter((x) => x.match.delivery !== "loader-script" && x.match.attributes === undefined)) {
      const v = kb.vendors.find((x) => x.vendor === s.vendor);
      const call = v?.initShapes.map((x) => x.match).find((m) => (m?.kind === "call" || m?.kind === "new") && m.globalPaths.length > 0);
      if (call === undefined || (call.kind !== "call" && call.kind !== "new")) continue;
      const callee = (call.globalPaths[0] as string[]).join(".");
      const code = `${call.kind === "new" ? "new " : ""}window.${callee}({})`;
      const url = sampleUrl(s.match.urlPatterns[0] as string);
      const page = (name: string, head: string): Record<string, string> => ({ "src/Head.tsx": `${head}export const Head = () => <${name} src="${url}" />;\n`, "src/start.js": `${code};\n` });
      const deliveries = (files: Record<string, string>, label: string): string[] => {
        const root = tempDir(`script-cdn-${label}`);
        writeTree(root, { "package.json": PACKAGE, ...files });
        return runInventory({ target: root, config: defaultConfig(), experimental: false }).report.inits.map((i) => `${i.site.vendor} ${i.site.delivery} ${i.site.scriptUrl ?? "-"}`).sort();
      };
      const lower = deliveries(page("script", ""), `lower-${s.vendor}`);
      const upper = deliveries(page("Script", 'import Script from "next/script";\n'), `upper-${s.vendor}`);
      if (lower.length > 0) compared++;
      if (JSON.stringify(upper) !== JSON.stringify(lower)) bad.push(`${s.vendor} ${s.id}: <Script> gives ${upper.join(", ")}; <script> gives ${lower.join(", ")}`);
    }
    expect(bad).toEqual([]);
    expect(compared).toBeGreaterThan(0);
  });

  it("takes a script whose source is an expression by a shape's required attributes alone, never by a URL pattern, never with an unless setting", () => {
    const bad: string[] = [];
    for (const s of shapes) {
      const need = s.match.attributes ?? [];
      const jsx = (extra: readonly string[]): string =>
        `import Script from "next/script";\nexport const Head = ({ url }: { url: string }) => <Script src={url}${attrs([...need, ...extra])} />;\n`;
      const got = inits({ "src/Head.tsx": jsx([]) }, `expr-${s.vendor}`);
      if (need.length === 0) {
        // A shape known by its URL alone: the URL is not in the code, so the element is no setup.
        if (got.some((g) => g.startsWith(`${s.vendor} `))) bad.push(`${s.vendor} ${s.id}: taken with no URL to match`);
        continue;
      }
      if (!got.includes(`${s.vendor} ${s.id}`)) bad.push(`${s.vendor} ${s.id}: not taken by its attributes (${got.join(", ")})`);
      // The same element in Svelte markup.
      const svelte = inits({ "src/Head.svelte": `<script lang="ts">\n  export let url: string;\n</script>\n\n<svelte:head>\n  <script defer src={url}${attrs(need)}></script>\n</svelte:head>\n` }, `svelte-${s.vendor}`);
      if (!svelte.includes(`${s.vendor} ${s.id}`)) bad.push(`${s.vendor} ${s.id}: Svelte src={url} not taken (${svelte.join(", ")})`);
      // One required attribute missing: never this shape's.
      for (const a of need) {
        const rest = inits({ "src/Head.tsx": jsx([]).replace(` ${a}="a1b2c3"`, "") }, `missing-${s.vendor}`);
        if (rest.some((g) => g.startsWith(`${s.vendor} `))) bad.push(`${s.vendor} ${s.id}: taken without ${a}`);
      }
      // A setting another product's tag writes beside the same attribute: never this shape's.
      for (const k of s.match.unlessConfigKeys ?? []) {
        for (const src of ["{url}", `"${sampleUrl(s.match.urlPatterns[0] as string)}"`]) {
          const other = inits({ "src/Head.tsx": jsx([`data-${k}`]).replace("src={url}", `src=${src}`) }, `unless-${s.vendor}`);
          if (other.some((g) => g.startsWith(`${s.vendor} `))) bad.push(`${s.vendor} ${s.id}: taken with data-${k} (src ${src})`);
        }
      }
    }
    expect(bad).toEqual([]);
  });
});

/** The argument list of a data call with `value` at its argument and property path. */
function argsFor(row: KbDataCall, value: string): string[] {
  const args = Array.from({ length: row.argIndex + 1 }, () => '"x1"');
  let v = value;
  for (const p of [...row.property].reverse()) v = `{ ${JSON.stringify(p)}: ${v} }`;
  args[row.argIndex] = v;
  return args;
}

describe("optional calls on a vendor global", () => {
  it("reads g?.m(...), g.m?.(...), window?.g?.m(...) and g?.('m', ...) as it reads the plain call, for every data call made on a global", () => {
    const kb = loadKnowledgeBase();
    const rows = kb.vendors.flatMap((v) => (v.dataCalls ?? []).filter((c) => c.global !== undefined && c.nameArgIndex === undefined && (c.carries === "user-id" || c.carries === "user-traits")).map((c) => ({ vendor: v.vendor as string, c })));
    const findings = (code: string, label: string): string[] => {
      const root = tempDir(`optional-call-${label}`);
      writeTree(root, { "package.json": PACKAGE, "src/session.js": `export function signIn(user) {\n  ${code};\n}\n` });
      return runScan({ target: root, config: defaultConfig(), experimental: false }, RULES)
        .findings.map((f) => `${f.ruleId} ${f.certainty} ${f.location.file}:${f.location.startLine}`)
        .sort();
    };
    const bad: string[] = [];
    let compared = 0;
    for (const { vendor, c } of rows) {
      const g = (c.global as string[]).join(".");
      const value = c.carries === "user-id" ? "user.email" : "{ email: user.email }";
      const args = argsFor(c, value);
      const method = c.method.split(".");
      const member = method.join(".");
      // Two ways a call on a global is written: a method of it, or a command named by the first argument.
      const styles = [
        { plain: `window.${g}.${member}(${args.join(", ")})`, optional: [`window.${g}?.${member}(${args.join(", ")})`, `window.${g}.${member}?.(${args.join(", ")})`, `window?.${g}?.${member}(${args.join(", ")})`] },
        { plain: `window.${g}(${[JSON.stringify(c.method), ...args].join(", ")})`, optional: [`window.${g}?.(${[JSON.stringify(c.method), ...args].join(", ")})`] },
      ];
      for (const s of styles) {
        const want = findings(s.plain, `${vendor}-plain`);
        if (want.length === 0) continue;
        compared++;
        for (const o of s.optional) {
          const got = findings(o, `${vendor}-optional`);
          if (JSON.stringify(got) !== JSON.stringify(want)) bad.push(`${vendor} ${o}: ${got.join(", ")} (plain: ${want.join(", ")})`);
        }
      }
    }
    expect(bad).toEqual([]);
    // The comparison is not empty: calls on globals with findings were read in both forms.
    expect(compared).toBeGreaterThanOrEqual(3);
  });
});
