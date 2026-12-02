// The prefilter keeps files that contain a knowledge-base string (ingestion hosts included), every
// package.json, lockfile and deploy file, and (behind the OW-001 flag, off until approved) files
// with a send call together with an absolute URL or a base-URL variable.

import { describe, expect, it } from "vitest";
import { createTargetFs } from "../../src/io/target-fs.ts";
import { buildNeedles, codeForm, literalPrefix, literalPrefixes, looksLikeOutboundSend, normalizeNeedles, prefilter, readerNeedles, realmWords } from "../../src/walk/prefilter.ts";
import { walkTarget } from "../../src/walk/walk.ts";
import { nodeFs } from "../../src/io/target-fs.ts";
import type { KbVendor, KnowledgeBase } from "../../src/types.ts";
import { syntheticIssuedPart } from "../harness/secret-values.ts";
import { tempDir, writeTree, type TreeSpec } from "../harness/tree.ts";
import { writeFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { loadKnowledgeBase } from "../../src/kb/load.ts";
import { scanNeedles } from "../../src/pipeline.ts";

/** A synthetic vendor in the knowledge-base shape; only the fields the prefilter reads are filled. */
function vendor(v: Partial<KbVendor> & Pick<KbVendor, "vendor">): KbVendor {
  return {
    checked: "2026-11-25",
    packages: [],
    initShapes: [],
    options: [],
    markers: [],
    regions: [],
    keys: [],
    scrubbingHooks: [],
    notVisibleFromCode: [],
    ...v,
  };
}

const pkg = (name: string) => ({ name, role: "entry" as const, latest: "1.0.0", linesChecked: [], weeklyDownloads: null });
const shape = (id: string, s: string, importFrom: string[]) => ({ id, shape: s, importFrom, configArgIndex: 0 });
const region = (hostPattern: string) => ({ hostPattern, region: "us", status: "verified-doc" as const, evidence: [] });
const marker = (name: string) => ({ name, kind: "class", effect: "", status: "verified-doc" as const, evidence: [] });
const key = (pattern: string) => ({ name: "k", pattern, publicByDesign: true, status: "verified-doc" as const, evidence: [] });

const KB: KnowledgeBase = {
  checked: "2026-11-25",
  vendors: [
    vendor({
      vendor: "posthog",
      packages: [pkg("posthog-js"), pkg("@posthog/react")],
      initShapes: [shape("init", "posthog.init(token, config)", ["posthog-js"]), shape("provider", "<PostHogProvider apiKey={...}>", ["@posthog/react"])],
      regions: [region("eu.i.posthog.com | eu-assets.i.posthog.com"), region("any other api_host (e.g. /ingest, https://e.example.com)")],
      markers: [marker("ph-no-capture"), marker("ph-no-autocapture / data-ph-no-autocapture"), marker("data-ph-capture-attribute-<key>")],
      keys: [key("phc_[A-Za-z0-9]{43,44}")],
      options: [
        {
          id: "replay.maskAllInputs",
          concern: "replay.inputs",
          where: "posthog.init(key, { session_recording: { maskAllInputs } })",
          type: "boolean",
          defaults: [],
          riskyValues: [],
          effect: "",
          dashboard: { canSet: false, precedence: "", evidence: [] },
        },
        {
          id: "replay.enabled",
          concern: "replay.enabled",
          where: "enabled",
          type: "boolean",
          defaults: [],
          riskyValues: [],
          effect: "",
          dashboard: { canSet: false, precedence: "", evidence: [] },
        },
      ],
    }),
    vendor({
      vendor: "sentry",
      packages: [pkg("@sentry/browser")],
      initShapes: [
        shape("init", "Sentry.init({ ... })", ["@sentry/browser"]),
        shape("named", "init({ ... })", ["@sentry/browser"]),
        shape("cdn", "window.Sentry.init({ ... })", []),
      ],
      regions: [region("o*.ingest.de.sentry.io")],
      keys: [key("https://js\\.sentry-cdn\\.com/[0-9a-f]{32}\\.min\\.js"), key("^(?:(\\w+):)\\/\\/")],
    }),
    vendor({
      vendor: "datadog-rum",
      packages: [pkg("@datadog/browser-rum")],
      initShapes: [shape("cdn", "window.DD_RUM.init({ ... })", [])],
      regions: [region("browser-intake-datadoghq.eu")],
    }),
  ],
};

function run(spec: TreeSpec, outboundSends = false, kb: KnowledgeBase = KB) {
  const root = tempDir("prefilter");
  writeTree(root, spec);
  const fs = createTargetFs(root);
  const walk = walkTarget(fs.root, nodeFs, { include: [], exclude: [] });
  return prefilter(walk.files, fs, buildNeedles(kb), { outboundSends });
}

describe("needles from the knowledge base", () => {
  it("are derived mechanically, sorted, unique and lower-cased", () => {
    const needles = buildNeedles(KB).strings;
    expect(needles).toEqual([...needles].sort());
    expect(new Set(needles).size).toBe(needles.length);
    for (const expected of ["posthog", "sentry", "ph-no-capture", "ph-no-autocapture", "data-ph-capture-attribute-", "phc_", "ingest.de.sentry.io", "browser-intake-datadoghq.eu", "dd_rum", "@datadog/", "maskallinputs", "session_recording"]) {
      expect(needles.some((n) => expected.includes(n))).toBe(true);
    }
  });

  it("skip prose, short and common words, and needles another needle already covers", () => {
    const needles = buildNeedles(KB).strings;
    expect(needles).not.toContain("example.com");
    expect(needles).not.toContain("e.example.com");
    expect(needles).not.toContain("init");
    expect(needles).not.toContain("enabled");
    expect(needles).not.toContain("posthog-js");
    expect(normalizeNeedles(["ab", "Window", "abcd", "xabcdx", "ABCD"])).toEqual(["abcd"]);
  });

  it("prose in shapes, hosts, markers and keys does not become a needle", () => {
    const needles = buildNeedles({
      checked: "2026-11-25",
      vendors: [
        vendor({
          vendor: "fullstory",
          packages: [pkg("cdn:edge.vendor-cdn.test/<version>/sdk.js")],
          initShapes: [
            shape("snippet", "window['_vs_host']=...; <loader> then <script src=\"https://cdn.vendor.test/bundle(.x)?.min.js\">", []),
            shape("provider", "<VendorProvider config={...}>", ["vendor-sdk"]),
          ],
          regions: [region("vendor.test / edge.vendor.test"), region("any other host")],
          markers: [marker('data-vs="exclude"'), marker("data-vs-track-*")],
          keys: [key("alphanumeric, no dashes")],
          options: [
            { id: "replay.isEnabled", concern: "replay.enabled", where: "init({ projectId, maskAllText })", type: "", defaults: [], riskyValues: [], effect: "", dashboard: { canSet: false, precedence: "", evidence: [] } },
          ],
        }),
      ],
    }).strings;
    expect(needles).toEqual(
      [
        "_vs_host",
        "vendorprovider",
        "vendor-sdk",
        "edge.vendor-cdn.test/",
        "vendor.test",
        "data-vs",
        "maskalltext",
      ].sort(),
    );
  });

  it("words of the language and the platform never become needles, whatever field they come from", () => {
    const needles = buildNeedles({
      checked: "2026-11-25",
      vendors: [
        vendor({
          vendor: "fullstory",
          initShapes: [
            shape("env", "VENDOR_TRACING=true (callbacks trace without code)", []),
            shape("collect", "fetch('https://collect.vendor.test/e', { method: 'POST', body: JSON.stringify({ a, b }) })", []),
            shape("snippet", "vendorq('js', new Date()); vendorq('config', '<ID>')", []),
          ],
          markers: [marker("data-* (customDataPrefix)"), marker("aria-*"), marker("data-vs-skip")],
          keys: [{ name: "token", pattern: "unverified", publicByDesign: null, status: "unverified" as const, evidence: [] }, key("vsk_[a-z0-9]{20}")],
        }),
      ],
    }).strings;
    for (const word of ["true", "json", "date", "fetch", "data-", "aria-", "unverified"]) expect(needles).not.toContain(word);
    // The vendor's own names stay, and a marker no longer hidden behind `data-` is its own needle.
    for (const own of ["vendorq", "data-vs-skip", "vsk_"]) expect(needles).toContain(own);
  });

  it("a global that is an ordinary word of code is looked for with the member it is called through, never alone", () => {
    const kb: KnowledgeBase = {
      checked: "2026-11-25",
      vendors: [
        vendor({
          vendor: "branch",
          packages: [pkg("deeplink-web")],
          initShapes: [
            { ...shape("web", "branch.init('key_live_...', options)", ["deeplink-web"]), match: { kind: "call", exportPaths: [["default", "init"]], globalPaths: [["window", "branch", "init"]], configArgIndex: 1, concerns: [] } } as never,
            shape("native", "import branch from 'deeplink-native'; branch.subscribe(cb); new branch.Session(id)", ["deeplink-native"]),
          ],
        }),
      ],
    };
    const needles = buildNeedles(kb).strings;
    expect(needles).not.toContain("branch");
    for (const own of ["branch.init", "branch.subscribe", "branch.session", "deeplink-web", "deeplink-native"]) expect(needles).toContain(own);
    // A file that calls the global is still read; ordinary code that says the word is not.
    const result = run({ "src/link.js": "window.branch.init(KEY, { no_journeys: true });\n", "src/git.ts": "export const branch = (await repo.branch()).current; // the release branch\n" }, false, kb);
    expect(result.kept).toEqual(["src/link.js"]);
    // The real knowledge base: the same for every needle set the scan reads with.
    const n = scanNeedles(loadKnowledgeBase());
    for (const set of [n.readers, ...n.also]) expect(set.strings.filter((s) => s.toLowerCase() === "branch")).toEqual([]);
    expect(n.readers.strings).toContain("branch.init");
  });

  it("a URL whose host is a placeholder gives no needle (its scheme alone would keep every file with a URL)", () => {
    const needles = buildNeedles({
      checked: "2026-11-25",
      vendors: [
        vendor({
          vendor: "fullstory",
          initShapes: [
            shape("self-hosted", "<script src=\"https://<host>/p.js\"></script>", ["https://<host>/p.js", "http://<host>/q.js", "//<host>/r.js", "vendor-loader"]),
          ],
        }),
      ],
    }).strings;
    for (const scheme of ["https://", "http://", "//", "https:", "http:"]) expect(needles).not.toContain(scheme);
    expect(needles).toContain("vendor-loader");
    // The shipped knowledge base too: no needle is a scheme or a run of slashes.
    for (const n of buildNeedles(loadKnowledgeBase()).strings) expect(n).not.toMatch(/^(?:[a-z][a-z0-9+.-]*:)?\/*$/);
  });

  it("no global of a fresh JavaScript realm is a needle", () => {
    const globals = vm.runInNewContext("Object.getOwnPropertyNames(globalThis)") as string[];
    expect(normalizeNeedles(globals)).toEqual([]);
    // The fixed word list alone, without the running realm's globals, drops them too.
    expect(normalizeNeedles(globals, new Set())).toEqual([]);
  });

  it("a realm of a newer engine, with the globals newer editions add, gives no needle either", () => {
    // A newer engine defines its standard globals the way every engine does: not enumerable.
    const define = (names: string[]): string =>
      names.map((n) => `Object.defineProperty(globalThis, ${JSON.stringify(n)}, { value: function () {}, writable: true, enumerable: false, configurable: true });`).join("\n");
    const newer = ["DisposableStack", "AsyncDisposableStack", "SuppressedError", "Float16Array", "Iterator", "Temporal"];
    const realm = vm.runInNewContext(`${define(newer)}\nglobalThis`) as object;
    const globals = Object.getOwnPropertyNames(realm);
    for (const n of newer) expect(globals).toContain(n);
    expect(normalizeNeedles(globals)).toEqual([]);
    expect(normalizeNeedles(globals, realmWords(realm))).toEqual([]);
    expect(normalizeNeedles(globals, new Set())).toEqual([]);

    // A global no list knows yet is dropped through the realm; a name a program assigns is not a word of the realm.
    const future = vm.runInNewContext(`${define(["NotYetStandardised"])}\nglobalThis.vendorWidget = {};\nglobalThis`) as object;
    expect(realmWords(future).has("notyetstandardised")).toBe(true);
    expect(realmWords(future).has("vendorwidget")).toBe(false);
    expect(normalizeNeedles(["NotYetStandardised", "vendorWidget"], realmWords(future))).toEqual(["vendorwidget"]);
    expect(normalizeNeedles(["NotYetStandardised", "vendorWidget"], new Set())).toEqual(["notyetstandardised", "vendorwidget"]);
  });

  it("the shipped knowledge base's needles are the same with and without the running realm's globals", () => {
    const kb = loadKnowledgeBase();
    const running = realmWords();
    // The running realm's part is not empty (the standard library at least), so the comparison says something.
    for (const w of ["object", "json", "promise", "weakref"]) expect(running.has(w)).toBe(true);
    expect(buildNeedles(kb).strings).toEqual(buildNeedles(kb, new Set()).strings);
    expect(readerNeedles(kb).strings).toEqual(readerNeedles(kb, new Set()).strings);
    expect(buildNeedles(kb, running).strings).toEqual(buildNeedles(kb).strings);
  });

  it("a regular expression gives its literal prefix only", () => {
    expect(literalPrefix("phc_[A-Za-z0-9]{43}")).toBe("phc_");
    expect(literalPrefix("https://js\\.sentry-cdn\\.com/[0-9a-f]{32}")).toBe("https://js.sentry-cdn.com/");
    expect(literalPrefix("^(?:x)")).toBe("");
    expect(literalPrefix("abc?d")).toBe("ab");
  });
});

describe("one needle per alternative of a key pattern", () => {
  it("a leading group or a top-level alternation gives each alternative's literal start", () => {
    expect(literalPrefixes("(sk|pk)-helicone-(eu-)?([A-Za-z0-9-]+)")).toEqual(["sk-helicone-", "pk-helicone-"]);
    expect(literalPrefixes("(?:live|test)_key_[a-z]+|legacy-[0-9]+")).toEqual(["live_key_", "test_key_", "legacy-"]);
    expect(literalPrefixes("ab(cd|ef)gh")).toEqual(["abcdgh", "abefgh"]);
    // An optional group, a lookaround or a class ends the start; a leading ^ is skipped.
    expect(literalPrefixes("ab(cd)?ef")).toEqual(["ab"]);
    expect(literalPrefixes("ab(?=c)")).toEqual(["ab"]);
    expect(literalPrefixes("^phx_([A-Za-z0-9]{40,49})")).toEqual(["phx_"]);
    expect(literalPrefixes("^[0-9]+$")).toEqual([]);
  });

  it("every knowledge-base key pattern of several alternatives gives a needle for each", () => {
    const kb = loadKnowledgeBase();
    const needles = buildNeedles(kb).strings.map((n) => n.toLowerCase());
    for (const v of kb.vendors) for (const k of v.keys) {
      if (k.status === "unverified" || k.pattern === null || k.pattern === "") continue;
      // A pattern of several alternatives: each start is a needle (normalised as every needle is).
      const starts = normalizeNeedles(literalPrefixes(k.pattern));
      if (starts.length > 1) for (const p of starts) expect(needles, `${v.vendor} ${k.name}`).toContain(p.toLowerCase());
    }
  });

  it("a file whose only trace of a vendor is a key of a later alternative is read", () => {
    const result = run({
      "src/write-only.ts": `export const logKey = "pk-helicone-${syntheticIssuedPart("helicone_20")}";\n`,
      "src/eu.ts": `export const logKey = "sk-helicone-eu-${syntheticIssuedPart("helicone_21")}";\n`,
      "src/none.ts": "export const unrelated = 1;\n",
    }, false, loadKnowledgeBase());
    expect(result.kept).toEqual(["src/eu.ts", "src/write-only.ts"]);
  });
});

/**
 * The ways one call is written that the readers all take (CK9a B3): `?.` at every link, a non-null
 * assertion, the global read with a quoted name, the arguments one per line (Prettier's form), a
 * chain one link per line.
 */
function writtenForms(call: string): string[] {
  const dotted = call.replace(/^window\./, "");
  const [head = "", ...rest] = dotted.split(".");
  return [
    call,
    call.replace(/\.(?=[A-Za-z_$])/g, "?.").replace(/\((?=[^(]*$)/, "?.("),
    call.replace(/\.(?=[A-Za-z_$])/g, "!."),
    `window[${JSON.stringify(head.replace(/\(.*$/, ""))}]${head.includes("(") ? head.slice(head.indexOf("(")) : ""}${rest.length > 0 ? `.${rest.join(".")}` : ""}`,
    call.replace(/\(/, "(\n    ").replace(/, /g, ",\n    "),
    call.replace(/\./g, "\n  ."),
  ];
}

describe("which files are kept", () => {
  it("keeps files that mention the SDK, its hosts, markers or key prefixes; drops the rest", () => {
    const result = run({
      "src/a.ts": 'import posthog from "posthog-js";\n',
      "src/b.vue": '<template><div class="ph-no-capture"/></template>\n',
      "src/c.ts": 'fetch("https://browser-intake-datadoghq.eu/api/v2/rum");\n',
      "src/d.html": '<script>const k = "phc_placeholder";</script>\n',
      "src/e.ts": "export const unrelated = 1;\n",
      "src/f.ts": "const opts = { session_recording: {} };\n",
      "README.md": "posthog is mentioned here\n",
    });
    expect(result.kept).toEqual(["src/a.ts", "src/b.vue", "src/c.ts", "src/d.html", "src/f.ts"]);
    expect(result.reasons["src/a.ts"]).toBe("posthog");
    expect(result.reasons["src/b.vue"]).toBe("ph-no-capture");
    expect(result.reasons["src/c.ts"]).toBe("browser-intake-datadoghq.eu");
  });

  it("the knowledge base's needles keep no file of ordinary code", () => {
    // Ordinary application code, written from scratch: booleans, dates, JSON, fetch, storage,
    // timers, data- and aria- attributes, error handling, ids, git branches. No vendor is named.
    const spec: TreeSpec = {
      "scripts/release.ts": [
        "import { execFileSync } from 'node:child_process';",
        "// Tags a release from the current branch; a feature branch is refused.",
        "const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim();",
        "export function currentBranch(): string { return git('rev-parse', '--abbrev-ref', 'HEAD'); }",
        "export async function guard(repo: { branch(): Promise<{ current: string; all: string[] }> }) {",
        "  const branch = (await repo.branch()).current;",
        "  const branches = (await repo.branch()).all.filter((name) => name !== branch);",
        "  if (!['main', 'release'].includes(branch)) throw new Error(`not a release branch: ${branch}`);",
        "  return { branch, branches, id: crypto.randomUUID(), uuidVersion: 4 };",
        "}",
        "",
      ].join("\n"),
      "src/util.ts": [
        "export const isReady = true;",
        "export const isDone = false;",
        "export function stamp(): string { return new Date().toISOString(); }",
        "export const toText = (x: unknown) => JSON.stringify(x, null, 2);",
        "export const fromText = (s: string) => JSON.parse(s) as Record<string, unknown>;",
        "export async function load(id: string) {",
        "  const res = await fetch(`/api/items/${encodeURIComponent(id)}`, { headers: { 'Content-Type': 'application/json' } });",
        "  if (!res.ok) throw new Error(`request failed: ${res.status}`);",
        "  return (await res.json()) as { id: string; updatedAt: string };",
        "}",
        "export const keys = (o: object) => Object.keys(o).sort();",
        "export const unique = <T,>(xs: T[]) => Array.from(new Set(xs));",
        "export const byId = new Map<string, number>();",
        "export const later = (fn: () => void) => setTimeout(fn, Math.max(0, 10));",
        "export const saved = () => localStorage.getItem('draft') ?? sessionStorage.getItem('draft');",
        "export const params = new URLSearchParams(window.location.search);",
        "export const id = crypto.randomUUID();",
        "export const copy = structuredClone({ a: 1 });",
        "export const status = (verified: boolean) => (verified ? 'verified' : 'unverified');",
        "export const fmt = new Intl.DateTimeFormat('en', { dateStyle: 'medium' });",
        "export const all = Promise.all([Promise.resolve(1), Promise.reject(new TypeError('x')).catch(() => 2)]);",
        "",
      ].join("\n"),
      "src/Card.tsx": [
        "import { useState } from 'react';",
        "export function Card({ title, open }: { title: string; open?: boolean }) {",
        "  const [shown, setShown] = useState(open === true);",
        "  return (",
        "    <section data-testid=\"card\" data-state={shown ? 'open' : 'closed'} aria-expanded={shown} aria-label={title}>",
        "      <button type=\"button\" onClick={() => setShown(!shown)}>{title}</button>",
        "      <time dateTime={new Date().toISOString()}>today</time>",
        "    </section>",
        "  );",
        "}",
        "",
      ].join("\n"),
      "src/App.vue": [
        "<template>",
        "  <div data-role=\"main\" :aria-hidden=\"hidden === true\">",
        "    <p v-if=\"items.length === 0\">Nothing yet</p>",
        "  </div>",
        "</template>",
        "<script setup lang=\"ts\">",
        "const hidden = false;",
        "const items = JSON.parse('[]') as string[];",
        "</script>",
        "",
      ].join("\n"),
      "public/index.html": [
        "<!doctype html>",
        "<html lang=\"en\"><head><meta charset=\"utf-8\"><title>App</title></head>",
        "<body><div id=\"root\" data-theme=\"light\" aria-live=\"polite\"></div>",
        "<script>document.getElementById('root').dataset.ready = 'true'; console.log(Date.now());</script>",
        "<script type=\"module\" src=\"/src/main.js\"></script></body></html>",
        "",
      ].join("\n"),
      "server/index.js": [
        "const http = require('node:http');",
        "const { readFileSync } = require('node:fs');",
        "const port = Number(process.env.PORT ?? 3000);",
        "http.createServer((req, res) => {",
        "  res.setHeader('Content-Type', 'application/json');",
        "  res.end(JSON.stringify({ ok: true, at: new Date().toISOString(), size: Buffer.byteLength('x') }));",
        "}).listen(port, () => console.log(`listening on ${port} in ${__dirname}`));",
        "module.exports = { readFileSync };",
        "",
      ].join("\n"),
    };
    expect(run(spec, false, loadKnowledgeBase()).kept).toEqual([]);
    // The presence readings' needles too (the products the release lists, the judged vendors' own
    // packages and setup forms), as the scan reads every file once with all of them.
    const root = tempDir("prefilter");
    writeTree(root, spec);
    const fs = createTargetFs(root);
    const n = scanNeedles(loadKnowledgeBase());
    const all = prefilter(walkTarget(fs.root, nodeFs, { include: [], exclude: [] }).files, fs, n.readers, { also: n.also });
    expect({ kept: all.kept, also: all.also }).toEqual({ kept: [], also: n.also.map(() => []) });
  });

  it("a package name shorter than a needle is looked for as a quoted module specifier, so a file whose only trace is its import is read", () => {
    const kb: KnowledgeBase = { checked: "2026-11-25", vendors: [vendor({ vendor: "posthog", packages: [pkg("xy")], initShapes: [shape("call", "streamText({ ... })", ["xy"])] })] };
    const needles = buildNeedles(kb).strings;
    for (const n of ['"xy"', "'xy'", "`xy`", '"xy/', "'xy/", "`xy/"]) expect(needles).toContain(n);
    expect(needles).not.toContain("xy");
    const result = run({
      "src/double.ts": 'import { streamText } from "xy";\nexport const run = () => streamText({ prompt: "p" });\n',
      "src/single.ts": "import { generateText } from 'xy';\n",
      "src/subpath.ts": 'import { useChat } from "xy/react";\n',
      "src/required.js": "const { embed } = require('xy');\n",
      "src/word.ts": "// xy helpers\nexport const xy = 1;\nexport const xyz = 'xyz';\n",
    }, false, kb);
    expect(result.kept).toEqual(["src/double.ts", "src/required.js", "src/single.ts", "src/subpath.ts"]);
  });

  it("the knowledge base's short package names keep a file that only imports them", () => {
    const result = run({
      "src/sheet.ts": 'import { streamText } from "ai";\nexport const draft = (prompt: string) => streamText({ model: m, prompt });\n',
      "src/plain.ts": "export const ai = { label: 'assistant' };\n",
    }, false, loadKnowledgeBase());
    expect(result.kept).toEqual(["src/sheet.ts"]);
  });

  it("a host glob gives each host-like run between its wildcards, so a file whose only trace of the vendor is that host is read", () => {
    const loader = { ...shape("loader", "<script src=...>", []), match: { kind: "script-src" as const, urlPatterns: ["*js.loader-host.example*"], delivery: "loader-script" as const } };
    const kb: KnowledgeBase = {
      checked: "2026-11-25",
      vendors: [vendor({ vendor: "posthog", initShapes: [loader], regions: [region("*.collect-host.example*"), region("ingest.<realm>.events-host.example")] })],
    };
    const needles = buildNeedles(kb).strings;
    for (const n of ["js.loader-host.example", "collect-host.example", "events-host.example"]) expect(needles).toContain(n);
    const result = run({
      "src/page.html": '<script async defer src="//js.loader-host.example/31415.js"></script>\n',
      "src/send.ts": 'export const url = "https://eu1.collect-host.example/v2";\n',
      "src/realm.ts": 'export const ingest = "https://ingest.eu.events-host.example/v1";\n',
      "src/none.ts": "export const unrelated = 1;\n",
    }, false, kb);
    expect(result.kept).toEqual(["src/page.html", "src/realm.ts", "src/send.ts"]);
  });

  it("every host glob of the knowledge base gives a needle for each host-like run between its wildcards", () => {
    const kb = loadKnowledgeBase();
    const needles = buildNeedles(kb).strings;
    let globs = 0;
    for (const v of kb.vendors) {
      const patterns = [...v.regions.map((r) => r.hostPattern ?? ""), ...v.initShapes.flatMap((s) => (s.match?.kind === "script-src" ? s.match.urlPatterns : []))];
      for (const g of patterns) for (const part of g.split(/\s*\|\s*|\s+\/\s+/)) {
        if (part.trim() === "" || /\s/.test(part.trim())) continue;
        const host = part.trim().replace(/^[a-z]+:\/\//i, "").split("/")[0] ?? "";
        if (!/[*<]/.test(host)) continue;
        for (const run of host.split(/\*|<[^>]*>/)) {
          const h = run.replace(/^[.-]+|[.-]+$/g, "").toLowerCase();
          if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(h)) continue;
          globs++;
          // A needle may be a shorter one the host contains (normalizeNeedles keeps the shortest).
          expect(needles.some((n) => h.includes(n)), `${v.vendor} ${g}`).toBe(true);
        }
      }
    }
    expect(globs).toBeGreaterThan(0);
  });

  it("a queue or a data call's global shorter than a needle gives its push or its call path, so a file whose only trace of the vendor is such a call is read", () => {
    const kb: KnowledgeBase = {
      checked: "2026-11-25",
      vendors: [
        vendor({
          vendor: "posthog",
          commands: [{ global: ["ZQ"], args: ["ready"], queue: { path: ["ZQ"], elements: "array" }, asMethod: true, callbackGlobal: { argIndex: 0, global: ["Z"] } }],
          dataCalls: [{ method: "visitor.identify", global: ["Z"], carries: "user-id", argIndex: 0, property: [], status: "verified-doc", evidence: [] }],
        } as Partial<KbVendor> & Pick<KbVendor, "vendor">),
      ],
    };
    const needles = buildNeedles(kb).strings;
    for (const n of ["zq.push", "z.visitor.identify"]) expect(needles).toContain(n);
    const result = run({
      "src/queued.js": 'window.ZQ.push(["ready", (z) => z.visitor.identify(user.id)]);\n',
      "src/direct.js": "window.Z.visitor.identify(user.id);\n",
      "src/none.js": "export const zq = [];\nzq.length = 0;\n",
    }, false, kb);
    expect(result.kept).toEqual(["src/direct.js", "src/queued.js"]);
  });

  it("a command global so short that its call parenthesis is no needle gives the call with its first word quoted", () => {
    const kb: KnowledgeBase = { checked: "2026-11-25", vendors: [vendor({ vendor: "posthog", commands: [{ global: ["zj"], args: ["identify"] }] } as Partial<KbVendor> & Pick<KbVendor, "vendor">)] };
    const needles = buildNeedles(kb).strings;
    for (const n of ['zj("identify', "zj('identify", "zj(`identify"]) expect(needles).toContain(n);
    const result = run({
      "src/double.js": 'window.zj("identify", user.id, { email: user.email });\n',
      "src/single.js": "zj('identify', user.id);\n",
      "src/other.js": "zj('event', 'x');\nexport const zjx = 1;\n",
    }, false, kb);
    expect(result.kept).toEqual(["src/double.js", "src/single.js"]);
  });

  it("every command, queued command and data call on a global of the knowledge base gives a needle its written form contains", () => {
    const kb = loadKnowledgeBase();
    const needles = buildNeedles(kb).strings;
    let rows = 0;
    for (const v of kb.vendors) {
      for (const c of v.commands ?? []) {
        if (c.exported !== undefined && c.global === undefined) continue;
        rows++;
        const g = c.global?.[0] ?? "";
        // A word written at `at` follows that many of the project's own values (`ym(12345, "init"`).
        const written = (c.queue !== undefined ? `${c.queue.path.join(".")}.push(` : `${g}(${"12345, ".repeat(c.at ?? 0)}"${c.args[0]}"`).toLowerCase();
        expect(needles.some((n) => written.includes(n)), `${v.vendor} command ${g} ${c.args.join(" ")}`).toBe(true);
        // The same call written in any other way the readers take (writtenForms) holds a needle in code form.
        for (const form of writtenForms(c.queue !== undefined ? `window.${c.queue.path.join(".")}.push([` : `window.${g}(${"12345, ".repeat(c.at ?? 0)}"${c.args[0]}"`)) {
          expect(needles.some((n) => codeForm(form.toLowerCase()).includes(n)), `${v.vendor} command written ${JSON.stringify(form)}`).toBe(true);
        }
      }
      for (const d of v.dataCalls ?? []) {
        const g = d.global?.length === 1 ? d.global[0] : undefined;
        if (g === undefined) continue;
        const asCommand = (v.commands ?? []).some((c) => c.queue === undefined && c.global?.[0] === g && c.args[0] === d.method);
        rows++;
        const written = (asCommand ? `${g}("${d.method}"` : `${g}.${d.method}(`).toLowerCase();
        expect(needles.some((n) => written.includes(n)), `${v.vendor} data call ${g}.${d.method}`).toBe(true);
        for (const form of writtenForms(asCommand ? `window.${g}("${d.method}"` : `window.${g}.${d.method}(`)) {
          expect(needles.some((n) => codeForm(form.toLowerCase()).includes(n)), `${v.vendor} data call written ${JSON.stringify(form)}`).toBe(true);
        }
      }
    }
    expect(rows).toBeGreaterThan(0);
  });

  it("matches case-insensitively", () => {
    expect(run({ "a.js": "window.SENTRY_RELEASE = 1;\n" }).kept).toEqual(["a.js"]);
  });

  it("always keeps package.json, lockfiles and deploy files", () => {
    const result = run({
      "package.json": "{}",
      "apps/web/package.json": "{}",
      "yarn.lock": "",
      "pnpm-lock.yaml": "",
      "Dockerfile": "FROM node\n",
      ".env.example": "X=1\n",
      "compose.yaml": "",
    });
    expect(result.kept).toEqual([".env.example", "Dockerfile", "apps/web/package.json", "compose.yaml", "package.json", "pnpm-lock.yaml", "yarn.lock"]);
    expect(new Set(Object.values(result.reasons))).toEqual(new Set(["manifest"]));
  });

  it("keeps an unsupported-language file that mentions the SDK, so it is listed as not read", () => {
    expect(run({ "src/Main.res": 'let x = Sentry.init({"dsn": "x"})\n', "src/Other.res": "let y = 1\n" }).kept).toEqual(["src/Main.res"]);
  });

  it("keeps a non-UTF-8 file that mentions the SDK, so the reader can list it as not read", () => {
    const root = tempDir("prefilter-latin1");
    writeTree(root, { "ok.ts": "export {};\n" });
    writeFileSync(path.join(root, "legacy.js"), Buffer.concat([Buffer.from("// caf"), Buffer.from([0xe9]), Buffer.from("\nposthog.init('x');\n")]));
    writeFileSync(path.join(root, "other.js"), Buffer.from([0xe9, 0x0a]));
    const fs = createTargetFs(root);
    const walk = walkTarget(fs.root, nodeFs, { include: [], exclude: [] });
    expect(prefilter(walk.files, fs, buildNeedles(KB)).kept).toEqual(["legacy.js"]);
  });

  it("the result is sorted by path", () => {
    const result = run({ "z.ts": "posthog", "a.ts": "posthog", "m/b.ts": "posthog" });
    expect(result.kept).toEqual(["a.ts", "m/b.ts", "z.ts"]);
    expect(Object.keys(result.reasons)).toEqual(result.kept);
  });
});

describe("the OW-001 clause (behind a flag until OW-001 is approved)", () => {
  const spec: TreeSpec = {
    "src/send-abs.ts": 'fetch("https://collect.example.test/e", { method: "POST" });\n',
    "src/send-env.ts": "axios.post(process.env.API_URL + '/x', body);\n",
    "src/send-rel.ts": 'fetch("/api/e");\n',
    "src/url-only.ts": 'const u = "https://example.test";\n',
    "src/ky.ts": "const api = ky.create({ prefixUrl: base });\n",
    "src/sky.ts": 'const sky = "https://example.test";\n',
  };

  it("is off by default", () => {
    expect(run(spec).kept).toEqual([]);
  });

  it("when on, keeps a send call together with an absolute URL or a base-URL variable", () => {
    const result = run(spec, true);
    expect(result.kept).toEqual(["src/ky.ts", "src/send-abs.ts", "src/send-env.ts"]);
    expect(result.reasons["src/ky.ts"]).toBe("outbound-send");
  });

  it("send-call names match as whole words", () => {
    expect(looksLikeOutboundSend("navigator.sendBeacon('https://x.test', d)")).toBe(true);
    expect(looksLikeOutboundSend("$fetch(url, { baseURL })")).toBe(true);
    expect(looksLikeOutboundSend("prefetch('https://x.test')")).toBe(false);
    expect(looksLikeOutboundSend("const key = 'https://x.test'")).toBe(false);
  });
});
