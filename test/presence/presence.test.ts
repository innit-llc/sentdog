// Products the release lists but does not judge in this version are seen, never judged and never a finding. The
// per-product hit and ok fixtures are under test/fixtures/_presence/; this file checks the
// properties that hold over the whole list at once, and the presence import.

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { runInventory, runScan } from "../../src/pipeline.ts";
import { defaultConfig } from "../../src/config/config.ts";
import { loadJudgedSetupForms, loadPresenceList, normaliseUrl, type PresenceEntry } from "../../src/presence/presence.ts";
import { loadKnowledgeBase } from "../../src/kb/load.ts";
import { scriptSrcVendors } from "../../src/facts/init.ts";
import type { VendorId } from "../../src/types.ts";
import { renderSarif } from "../../src/report/sarif.ts";
import { renderPrettyScan } from "../../src/report/pretty.ts";
import { RULES } from "../../src/rules/index.ts";
// @ts-expect-error -- a plain ESM development script without type declarations
import { buildPresence, isJudgedFile, recognisedBy } from "../../scripts/presence-import.mjs";
import { tempDir, writeTree } from "../harness/tree.ts";
import { sampleUrl } from "../harness/urls.ts";

const SRC = path.resolve(import.meta.dirname, "../../src");

const NPM_NAME = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*(?:\/[A-Za-z0-9._~-]+)*$/;
const packageOf = (spec: string): string => (spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : (spec.split("/")[0] ?? spec));
const globRe = (glob: string): RegExp => new RegExp(`^${glob.split("*").map((p) => p.replace(/[.+?^${}()|[\]\\/]/g, "\\$&")).join(".*")}$`, "i");

function call(c: PresenceEntry["calls"][number]): string {
  return `${c.path.join(".")}(${c.firstArg === null ? "" : `'${c.firstArg}'`});`;
}

/** One tree that holds every item of every product of the list. */
function everythingTree(list: readonly PresenceEntry[]): Record<string, string> {
  const deps: Record<string, string> = {};
  const code: string[] = [];
  const scripts: string[] = [];
  list.forEach((e, i) => {
    for (const p of e.packages) deps[p] = "1.0.0";
    for (const s of e.imports) code.push(`import ${JSON.stringify(s)};`);
    e.exports.forEach((x, j) => code.push(`import { ${x.name} as used${i}x${j} } from ${JSON.stringify(x.specs[0])};`, `used${i}x${j}();`));
    for (const g of e.scripts) scripts.push(`    <script async src="${sampleUrl(g)}"></script>`);
    for (const c of e.calls) code.push(call(c));
  });
  return {
    "package.json": `${JSON.stringify({ name: "app", private: true, dependencies: deps }, null, 2)}\n`,
    "src/index.js": `${code.join("\n")}\n`,
    "index.html": `<!doctype html>\n<html>\n  <head>\n${scripts.join("\n")}\n  </head>\n</html>\n`,
  };
}

