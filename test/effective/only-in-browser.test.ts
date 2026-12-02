// KbOption.onlyInBrowser (ER-006): an option that acts only when the init runs in the
// browser (a universal package's network body options do nothing in its server build). Where the
// scan places the init: a script, snippet or loader delivery and an HTML page run in the browser; a
// package import runs where the framework rows place its file (a client-side entry or client init file:
// browser; only server init files or server-side entries: server); anywhere else it is unplaced. The
// bundled knowledge base marks no New Relic option, so the mark is injected on its payload option.

import { rmSync } from "node:fs";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { defaultConfig } from "../../src/config/config.ts";
import { loadKnowledgeBase } from "../../src/kb/load.ts";
import { runInventory, runScan } from "../../src/pipeline.ts";
import type { KbOption } from "../../src/types.ts";
import { tempDir, writeTree } from "../harness/tree.ts";

const kb = loadKnowledgeBase();
const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const PAYLOADS = "nr.ajax.capture_payloads";
function payloads(): KbOption {
  const o = kb.vendors.find((v) => v.vendor === "newrelic-browser")?.options.find((x) => x.id === PAYLOADS);
  if (o === undefined) throw new Error(PAYLOADS);
  return o;
}

/** Marks the option browser-only (and, with `defaultRisky`, its default 'none' risky) for each test of the block. */
function mark(defaultRisky = false): void {
  let saved: Partial<KbOption> = {};
  beforeEach(() => {
    const o = payloads();
    saved = { onlyInBrowser: o.onlyInBrowser, risky: o.risky };
    o.onlyInBrowser = true;
    if (defaultRisky) o.risky = [...(o.risky ?? []), { op: "equals", value: "none" }];
  });
  afterEach(() => {
    const o = payloads();
    if (saved.onlyInBrowser === undefined) delete o.onlyInBrowser;
    else o.onlyInBrowser = saved.onlyInBrowser;
    o.risky = saved.risky as KbOption["risky"];
  });
}

const NR = "@newrelic/browser-agent";
const lock = (deps: Record<string, string>) =>
  JSON.stringify({ name: "app", lockfileVersion: 3, packages: { "": { name: "app", dependencies: deps }, ...Object.fromEntries(Object.entries(deps).map(([n, v]) => [`node_modules/${n}`, { version: v }])) } });
const pkg = (deps: Record<string, string>, extra: Record<string, unknown> = {}) => JSON.stringify({ name: "app", version: "1.0.0", ...extra, dependencies: deps });
const init = (payload: string | null) =>
  `import { BrowserAgent } from "${NR}/loaders/browser-agent";\nnew BrowserAgent({ init: { session_replay: { block_selector: "img" }${payload === null ? "" : `, ajax: { capture_payloads: "${payload}" }`} }, info: { applicationID: "1", beacon: "bam.nr-data.net" } });\n`;

/** A package entry (main) only: no framework row places the file. */
const plain = (payload: string | null) => {
  const deps = { [NR]: "1.324.1" };
  return { "package.json": pkg(deps, { main: "src/monitor.ts" }), "package-lock.json": lock(deps), "src/monitor.ts": init(payload) };
};
/** A Vite page: index.html loads src/main.ts, which imports the init's module (a client-side entry). */
const vite = (payload: string | null) => {
  const deps = { [NR]: "1.324.1", vite: "6.0.0" };
  return {
    "package.json": pkg(deps),
    "package-lock.json": lock(deps),
    "index.html": `<!doctype html>\n<html>\n  <body>\n    <script type="module" src="/src/main.ts"></script>\n  </body>\n</html>\n`,
    "src/main.ts": `import "./monitor";\n`,
    "src/monitor.ts": init(payload),
  };
};
/** A Next.js server init file (instrumentation.ts) that imports the init's module: server only. */
const nextServer = (payload: string | null) => {
  const deps = { [NR]: "1.324.1", next: "15.3.0" };
  return {
    "package.json": pkg(deps),
    "package-lock.json": lock(deps),
    "instrumentation.ts": `import "./lib/monitor";\n\nexport async function register() {}\n`,
    "lib/monitor.ts": init(payload),
    "app/layout.tsx": `export default function RootLayout({ children }: { children: unknown }) {\n  return children;\n}\n`,
  };
};
/** The same init written in an HTML page. */
const page = (payload: string | null) => ({ "index.html": `<!doctype html>\n<html>\n  <body>\n    <script type="module">\n${init(payload)}    </script>\n  </body>\n</html>\n` });

function scan(files: Record<string, string>) {
  const root = tempDir("only-in-browser");
  dirs.push(root);
  writeTree(root, files);
  const report = runScan({ target: root, config: defaultConfig(), experimental: false });
  const run = runInventory({ target: root, config: defaultConfig(), experimental: false });
  const setting = run.report.inits.flatMap((i) => i.effective.filter((s) => s.concern === "network.bodies"))[0];
  const reasons = (setting?.provenance ?? []).flatMap((p) => (p.kind === "unresolved" ? [p.reason] : []));
  return { er006: report.findings.filter((f) => f.ruleId === "ER-006").map((f) => `${f.certainty} ${f.location.file}:${f.location.startLine}`), state: setting?.state, reasons };
}

const UNPLACED = "takes effect only when the init runs in the browser, which the scan cannot tell for this one";
const SERVER = "takes effect only when the init runs in the browser, and this one runs on the server";

describe("without the mark, where the init runs changes nothing", () => {
  it("a written value is reported as before in each layout", () => {
    expect(scan(plain("all")).er006).toEqual(["sdk-default src/monitor.ts:2"]);
    expect(scan(vite("all")).er006).toEqual(["sdk-default src/monitor.ts:2"]);
    expect(scan(page("all")).er006).toEqual(["vendor-default index.html:6"]);
  });
});

describe("an option marked onlyInBrowser", () => {
  mark();

  it("keeps its certainty on an init in an HTML page and on one a client-side entry loads", () => {
    expect(scan(page("all"))).toMatchObject({ er006: ["vendor-default index.html:6"], state: "exposed" });
    const v = scan(vite("all"));
    expect(v.er006).toEqual(["sdk-default src/monitor.ts:2"]);
    expect(v.reasons).not.toContain(UNPLACED);
  });

  it("is at most unresolved, with the reason, on an init no framework row places", () => {
    const p = scan(plain("all"));
    expect(p.er006).toEqual(["unresolved src/monitor.ts:2"]);
    expect(p.reasons).toContain(UNPLACED);
  });

  it("keeps a value written for a server-side init, at most unresolved, with the reason", () => {
    const s = scan(nextServer("all"));
    expect(s.er006).toEqual(["unresolved lib/monitor.ts:2"]);
    expect(s.reasons).toContain(SERVER);
  });

  it("leaves a protecting value as it is", () => {
    expect(scan(plain("none"))).toMatchObject({ er006: [], state: "protected" });
    expect(scan(nextServer("none"))).toMatchObject({ er006: [], state: "protected" });
  });
});

describe("a risky default of an option marked onlyInBrowser", () => {
  mark(true);

  it("is not in play on a server-side init", () => {
    expect(scan(nextServer(null)).state).not.toBe("exposed");
  });

  it("exposes at most unresolved on an unplaced init and as before in the browser", () => {
    const p = scan(plain(null));
    expect(p.state).toBe("exposed");
    expect(p.reasons).toContain(UNPLACED);
    const v = scan(vite(null));
    expect(v.state).toBe("exposed");
    expect(v.reasons).not.toContain(UNPLACED);
  });
});