describe("presence list", () => {
  const list = loadPresenceList();
  const kb = loadKnowledgeBase();

  it("names a judged vendor only with forms its judged file does not read, and every product has a name and something code can show", () => {
    const judged = new Map(kb.vendors.filter((v) => isJudgedFile(v)).map((v) => [v.vendor as string, v]));
    for (const e of list) {
      const file = judged.get(e.vendor);
      if (file !== undefined) {
        const reads = recognisedBy(file);
        for (const p of e.packages) expect(reads.package(p), `${e.vendor} package ${p}`).toBe(false);
        for (const p of e.imports) expect(reads.import(p) || reads.package(p), `${e.vendor} import ${p}`).toBe(false);
        for (const g of e.scripts) expect(reads.script(g), `${e.vendor} script ${g}`).toBe(false);
        for (const c of e.calls) expect(reads.call(c), `${e.vendor} call ${c.path.join(".")}`).toBe(false);
        for (const x of e.exports) expect(x.specs.every((sp) => reads.package(sp)), `${e.vendor} export ${x.name}`).toBe(true);
      }
      expect(e.name.length, e.vendor).toBeGreaterThan(0);
      expect(e.packages.length + e.imports.length + e.exports.length + e.scripts.length + e.calls.length, e.vendor).toBeGreaterThan(0);
    }
  });

  it("leaves no bundled vendor silent: each is judged by a rule fixture or on the presence list (a judged one also for the forms its file does not read)", () => {
    const root = path.resolve(import.meta.dirname, "../fixtures");
    const fixtureJudged = new Set<string>();
    for (const group of readdirSync(root)) {
      if (!/^[A-Z]{2}-\d{3}$/.test(group)) continue;
      for (const subject of readdirSync(path.join(root, group))) {
        const dir = path.join(root, group, subject);
        if (readdirSync(dir).some((f) => f.startsWith("hit-"))) fixtureJudged.add(subject);
      }
    }
    const present = new Set(list.map((e) => e.vendor));
    const rows = kb.vendors.map((v) => `${v.vendor}: ${fixtureJudged.has(v.vendor) ? "judged by a fixture" : ""}${fixtureJudged.has(v.vendor) && present.has(v.vendor) ? " and " : ""}${present.has(v.vendor) ? "on the presence list" : ""}${!fixtureJudged.has(v.vendor) && !present.has(v.vendor) ? "silent" : ""}`);
    expect(rows.filter((r) => r.endsWith("silent"))).toEqual([]);
    // A file the scan can judge has a rule fixture; one it cannot is shown as present.
    for (const v of kb.vendors) expect(isJudgedFile(v), v.vendor).toBe(fixtureJudged.has(v.vendor));
  });

  it("is read by no rule (a presence entry can never produce a finding)", () => {
    const files = readdirSync(path.join(SRC, "rules")).filter((f) => f.endsWith(".ts"));
    for (const f of files) {
      const text = readFileSync(path.join(SRC, "rules", f), "utf8");
      expect(/presence\/presence|kb\/presence|loadPresenceList|findPresentVendors|presentVendors/.test(text), f).toBe(false);
    }
  });

  it("gives no finding for any product of the list, all of them in one tree, and shows every one of them as present and not judged", () => {
    const root = tempDir("presence-all");
    writeTree(root, everythingTree(list));
    const report = runScan({ target: root, config: defaultConfig(), experimental: true }, RULES);
    expect(report.findings).toEqual([]);
    // A product whose listed form imports a package a judged init shape reads is the judged vendor,
    // used with no setup call found (and nothing judged from it).
    expect(report.vendors.filter((v) => v.judged && (v.usedWithoutInit ?? []).length === 0).map((v) => v.vendor)).toEqual([]);
    // A setup's name from a package the judged file reads (FlagsmithProvider, GrowthBookClient), and a
    // name another product uses from a Google tag package.
    expect(report.vendors.filter((v) => v.judged).map((v) => v.vendor)).toEqual(["flagsmith", "google-tag", "growthbook"]);
    expect(report.vendors.map((v) => v.vendor)).toEqual([...new Set([...list.map((e) => e.vendor), "google-tag"])].sort());
    for (const v of report.vendors) if (!v.judged) expect(v.evidence.length, v.vendor).toBeGreaterThan(0);
  });

  it("puts judged and present vendors in one list sorted by id, and the judged output is the same as without the list", () => {
    const root = tempDir("presence-mixed");
    writeTree(root, {
      "package.json": `${JSON.stringify({ name: "app", private: true, dependencies: { "@sentry/browser": "8.0.0", "crisp-sdk-web": "1.0.0" } }, null, 2)}\n`,
      "src/index.js": `import * as Sentry from "@sentry/browser";\nSentry.init({ dsn: "https://0123456789abcdef0123456789abcdef@o1.ingest.sentry.io/1" });\nineum('key', 'a');\n`,
    });
    const run = runInventory({ target: root, config: defaultConfig(), experimental: false });
    expect(run.report.vendors.map((v) => `${v.vendor}:${v.judged}`)).toEqual(["crisp:false", "instana:false", "sentry:true"]);
    const present = run.report.vendors.filter((v) => !v.judged);
    expect(present.map((v) => (v.judged ? [] : v.evidence.map((e) => `${e.kind} ${e.item} ${e.location.file}:${e.location.startLine}`)))).toEqual([
      ["dependency crisp-sdk-web package.json:6"],
      ["call ineum src/index.js:3", "call ineum('key') src/index.js:3"],
    ]);
  });

  it("places a dependency at its key in the dependency section, not at a keywords entry or the package's own name", () => {
    const root = tempDir("presence-dependency-key");
    const pkg = { name: "crisp-sdk-web", private: true, keywords: ["crisp-sdk-web", "chat"], description: "crisp-sdk-web", devDependencies: { "crisp-sdk-web": "1.0.0" } };
    writeTree(root, { "package.json": `${JSON.stringify(pkg, null, 2)}\n` });
    const run = runInventory({ target: root, config: defaultConfig(), experimental: false });
    const present = run.report.vendors.filter((v) => !v.judged);
    expect(present.map((v) => (v.judged ? [] : v.evidence.map((e) => `${e.kind} ${e.item} ${e.location.file}:${e.location.startLine}:${e.location.startColumn}`)))).toEqual([
      ["dependency crisp-sdk-web package.json:10:5"],
    ]);
  });

  it("reads the keys of a JSON text by the section they are under", async () => {
    const { sectionKeyOffsets } = await import("../../src/presence/presence.ts");
    const text = '{"name":"a","keywords":["b"],"x":{"y":{"b":1}},"dependencies":{"q\\"r":"1","b":"2","b":"3"}}';
    const deps = sectionKeyOffsets(text).get("dependencies");
    expect(deps?.get("b")).toBe(text.indexOf('"b":"2"'));
    expect(deps?.get('q"r')).toBe(text.indexOf('"q\\"r"'));
    expect(sectionKeyOffsets(text).get("x")?.has("b")).toBe(false);
  });

  it("lists the products in the SARIF summary and the terminal, never as results", () => {
    const root = tempDir("presence-outputs");
    writeTree(root, { "package.json": `${JSON.stringify({ name: "app", private: true, dependencies: { "crisp-sdk-web": "1.0.0" } }, null, 2)}\n` });
    const report = runScan({ target: root, config: defaultConfig(), experimental: false });
    const sarif = JSON.parse(renderSarif(report, { rules: RULES, readBytes: () => null, baseline: false }));
    expect(sarif.runs[0].results).toEqual([]);
    expect(sarif.runs[0].properties.vendorsNotJudged).toEqual([{ id: "crisp", name: "Crisp" }]);
    const text = renderPrettyScan(report, { color: false, elapsedMs: null });
    expect(text).toContain("Also used, not judged in this version (1)");
    expect(text).toContain("Crisp  dependency crisp-sdk-web (package.json:5)");
  });

  it("shows the Node.js server agent of New Relic under its own name, never as the browser product", () => {
    const root = tempDir("presence-server-agent");
    writeTree(root, {
      "package.json": `${JSON.stringify({ name: "api", private: true, dependencies: { newrelic: "12.0.0" } }, null, 2)}\n`,
      "src/server.js": `const newrelic = require("newrelic");\nnewrelic.addCustomAttribute("a", 1);\n`,
    });
    const report = runScan({ target: root, config: defaultConfig(), experimental: false });
    expect(report.vendors.map((v) => v.vendor)).toEqual(["newrelic-node"]);
    const sarif = JSON.parse(renderSarif(report, { rules: RULES, readBytes: () => null, baseline: false }));
    expect(sarif.runs[0].properties.vendorsNotJudged).toEqual([{ id: "newrelic-node", name: "New Relic APM (Node.js agent)" }]);
    // The browser agent is judged (its judged file reads @newrelic/browser-agent); the server agent stays its own product.
    expect(list.find((e) => e.vendor === "newrelic-browser")?.packages ?? []).toEqual([]);
    expect(list.find((e) => e.vendor === "newrelic-node")?.packages).toEqual(["newrelic"]);
  });

  it("lists a judged vendor once, naming the forms its judged file does not read (JSON, terminal, SARIF)", () => {
    const root = tempDir("presence-also-judged");
    writeTree(root, {
      "package.json": `${JSON.stringify({ name: "app", private: true, dependencies: { "@newrelic/browser-agent": "1.320.0" } }, null, 2)}\n`,
      "src/main.js": `import { BrowserAgent } from "@newrelic/browser-agent/loaders/browser-agent";\nnew BrowserAgent({ init: { session_replay: { block_selector: \"img\" } }, info: {} });\n`,
      "public/legacy.html": `<script src="https://js-agent.newrelic.com/nr-loader-spa-1.300.0.min.js"></script>\n`,
    });
    const report = runScan({ target: root, config: defaultConfig(), experimental: false });
    expect(report.vendors.map((v) => `${v.vendor}:${v.judged}`)).toEqual(["newrelic-browser:true"]);
    const nr = report.vendors[0];
    expect(nr?.judged === true ? (nr.alsoUsedNotJudged ?? []).map((e) => `${e.kind} ${e.item} ${e.location.file}:${e.location.startLine}`) : null).toEqual(["script js-agent.newrelic.com/* public/legacy.html:1"]);
    const text = renderPrettyScan(report, { color: false, elapsedMs: null });
    expect(text).toContain("also used, not judged in this version: script js-agent.newrelic.com/ (public/legacy.html:1)");
    expect(text).not.toContain("Also used, not judged in this version (");
    const sarif = JSON.parse(renderSarif(report, { rules: RULES, readBytes: () => null, baseline: false }));
    expect(sarif.runs[0].properties.vendorsNotJudged).toBeUndefined();
    expect(sarif.runs[0].properties.vendorFormsNotJudged).toEqual([{ id: "newrelic-browser", name: "New Relic", forms: [{ kind: "script", item: "js-agent.newrelic.com/*" }] }]);
  });

  it("never gives one product another product's package, loader or global, over the whole list (judged setup forms included)", () => {
    const setup = loadJudgedSetupForms();
    const forms = [
      ...list.map((e) => ({ vendor: e.vendor, packages: [...e.packages, ...e.imports.map(packageOf)], scripts: e.scripts, roots: e.calls.map((c) => c.path[0] as string) })),
      ...setup.map((f) => ({ vendor: f.vendor, packages: f.packages, scripts: f.scripts, roots: f.calls.map((c) => c.path[0] as string) })),
    ];
    // Whose each package, loader pattern and global is: every judged file's packages, init shapes' import
    // paths, script-src patterns and set-up globals, and every product's forms.
    const packageOwners = new Map<string, Set<string>>();
    const rootOwners = new Map<string, Set<string>>();
    const own = (m: Map<string, Set<string>>, k: string, vendor: string): void => void m.set(k, new Set([...(m.get(k) ?? []), vendor]));
    // A loader known by an attribute it must carry (a script served from any host) is another product's
    // URL only if the scan would take that URL for it with the attribute written: asked of the scan itself.
    const loaders: { vendor: string; re: RegExp; glob: string; attributes?: readonly string[] }[] = [];
    for (const v of kb.vendors) {
      for (const n of [...v.packages.map((p) => p.name), ...v.initShapes.flatMap((sh) => sh.importFrom)]) if (NPM_NAME.test(n)) own(packageOwners, packageOf(n), v.vendor);
      for (const sh of v.initShapes) {
        const m = sh.match;
        if (m?.kind === "script-src") for (const u of m.urlPatterns) loaders.push({ vendor: v.vendor, re: globRe(normaliseUrl(u)), glob: u, ...(m.attributes !== undefined ? { attributes: m.attributes } : {}) });
        if ((m?.kind === "call" || m?.kind === "new") && m.alongside !== true) for (const g of m.globalPaths) if (g[0] !== undefined) own(rootOwners, g[0], v.vendor);
      }
    }
    for (const f of forms) {
      for (const p of f.packages) own(packageOwners, p, f.vendor);
      for (const r of f.roots) own(rootOwners, r, f.vendor);
      for (const g of f.scripts) loaders.push({ vendor: f.vendor, re: globRe(g), glob: g });
    }
    // A package the overlay moved, with its reason, from the product whose draft lists it is the moved-to product's.
    const overlay = JSON.parse(readFileSync(path.resolve(import.meta.dirname, "../../kb/presence/overlay.json"), "utf8")) as { move?: { vendor: string; item: string; to: string }[] };
    const moved = new Set((overlay.move ?? []).map((m) => `${m.to}\0${m.item}\0${m.vendor}`));
    const bad: string[] = [];
    for (const f of forms) {
      for (const p of f.packages) for (const o of packageOwners.get(p) ?? []) if (o !== f.vendor && !moved.has(`${f.vendor}\0package ${p}\0${o}`)) bad.push(`${f.vendor}: package ${p} is ${o}'s`);
      for (const r of f.roots) for (const o of rootOwners.get(r) ?? []) if (o !== f.vendor) bad.push(`${f.vendor}: global ${r} is ${o}'s`);
      for (const g of f.scripts) {
        const url = normaliseUrl(sampleUrl(g));
        for (const l of loaders) {
          if (l.vendor === f.vendor) continue;
          const claims = l.attributes !== undefined ? scriptSrcVendors(kb, sampleUrl(g), l.attributes).includes(l.vendor as VendorId) : l.re.test(url);
          if (claims || globRe(g).test(l.glob)) bad.push(`${f.vendor}: script ${g} is ${l.vendor}'s (${l.glob})`);
        }
      }
    }
    // A judged vendor's package is one its own file lists (an import path of another product's package,
    // `openai` beside a proxy, never is).
    const judgedPackages = new Map(kb.vendors.map((v) => [v.vendor as string, new Set(v.packages.map((p) => p.name))]));
    for (const f of forms) for (const p of f.packages) if (judgedPackages.has(f.vendor) && !judgedPackages.get(f.vendor)?.has(p)) bad.push(`${f.vendor}: package ${p} is not one its file lists`);
    expect([...new Set(bad)].sort()).toEqual([]);
  });

  it("never lists as not judged the push of a queue a judged vendor's commands read (CK9a R1)", () => {
    const kb = loadKnowledgeBase();
    const entries = new Map(loadPresenceList().map((e) => [e.vendor, e]));
    const bad: string[] = [];
    let queues = 0;
    for (const v of kb.vendors) {
      for (const c of v.commands ?? []) {
        if (c.queue === undefined || c.queue.path.length === 0) continue;
        queues++;
        const push = [...c.queue.path, "push"].join(".");
        if ((entries.get(v.vendor)?.calls ?? []).some((x) => x.path.join(".") === push)) bad.push(`${v.vendor}: ${push}`);
      }
    }
    expect(queues).toBeGreaterThan(0);
    expect([...new Set(bad)].sort()).toEqual([]);
  });

  it("names no global of two letters or fewer as any call on it, judged setup forms included (Emscripten's FS is not FullStory's)", () => {
    const bare = [...loadPresenceList().flatMap((e) => e.calls.map((c) => ({ vendor: e.vendor, ...c }))), ...loadJudgedSetupForms().flatMap((f) => f.calls.map((c) => ({ vendor: f.vendor, ...c })))]
      .filter((c) => (c.path[0] ?? "").length <= 2 && c.path.length === 1 && c.firstArg === null)
      .map((c) => `${c.vendor}: ${c.path.join(".")}`);
    expect(bare).toEqual([]);
  });

  it("lists a judged vendor used only through its own setup's forms as used with no setup call found, never as also used and never with a finding at code", () => {
    const setup = loadJudgedSetupForms();
    expect(setup.length).toBeGreaterThan(0);
    const kb = loadKnowledgeBase();
    // A form that is the vendor's own init path (`ym.init`, the path its tag's `ym(id, "init")` is read
    // as) is a setup call once its file is read: every file the presence reading names is read by the
    // readers too (CK9a B3), so such a form is left out here.
    const initPaths = new Map(kb.vendors.map((v) => [v.vendor as string, new Set(v.initShapes.flatMap((s) => (s.match?.kind === "call" || s.match?.kind === "new" ? s.match.globalPaths.map((g) => g.filter((x) => !["window", "globalThis", "self"].includes(x)).join(".")) : [])))]));
    for (const f of setup) {
      const root = tempDir(`presence-setup-${f.vendor}`);
      const code: string[] = [];
      for (const c of f.calls) {
        const callee = c.path.join(".");
        if (initPaths.get(f.vendor)?.has(callee) === true) continue;
        // The command form of an init path (`ym(counterId, "init")` for `ym.init`) is that init.
        if (c.firstArg !== null && initPaths.get(f.vendor)?.has(`${callee}.${c.firstArg}`) === true) continue;
        // A tag manager's data call on the global, carrying an email address, with no package, import or loader.
        if (c.firstArg !== null) code.push(`${callee}(${[...Array.from({ length: c.at ?? 0 }, () => "1"), JSON.stringify(c.firstArg)].join(", ")}, { email: "someone@example.com" });`);
        else code.push(`${callee}("set", "userData", { em: "someone@example.com" });`, `${callee}.identify({ email: "someone@example.com" });`);
      }
      writeTree(root, {
        "package.json": `${JSON.stringify({ name: "app", private: true, dependencies: Object.fromEntries(f.packages.map((p) => [p, "1.0.0"])) }, null, 2)}\n`,
        "src/track.js": `${code.join("\n")}\n`,
        "index.html": `<!doctype html>\n<html>\n  <head>\n${f.scripts.map((g) => `    <script async src="${sampleUrl(g)}"></script>`).join("\n")}\n  </head>\n</html>\n`,
      });
      const report = runScan({ target: root, config: defaultConfig(), experimental: true }, RULES);
      expect(report.vendors.map((v) => `${v.vendor}:${v.judged}`), f.vendor).toEqual([`${f.vendor}:true`]);
      const v = report.vendors[0];
      expect(v?.judged === true ? (v.usedWithoutInit ?? []).length : 0, f.vendor).toBeGreaterThan(0);
      expect(v?.judged === true ? (v.alsoUsedNotJudged ?? []) : null, f.vendor).toEqual([]);
      expect(report.findings.filter((x) => x.certainty === "code").map((x) => `${x.ruleId} ${x.location.file}:${x.location.startLine}`), f.vendor).toEqual([]);
    }
  });

  it("shows a judged setup's loader as also used only in a file with no setup of the vendor", () => {
    const root = tempDir("presence-loader-apart");
    const snippet = `<script>!function(f,b,e,v){f.fbq=function(){};}(window,document,"script","https://connect.facebook.net/en_US/fbevents.js");\nfbq("init", "123456789012345");</script>\n`;
    writeTree(root, {
      "index.html": snippet,
      "public/landing.html": `<script async src="https://connect.facebook.net/en_US/fbevents.js"></script>\n`,
    });
    const report = runInventory({ target: root, config: defaultConfig(), experimental: false }).report;
    const meta = report.vendors.find((v) => v.vendor === "meta-pixel");
    expect(meta?.judged === true ? (meta.alsoUsedNotJudged ?? []).map((e) => `${e.kind} ${e.location.file}`) : null).toEqual(["script public/landing.html"]);
  });

  it("reads a URL without its scheme, query or fragment", () => {
    expect(normaliseUrl("https://cdn.example.com/a.js?id=1#x")).toBe("cdn.example.com/a.js");
    expect(normaliseUrl("//cdn.example.com/a.js")).toBe("cdn.example.com/a.js");
  });
});

// ---------------------------------------------------------------------------------------------
// The presence import (scripts/presence-import.mjs), on synthetic drafts.

const enc = (o: unknown) => new TextEncoder().encode(JSON.stringify(o));
const SURVEY = ["# survey", "id\tproduct\tmarkers", "alpha\tAlpha\tcdn.alpha-cdn.com ; alpha('boot' ; BARE_NAME", "both\tBoth\tshared-cdn.com/x.js", "solo\tSolo\tsolo.example-cdn.com/s.js", ""].join("\n");

function draft(vendor: string, packages: string[], shapes: { shape: string; importFrom: string[] }[] = []) {
  return {
    file: `${vendor}.json`,
    bytes: enc({ vendor, checked: "2026-11-30", packages: packages.map((name) => ({ name, role: "entry" })), initShapes: shapes.map((s, i) => ({ id: `${vendor}-${i}`, configArgIndex: 0, ...s })), options: [] }),
  };
}

const judgedVendor = { vendor: "judged", packages: [{ name: "judged-sdk" }], initShapes: [{ importFrom: ["judged-sdk"], match: { kind: "call", exportPaths: [["init"]], globalPaths: [] } }] };

describe("presence import (synthetic drafts)", () => {
  const overlay = {
    products: {
      alpha: { name: "Alpha", survey: ["alpha"] },
      beta: { name: "Beta", survey: ["both"] },
      gamma: { name: "Gamma", survey: ["both"] },
      delta: { name: "Delta" },
      surveyonly: { name: "Survey Only", survey: ["solo"] },
    },
    drop: [],
  };
  const drafts = [
    draft("alpha", ["alpha-sdk", "judged-sdk"], [{ shape: "<script src=\"https://cdn.alpha-cdn.com/<id>/a.js\">; alpha('init', '<key>')", importFrom: [] }]),
    draft("beta", ["beta-sdk"]),
    draft("gamma", ["gamma-sdk"]),
    draft("delta", [], [{ shape: "judged.init|deltaIntegration({ ... })", importFrom: ["judged-sdk"] }]),
    draft("judged", ["judged-sdk"]),
  ];
  const run = () => buildPresence({ drafts, judged: [judgedVendor], surveyBytes: new TextEncoder().encode(SURVEY), overlay });

  it("drops a vendor that has a judged file, and a package a judged file lists", () => {
    const { list, log } = run();
    expect(list.vendors.map((v: PresenceEntry) => v.vendor)).toEqual(["alpha", "beta", "delta", "gamma", "surveyonly"]);
    expect(list.vendors[0].packages).toEqual(["alpha-sdk"]);
    expect(log.dropped).toContainEqual({ vendor: "alpha", item: "package judged-sdk", why: "a judged knowledge-base file lists it" });
  });

  it("derives script globs and calls from the draft and the survey, and drops what two products claim", () => {
    const { list, log } = run();
    const alpha = list.vendors[0];
    expect(alpha.scripts).toEqual(["*cdn.alpha-cdn.com*", "cdn.alpha-cdn.com/*/a.js"]);
    expect(alpha.calls).toEqual([{ path: ["alpha"], firstArg: "boot" }, { path: ["alpha"], firstArg: "init" }]);
    expect(list.vendors.find((v: PresenceEntry) => v.vendor === "beta").scripts).toEqual([]);
    expect(log.dropped.filter((d: { why: string }) => d.why.startsWith("claimed by 2 products")).map((d: { vendor: string }) => d.vendor)).toEqual(["beta", "gamma"]);
    expect(log.skipped).toContainEqual({ vendor: "alpha", what: "BARE_NAME", why: "a survey marker with no syntactic form (a bare name)" });
  });

  it("keeps the names used from a judged package, except the judged vendor's own initialisation", () => {
    const delta = run().list.vendors.find((v: PresenceEntry) => v.vendor === "delta");
    expect(delta.exports).toEqual([{ specs: ["judged-sdk"], name: "deltaIntegration" }]);
  });

  it("moves an item to the product it belongs to, with its reason, and refuses a move it cannot apply", () => {
    const withMove = { ...overlay, products: { ...overlay.products, server: { name: "Alpha Server" } }, move: [{ vendor: "alpha", item: "package alpha-sdk", to: "server", why: "the server agent" }] };
    const { list, log } = buildPresence({ drafts, judged: [judgedVendor], surveyBytes: new TextEncoder().encode(SURVEY), overlay: withMove });
    expect(list.vendors.find((v: PresenceEntry) => v.vendor === "alpha").packages).toEqual([]);
    expect(list.vendors.find((v: PresenceEntry) => v.vendor === "server")).toMatchObject({ name: "Alpha Server", packages: ["alpha-sdk"] });
    expect(log.moved).toEqual([{ vendor: "alpha", item: "package alpha-sdk", to: "server", why: "overlay: the server agent" }]);
    const bad = (move: object[]) => () => buildPresence({ drafts, judged: [judgedVendor], surveyBytes: new TextEncoder().encode(SURVEY), overlay: { ...withMove, move } });
    expect(bad([{ vendor: "alpha", item: "package nothing", to: "server", why: "x" }])).toThrow(/does not have/);
    expect(bad([...withMove.move, { vendor: "beta", item: "package beta-sdk", to: "nowhere", why: "x" }])).toThrow(/unknown target/);
    expect(bad([{ vendor: "alpha", item: "package alpha-sdk", to: "server", why: "" }])).toThrow(/no reason/);
    expect(bad([])).toThrow(/neither a draft, a survey row nor a moved item/);
  });

  it("lists a bundled file with no init shape the scan can find as present, from its own file", () => {
    const unmatched = { vendor: "silent", packages: [{ name: "silent-sdk" }], initShapes: [{ shape: "silent.start(id); <script src=\"https://cdn.silent-cdn.com/s.js\">", importFrom: [] }] };
    const withSilent = { ...overlay, products: { ...overlay.products, silent: { name: "Silent" } } };
    const { list, log } = buildPresence({ drafts, judged: [judgedVendor, unmatched], surveyBytes: new TextEncoder().encode(SURVEY), overlay: withSilent });
    expect(list.vendors.find((v: PresenceEntry) => v.vendor === "silent")).toEqual({
      vendor: "silent",
      name: "Silent",
      packages: ["silent-sdk"],
      imports: [],
      exports: [],
      scripts: ["cdn.silent-cdn.com/s.js"],
      calls: [{ path: ["silent", "start"], firstArg: null }],
    });
    expect(log.sources["silent"]).toEqual(["knowledge base (no init shape the scan can find)"]);
    expect(list.vendors.some((v: PresenceEntry) => v.vendor === "judged")).toBe(false);
    expect(() => buildPresence({ drafts, judged: [judgedVendor, unmatched], surveyBytes: new TextEncoder().encode(SURVEY), overlay })).toThrow(/no overlay entry/);
  });

  it("keeps, for a judged vendor the overlay names, only the forms its judged file does not read", () => {
    const read = {
      vendor: "read",
      packages: [{ name: "read-web" }, { name: "read-node" }],
      initShapes: [
        { id: "read-0", importFrom: ["read-web"], match: { kind: "new", exportPaths: [["Agent"]], globalPaths: [["ReadAgent", "start"]] } },
        { id: "read-1", importFrom: ["read-web/loaders/micro"] },
        { id: "read-2", importFrom: ["https://cdn.read-cdn.com/v1/read.min.js"], match: { kind: "script-src", urlPatterns: ["https://cdn.read-cdn.com/v*/read.min.js"] } },
        { id: "read-3", importFrom: ["https://cdn.read-cdn.com/loader.js"] },
      ],
    };
    const readDraft = draft("read", ["read-web", "read-node"], [
      { shape: "new Agent({ init })", importFrom: ["read-web"] },
      { shape: "new MicroAgent({ init })", importFrom: ["read-web/loaders/micro"] },
      { shape: "<script src=\"https://cdn.read-cdn.com/v1/read.min.js\">", importFrom: ["https://cdn.read-cdn.com/v1/read.min.js"] },
      { shape: "ReadAgent.start({ ... }); ReadAgent.identify('u')", importFrom: ["https://cdn.read-cdn.com/loader.js"] },
    ]);
    const quiet = { vendor: "quiet", packages: [{ name: "quiet-sdk" }], initShapes: [{ id: "quiet-0", importFrom: ["quiet-sdk"], match: { kind: "call", exportPaths: [["init"]], globalPaths: [] } }] };
    const { list, log } = buildPresence({
      drafts: [],
      judgedDrafts: [readDraft, draft("quiet", ["quiet-sdk", "quiet-node"])],
      judged: [read, quiet],
      surveyBytes: new TextEncoder().encode(SURVEY),
      overlay: { products: { read: { name: "Read" } }, drop: [] },
    });
    // "quiet" is judged and the overlay does not name it: no entry, as before.
    expect(list.vendors.map((v: PresenceEntry) => v.vendor)).toEqual(["read"]);
    expect(list.vendors[0]).toEqual({
      vendor: "read",
      name: "Read",
      packages: ["read-node"],
      imports: [],
      exports: [{ specs: ["read-web/loaders/micro"], name: "MicroAgent" }],
      scripts: [],
      calls: [],
    });
    expect(log.dropped).toContainEqual({ vendor: "read", item: "package read-web", why: "its judged knowledge-base file reads it" });
    // The loader whose setup call (ReadAgent.start) the judged file reads, and any call on that global,
    // are the judged setup's own forms: shown only when no setup call is found.
    expect(list.judgedSetupForms).toEqual([{ vendor: "read", packages: [], scripts: ["cdn.read-cdn.com/loader.js"], calls: [{ path: ["ReadAgent"], firstArg: null }] }]);
  });

  it("keeps an item the overlay moves to another product when a judged file only lists it, and drops one a judged file reads", () => {
    const read = { vendor: "read", packages: [{ name: "read-web" }, { name: "read-node" }], initShapes: [{ id: "read-0", importFrom: ["read-web"], match: { kind: "new", exportPaths: [["Agent"]], globalPaths: [] } }] };
    const readDraft = draft("read", ["read-web", "read-node"], [{ shape: "new Agent({ init })", importFrom: ["read-web"] }]);
    const move = [
      { vendor: "read", item: "package read-node", to: "server", why: "the server agent" },
      { vendor: "read", item: "package read-web", to: "server", why: "a wrong move" },
    ];
    const { list, log } = buildPresence({ drafts: [], judgedDrafts: [readDraft], judged: [read], surveyBytes: new TextEncoder().encode(SURVEY), overlay: { products: { read: { name: "Read" }, server: { name: "Read Server" } }, drop: [], move } });
    expect(list.vendors.map((v: PresenceEntry) => `${v.vendor}:${v.packages.join(",")}`)).toEqual(["server:read-node"]);
    expect(log.dropped).toContainEqual({ vendor: "server", item: "package read-web", why: "a judged knowledge-base file lists it" });
  });

  it("takes only a vendor's own packages: never an import path of another product's package, and for a judged vendor never a package another product's file lists", () => {
    const proxy = {
      vendor: "proxy",
      packages: [{ name: "proxy-sdk" }, { name: "shared-node" }],
      initShapes: [
        { id: "proxy-0", importFrom: ["proxy-sdk"], match: { kind: "new", exportPaths: [["ProxyClient"]], globalPaths: [] } },
        { id: "proxy-1", importFrom: ["other-ai"] },
      ],
    };
    const partner = { vendor: "partner", packages: [{ name: "shared-node" }], initShapes: [{ id: "partner-0", importFrom: ["partner-sdk"], match: { kind: "call", exportPaths: [["init"]], globalPaths: [] } }] };
    const proxyDraft = draft("proxy", ["proxy-sdk", "shared-node", "proxy-extra"], [
      { shape: "new ProxyClient({ key })", importFrom: ["proxy-sdk"] },
      { shape: "new OtherAI({ baseURL: \"https://gw.proxy-host.com\" })", importFrom: ["other-ai"] },
    ]);
    const { list, log } = buildPresence({ drafts: [], judgedDrafts: [proxyDraft], judged: [proxy, partner], surveyBytes: new TextEncoder().encode(SURVEY), overlay: { products: { proxy: { name: "Proxy" } }, drop: [] } });
    expect(list.vendors).toEqual([{ vendor: "proxy", name: "Proxy", packages: ["proxy-extra"], imports: [], exports: [], scripts: [], calls: [] }]);
    expect(log.skipped).toContainEqual({ vendor: "proxy", what: "other-ai", why: "another product's package (the draft does not list it)" });
    expect(log.dropped).toContainEqual({ vendor: "proxy", item: "package shared-node", why: "another product's file lists it (partner)" });
  });

  it("keeps a setup's name used from a package its judged file reads, never a plain call on it or a data call's name", () => {
    const read = {
      vendor: "read",
      packages: [{ name: "read-web" }],
      initShapes: [{ id: "read-0", importFrom: ["read-web"], match: { kind: "call", exportPaths: [["init"]], globalPaths: [] } }],
      dataCalls: [{ method: "ReadSession" }],
    };
    const readDraft = draft("read", ["read-web"], [
      { shape: "init({ key })", importFrom: ["read-web"] },
      { shape: "<ReadProvider client={client}>", importFrom: ["read-web/react"] },
      { shape: "new ReadClient({ key })", importFrom: ["read-web"] },
      { shape: "read.identify(id)", importFrom: ["read-web"] },
      { shape: "new ReadSession({ user })", importFrom: ["read-web"] },
    ]);
    const { list, log } = buildPresence({ drafts: [], judgedDrafts: [readDraft], judged: [read], surveyBytes: new TextEncoder().encode(SURVEY), overlay: { products: { read: { name: "Read" } }, drop: [] } });
    expect(list.vendors[0].exports).toEqual([
      { specs: ["read-web"], name: "ReadClient" },
      { specs: ["read-web/react"], name: "ReadProvider" },
    ]);
    expect(log.dropped).toContainEqual({ vendor: "read", item: "export identify of read-web", why: "a call on a package its judged file reads, not a setup" });
    expect(log.dropped).toContainEqual({ vendor: "read", item: "export ReadSession of read-web", why: "a data call its judged file reads" });
  });

  it("puts the judged setup's own loader and calls in judgedSetupForms, with what the overlay names; refuses a name it cannot apply", () => {
    const pix = { vendor: "pix", packages: [], initShapes: [{ id: "pix-0", importFrom: [], match: { kind: "call", exportPaths: [], globalPaths: [["pix", "init"]] } }] };
    const pixDraft = draft("pix", [], [
      { shape: "!function(w){...}(window, 'https://cdn.pix-cdn.com/p.js'); pix('init', '<id>')", importFrom: [] },
      { shape: "pix('track'|'consent', ...)", importFrom: [] },
      { shape: "<script src=\"https://cdn.pix-cdn.com/web/<id>.js\">", importFrom: [] },
    ]);
    const survey = new TextEncoder().encode([SURVEY.trimEnd(), "pix\tPix\tpix-cdn.com/other.js ; pix-cdn.com/p.js", ""].join("\n"));
    const named = { vendor: "pix", item: "script *pix-cdn.com/other.js*", why: "the loader the snippet writes" };
    const run = (ofJudgedSetup: object[]) => buildPresence({ drafts: [], judgedDrafts: [pixDraft], judged: [pix], surveyBytes: survey, overlay: { products: { pix: { name: "Pix", survey: ["pix"] } }, drop: [], ofJudgedSetup } });
    const { list, log } = run([named]);
    // The loader of an unread setup (the web script with no call) stays a form the judged file does not read.
    expect(list.vendors).toEqual([{ vendor: "pix", name: "Pix", packages: [], imports: [], exports: [], scripts: ["cdn.pix-cdn.com/web/*.js"], calls: [] }]);
    expect(list.judgedSetupForms).toEqual([{ vendor: "pix", packages: [], scripts: ["*pix-cdn.com/other.js*", "*pix-cdn.com/p.js*", "cdn.pix-cdn.com/p.js"], calls: [{ path: ["pix"], firstArg: null }] }]);
    // Each first-argument alternative is a call of its own (then covered by the call on the global).
    for (const arg of ["track", "consent", "init"]) expect(log.setup).toContainEqual({ vendor: "pix", item: `call pix('${arg}')`, why: "a call on a global its judged file's setup defines" });
    expect(() => run([{ ...named, item: "script *pix-cdn.com/none.js*" }])).toThrow(/does not have/);
    expect(() => run([{ ...named, why: "" }])).toThrow(/no reason/);
    expect(() => run([{ ...named, vendor: "alpha" }])).toThrow(/not a judged vendor the overlay names/);
  });

  it("names a global of two letters or fewer only in the vendor's own call shapes, never as any call on it", () => {
    // `zq` is a command function (its command row) with methods (its globalApi row) and a data call; a
    // call on `zq` that is none of these (another library's `zq.mkdir('log')`) shows nothing.
    const zq = {
      vendor: "zq",
      packages: [],
      initShapes: [{ id: "zq-0", importFrom: [], match: { kind: "assign", globalPaths: [["_zq_org"]] } }],
      commands: [{ global: ["zq"], args: ["setUser"] }, { global: ["zq"], args: ["queued"], queue: { path: ["zq", "q"], elements: "array" } }],
      dataCalls: [
        { method: "setUser", global: ["zq"], carries: "user-id", argIndex: 1, property: [], status: "verified-code", evidence: [] },
        { method: "identify", global: ["zq"], carries: "user-id", argIndex: 0, property: [], status: "verified-code", evidence: [] },
      ],
      globalApi: [
        { global: ["zq"], commands: ["track", "log"], methods: ["event"], status: "verified-code", evidence: [] },
        { global: ["zz"], methods: ["guess"], status: "unverified", evidence: [] },
      ],
    };
    const zqDraft = draft("zq", [], [{ shape: "window['_zq_org'] = '<org>'; zq('track', {...})", importFrom: [] }]);
    const { list, log } = buildPresence({ drafts: [], judgedDrafts: [zqDraft], judged: [zq], surveyBytes: new TextEncoder().encode(SURVEY), overlay: { products: { zq: { name: "Zq" } }, drop: [] } });
    const calls = list.judgedSetupForms.find((f: { vendor: string }) => f.vendor === "zq")?.calls;
    expect(calls).toEqual([
      { path: ["zq", "event"], firstArg: null },
      { path: ["zq", "identify"], firstArg: null },
      { path: ["zq"], firstArg: "log" },
      { path: ["zq"], firstArg: "setUser" },
      { path: ["zq"], firstArg: "track" },
    ]);
    expect(log.setup.map((x: { item: string }) => x.item)).not.toContain("call zq");
    // An unverified row names no global and no shape.
    expect(JSON.stringify(list)).not.toContain('"zz"');
  });

  it("refuses a product with no display name, and gives the same bytes twice", () => {
    expect(() => buildPresence({ drafts: [draft("nameless", ["x-sdk"])], judged: [], surveyBytes: new TextEncoder().encode(SURVEY), overlay: { products: {} } })).toThrow(/no overlay entry/);
    expect(run().out).toBe(run().out);
  });
});
