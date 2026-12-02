// Whether a finding is reported is decided per file (the floor), how certain it is by
// the cross-file reading, which can only set certainty and add evidence. The invariant (every floor
// finding is reported with its value) is checked on every tree here, on every fixture, and on the
// trees that pin conditional reach (it never raises certainty) and the on-load rules (on-load evidence only,
// script types, example folders, the Loader Script,
// unreadable same-file calls, calls recognised by name).

import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { mergeFloor } from "../../src/floor/floor.ts";
import { conditionWording } from "../../src/facts/conditions.ts";
import { INVARIANT_ENV } from "../../src/name.ts";
import { CERTAINTY_ORDER, type ResolvedInit } from "../../src/types.ts";
import type { InventoryRun } from "../../src/pipeline.ts";
import { checkLayout, listFixtureTree, materialise } from "../harness/fixtures.ts";
import { FIXTURES_ROOT } from "../harness/paths.ts";
import { tempDir, writeTree } from "../harness/tree.ts";
import { assertFloorInvariant } from "./floor-check.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const DSN = "https://k@o1.ingest.example.test/1";
const SB = { "@sentry/browser": "10.78.0" };
const PH = { "posthog-js": "1.454.4" };
const PH_KEY = "phc_abcdefghijklmnopqrstuvwxyz0123456789ABCD";
const HIGH = new Set(["code", "sdk-default"]);
const rank = (c: string): number => CERTAINTY_ORDER.indexOf(c as (typeof CERTAINTY_ORDER)[number]);

const lock = (deps: Record<string, string>): string => {
  const packages: Record<string, unknown> = { "": { name: "app", dependencies: deps } };
  for (const [name, version] of Object.entries(deps)) packages[`node_modules/${name}`] = { version };
  return JSON.stringify({ name: "app", lockfileVersion: 3, requires: true, packages });
};

/** Scans a tree (with the invariant asserted) and returns the run. */
function scan(files: Record<string, string>, label: string): InventoryRun {
  const root = tempDir("floor-");
  dirs.push(root);
  writeTree(root, files);
  return assertFloorInvariant(root, label);
}

/** One app with package.json main src/main.js. */
function app(deps: Record<string, string>, files: Record<string, string>, label: string, pkg: Record<string, unknown> = { main: "src/main.js" }): InventoryRun {
  return scan({ "package.json": JSON.stringify({ name: "app", private: true, dependencies: deps, ...pkg }), "package-lock.json": lock(deps), ...files }, label);
}

/** "file concern" -> "state@certainty" for every setting not protected (what a rule reporting every setting would show). */
function shown(run: InventoryRun): Map<string, string> {
  const out = new Map<string, string>();
  for (const i of run.report.inits) for (const s of i.effective) if (s.state !== "protected") out.set(`${i.site.location.file} ${s.concern}`, `${s.state}@${s.certainty}`);
  return out;
}
const setting = (run: InventoryRun, file: string, concern: string): string | undefined => {
  const i = run.report.inits.find((x) => x.site.location.file === file);
  const s = i?.effective.find((x) => x.concern === concern);
  return s === undefined ? undefined : `${s.state}@${s.certainty}`;
};
const highAt = (run: InventoryRun, file: string, prefix = "replay."): string[] =>
  [...shown(run)].filter(([k, v]) => k.startsWith(`${file} ${prefix}`) && HIGH.has(v.split("@")[1] as string)).map(([k]) => k);

/** Nothing in `moved` is more certain than in `none`, and nothing new is high. */
function neverRaises(moved: InventoryRun, none: InventoryRun, label: string): void {
  const before = shown(none);
  for (const [k, v] of shown(moved)) {
    const b = before.get(k);
    const c = v.split("@")[1] as string;
    if (b === undefined) expect([label, k, HIGH.has(c)]).toEqual([label, k, false]);
    else expect([label, k, rank(c) >= rank(b.split("@")[1] as string)]).toEqual([label, k, true]);
  }
}

describe("the invariant holds on every fixture", () => {
  const { fixtures } = checkLayout(listFixtureTree(FIXTURES_ROOT));
  for (const f of fixtures) {
    it(f.rel, () => {
      const target = materialise(FIXTURES_ROOT, f);
      dirs.push(target);
      assertFloorInvariant(target, f.rel);
    });
  }
});

// Global (CDN and snippet) kinds of later call, on pages (NEW-I).
const CDN = `<script src="https://browser.sentry-cdn.com/10.27.0/bundle.tracing.replay.min.js" crossorigin="anonymous"></script>`;
const SNIPPET = `<script>!function (doc, ph) { if (ph.__SV) return; window.posthog = ph; ph._i = []; ph.__SV = 1; }(document, window.posthog || []);</script>`;
interface GlobalKind {
  method: string;
  loader: string;
  init: string;
  call: string;
  /** The concern the call supplies a risky value for, reported at the call's own site when not tied. */
  value: string;
  /** A call that only starts (no value of its own): its own site is listed; with the init the page differs. */
  presence?: true;
}
const GLOBAL_KINDS: readonly GlobalKind[] = [
  {
    method: "cdn getReplay.start",
    loader: CDN,
    init: `<script>Sentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 0, integrations: [Sentry.replayIntegration({ maskAllText: false })] });</script>`,
    call: `Sentry.getReplay().start();\n`,
    value: "replay.enabled",
  },
  { method: "cdn addIntegration", loader: CDN, init: `<script>Sentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 1 });</script>`, call: `Sentry.addIntegration(Sentry.replayIntegration({ maskAllText: false }));\n`, value: "replay.text" },
  {
    method: "snippet startSessionRecording",
    loader: SNIPPET,
    init: `<script>posthog.init("${PH_KEY}", { disable_session_recording: true, session_recording: { maskAllInputs: false } });</script>`,
    call: `posthog.startSessionRecording();\n`,
    value: "replay.enabled",
    presence: true,
  },
  { method: "snippet set_config", loader: SNIPPET, init: `<script>posthog.init("${PH_KEY}", {});</script>`, call: `posthog.set_config({ session_recording: { maskAllInputs: false } });\n`, value: "replay.inputs" },
];
const site = { "package.json": JSON.stringify({ name: "site", private: true }) };
const pageWith = (k: GlobalKind, scripts: string): string => `<!doctype html>${k.loader}\n${k.init}\n${scripts}\n`;

describe("property: global kinds on pages (NEW-I)", () => {
  for (const k of GLOBAL_KINDS) {
    describe(k.method, () => {
      const none = scan({ ...site, "index.html": pageWith(k, "") }, `${k.method} none`);
      it("the page that loads the call's script is one entry with the init: the call is evidence", () => {
        const linked = scan({ ...site, "index.html": pageWith(k, `<script src="./app.js"></script>`), "app.js": k.call }, `${k.method} linked`);
        if (k.presence !== true) expect(setting(linked, "index.html", k.value)?.startsWith("exposed@")).toBe(true);
        expect(shown(linked)).not.toEqual(shown(none));
      });
      it("inline on the same page: the call is evidence", () => {
        const inline = scan({ ...site, "index.html": pageWith(k, `<script>${k.call}</script>`) }, `${k.method} inline`);
        if (k.presence !== true) expect(setting(inline, "index.html", k.value)?.startsWith("exposed@")).toBe(true);
        expect(shown(inline)).not.toEqual(shown(none));
      });
      for (const [label, files] of [
        ["a docs page with its own loader that never loads the init", { "docs/index.html": `<!doctype html>${k.loader}\n<script src="./add.js"></script>\n`, "docs/add.js": k.call }],
        ["inline in a docs page that never loads the init", { "docs/index.html": `<!doctype html>${k.loader}\n<script>${k.call}</script>\n` }],
        ["a second page", { "admin.html": `<!doctype html>${k.loader}\n<script src="./admin.js"></script>\n`, "admin.js": k.call }],
        ["a script nothing loads", { "tools/rec.js": k.call }],
      ] as const) {
        it(`in ${label}: the value is reported where it is written, nothing is more certain`, () => {
          const moved = scan({ ...site, "index.html": pageWith(k, ""), ...files }, `${k.method} ${label}`);
          neverRaises(moved, none, label);
          const callFile = Object.keys(files).find((f) => f.endsWith(".js")) ?? "docs/index.html";
          // The call's own site (or the integration's site in its argument) shows the value.
          if (k.presence === true) expect([label, moved.report.inits.some((i) => i.site.location.file === callFile && i.site.untiedCall === true)]).toEqual([label, true]);
          else expect([label, setting(moved, callFile, k.value)?.startsWith("exposed@")]).toEqual([label, true]);
          expect(highAt(moved, callFile)).toEqual([]);
        });
      }
    });
  }
});

describe("a call is never tied to a site inside its own arguments", () => {
  it("a global replayIntegration(...) passed to addIntegration in app.js keeps its value (CDN page)", () => {
    const r = scan({ ...site, "index.html": pageWith(GLOBAL_KINDS[1] as GlobalKind, `<script src="./app.js"></script>`), "app.js": `Sentry.addIntegration(Sentry.replayIntegration({ maskAllText: false }));\n` }, "NEW-H");
    const init = r.report.inits.find((i) => i.site.location.file === "index.html") as ResolvedInit;
    expect(init.effective.find((s) => s.concern === "replay.text")?.state).toBe("exposed");
    expect(JSON.stringify(init.effective.find((s) => s.concern === "replay.text")?.provenance)).toContain("app.js");
    // The integration keeps its own shape (never read as the page's CDN bundle).
    expect(r.floor.find((i) => i.site.location.file === "app.js")?.site.shapeId).toBe("sentry-replay-integration");
  });
});

describe("an HTML page is one entry for all its scripts", () => {
  it("a page loading src/sentry.js (the init) and src/app.js (a start) ties the start to the init", () => {
    const S = `import * as Sentry from "@sentry/browser";\n`;
    const r = app(SB, {
      "index.html": `<!doctype html><script type="module" src="/src/sentry.js"></script><script type="module" src="/src/app.js"></script>\n`,
      "src/sentry.js": `${S}Sentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 0, integrations: [Sentry.replayIntegration()] });\n`,
      "src/app.js": `${S}Sentry.getReplay()?.start();\n`,
    }, "NEW-I", {});
    expect(setting(r, "src/sentry.js", "replay.enabled")).toBe("exposed@code");
  });
});

describe("a call in a file known not to run with the init neither raises nor lowers", () => {
  it("posthog.set_config(cfg) on a docs page that never loads the init leaves the init as without it", () => {
    const P = `import posthog from "posthog-js";\n`;
    const main = `${P}posthog.init("${PH_KEY}", {});\n`;
    const none = app(PH, { "src/main.js": main, "docs/index.html": `<!doctype html><script type="module" src="./cfg.js"></script>\n`, "docs/cfg.js": "export {};\n" }, "NEW-J none");
    const moved = app(PH, { "src/main.js": main, "docs/index.html": `<!doctype html><script type="module" src="./cfg.js"></script>\n`, "docs/cfg.js": `${P}import { cfg } from "./missing.js";\nposthog.set_config(cfg);\n` }, "NEW-J");
    const at = (r: InventoryRun): string[] => [...shown(r)].filter(([k]) => k.startsWith("src/main.js ")).map(([k, v]) => `${k} ${v}`);
    expect(at(moved)).toEqual(at(none));
    expect(setting(moved, "src/main.js", "autocapture.text")).toBe("exposed@dashboard");
  });
});

describe("reach reads imports from syntax trees", () => {
  const S = `import * as Sentry from "@sentry/browser";\n`;
  const init = `${S}Sentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 0, integrations: [Sentry.replayIntegration({ maskAllText: false })] });\n`;
  const debug = `${S}Sentry.getReplay()?.start();\nexport type DebugFlags = { on: boolean };\n`;
  for (const [label, main, more] of [
    ["a type-only import", `import type { DebugFlags } from "./debug";\nexport const f: DebugFlags | null = null;\n`, {}],
    ["an import of type specifiers only", `import { type DebugFlags } from "./debug";\nexport const f: DebugFlags | null = null;\n`, {}],
    ["a type-only re-export through a barrel", `import type { DebugFlags } from "./types";\nexport const f: DebugFlags | null = null;\n`, { "src/types.ts": `export type { DebugFlags } from "./debug";\n` }],
    ["a string that holds an import", `export const s = 'import("./debug")';\n`, {}],
  ] as const) {
    it(`${label} loads nothing: the start is not evidence`, () => {
      const r = app(SB, { "src/main.ts": `${init}${main}`, "src/debug.ts": debug, ...more }, `NEW-K ${label}`, { main: "src/main.ts" });
      expect(highAt(r, "src/main.ts")).toEqual([]);
      expect(setting(r, "src/debug.ts", "replay.enabled")).toBe("exposed@unresolved");
    });
  }
  it("a real import still loads the file (control; the entry imports the init's file first)", () => {
    const r = app(SB, { "src/index.ts": `import "./main";\nimport "./debug";\n`, "src/main.ts": init, "src/debug.ts": debug }, "NEW-K control", { main: "src/index.ts" });
    expect(setting(r, "src/main.ts", "replay.enabled")).toBe("exposed@code");
  });
});

describe("inits through import() and the lazy-load shape", () => {
  const ri = (ns: string): string => `${ns}init({ dsn: "${DSN}", replaysSessionSampleRate: 1, integrations: [${ns}replayIntegration({ maskAllText: false })] });\n`;
  for (const [label, main] of [
    ["import().then(ns => ns.init(...))", `import("@sentry/browser").then((Sentry) => {\n  ${ri("Sentry.")}});\n`],
    ["import().then(({ init, replayIntegration }) => init(...))", `import("@sentry/browser").then(({ init, replayIntegration }) => {\n  ${ri("")}});\n`],
    ["const ns = await import(...)", `const Sentry = await import("@sentry/browser");\n${ri("Sentry.")}`],
  ] as const) {
    it(`${label} is an init`, () => {
      const r = app(SB, { "src/main.js": main }, `NEW-L ${label}`);
      expect(r.report.inits.map((i) => `${i.site.shapeId} ${i.site.location.file}`)).toEqual(["sentry-init src/main.js"]);
      expect(setting(r, "src/main.js", "replay.text")).toBe("exposed@code");
    });
  }
  it("lazyLoadIntegration(...).then((r) => addIntegration(r({...}))) keeps the written value", () => {
    const S = `import * as Sentry from "@sentry/browser";\n`;
    const r = app(SB, { "src/main.js": `${S}Sentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 1 });\nSentry.lazyLoadIntegration("replayIntegration").then((replay) => Sentry.addIntegration(replay({ maskAllText: false })));\n` }, "NEW-L lazy");
    // The callback runs only when the integration has loaded: the value is
    // reported where it is written, never high.
    expect([...shown(r)].some(([k, v]) => k === "src/main.js replay.text" && v === "exposed@unresolved")).toBe(true);
    expect(r.report.inits.find((i) => i.site.shapeId === "sentry-replay-integration")?.effective.find((s) => s.concern === "replay.text")?.state).toBe("exposed");
    expect(highAt(r, "src/main.js").filter((k) => k.endsWith("replay.text"))).toEqual([]);
    const docs = app(SB, {
      "src/main.js": `${S}Sentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 1 });\n`,
      "docs/index.html": `<!doctype html><script type="module" src="./lazy.js"></script>\n`,
      "docs/lazy.js": `${S}Sentry.lazyLoadIntegration("replayIntegration").then((replay) => Sentry.addIntegration(replay({ maskAllText: false })));\n`,
    }, "NEW-L lazy docs");
    expect([...shown(docs)].some(([k, v]) => k.startsWith("docs/lazy.js replay.text") && v === "exposed@unresolved")).toBe(true);
  });
});

describe("decision 4: conditional reach never raises certainty", () => {
  const S = `import * as Sentry from "@sentry/browser";\n`;
  const init = `${S}Sentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 0, integrations: [Sentry.replayIntegration({ maskAllText: false })] });\n`;
  const none = app(SB, { "src/main.js": init }, "decision 4 none");
  for (const [label, files] of [
    ["a dev-only dynamic import", { "src/main.js": `${init}if (import.meta.env.DEV) import("./debug.js");\n`, "src/debug.js": `${S}Sentry.getReplay()?.start();\n` }],
    ["an unconditional dynamic import", { "src/main.js": `${init}import("./debug.js");\n`, "src/debug.js": `${S}Sentry.getReplay()?.start();\n` }],
    ["a require() under a condition", { "src/main.js": `${init}if (process.env.NODE_ENV !== "production") require("./debug.js");\n`, "src/debug.js": `${S}Sentry.getReplay()?.start();\n` }],
    ["a start under an environment switch in the init's own file", { "src/main.js": `${init}if (import.meta.env.DEV) Sentry.getReplay()?.start();\n` }],
    ["a start under a feature flag", { "src/main.js": `${init}import "./flags.js";\n`, "src/flags.js": `${S}export const go = (flags) => { if (flags.isFeatureEnabled("replay")) Sentry.getReplay()?.start(); };\n` }],
  ] as const) {
    it(`${label}: nothing is high, the start is reported at its own site`, () => {
      const r = app(SB, files, `decision 4 ${label}`);
      expect(highAt(r, "src/main.js").filter((k) => k.endsWith("replay.enabled"))).toEqual([]);
      neverRaises(r, none, label);
      expect([...shown(r)].some(([k, v]) => k.endsWith(" replay.enabled") && v === "exposed@unresolved")).toBe(true);
    });
  }
  it("a start in a click handler runs only when the handler runs: never high", () => {
    const r = app(SB, { "src/main.js": `${init}document.addEventListener("click", () => Sentry.getReplay()?.start());\n` }, "decision 4 handler");
    expect(highAt(r, "src/main.js").filter((k) => k.endsWith("replay.enabled"))).toEqual([]);
    expect([...shown(r)].some(([k, v]) => k === "src/main.js replay.enabled" && v === "exposed@unresolved")).toBe(true);
  });
  it("a start at the top level of the init's file counts (control)", () => {
    const r = app(SB, { "src/main.js": `${init}Sentry.getReplay()?.start();\n` }, "decision 4 top level");
    expect(setting(r, "src/main.js", "replay.enabled")).toBe("exposed@code");
  });
});

describe("start on a recorder instance imported into another file", () => {
  // Late.js holds no needle; it is read now as an importer of a module that imports the SDK and
  // exports, so the start is seen. It runs before the init (an import runs first), so it only
  // lowers: replay.enabled is no longer read as protected.
  it("is seen through the importer reading; replay.enabled is not read protected, never high", () => {
    const S = `import * as Sentry from "@sentry/browser";\n`;
    const r = app(SB, {
      "src/main.js": `${S}export const replay = Sentry.replayIntegration({ maskAllText: false });\nSentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 0, integrations: [replay] });\nimport "./late.js";\n`,
      "src/late.js": `import { replay } from "./main.js";\nreplay.start();\n`,
    }, "item 5");
    expect(setting(r, "src/main.js", "replay.enabled")).toBe("unknown@unresolved");
    expect(highAt(r, "src/main.js").filter((k) => k.endsWith("replay.enabled"))).toEqual([]);
  });
});

describe("the invariant check catches a lost floor finding", () => {
  it("a floor site the cross-file reading lost is kept, marked and recorded", () => {
    const r = app(SB, { "src/main.js": `import * as Sentry from "@sentry/browser";\nSentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 1, integrations: [Sentry.replayIntegration({ maskAllText: false })] });\n` }, "loss");
    const lost = mergeFloor(r.floor, [], () => ({ status: "unknown", entry: null, chain: [], reason: null }));
    expect(lost.losses.map((l) => `${l.siteId} ${l.reason}`)).toEqual(["sentry:src/main.js:2:1 site-lost"]);
    expect(lost.inits.map((i) => `${i.site.id} ${i.site.floorKept === true}`)).toEqual(["sentry:src/main.js:2:1 true"]);
    expect(lost.inits[0]?.effective.find((s) => s.concern === "replay.text")?.state).toBe("exposed");
    // A linked reading that turned the value protected: the floor's value is held, at most "unresolved", with the other reading as evidence.
    const linked = r.report.inits.map((i) => ({ ...i, effective: i.effective.map((s) => (s.concern === "replay.text" ? { ...s, state: "protected" as const } : s)) }));
    const held = mergeFloor(r.floor, linked, () => ({ status: "unknown", entry: null, chain: [], reason: null }));
    expect(held.losses).toEqual([]);
    const text = held.inits[0]?.effective.find((s) => s.concern === "replay.text");
    expect([text?.state, text?.certainty]).toEqual(["exposed", "unresolved"]);
    expect(JSON.stringify(text?.provenance)).toContain("the cross-file reading gives");
  });
  it("test mode is on in this suite (a loss makes the CLI exit 2: test/cli/exit-codes.test.ts)", () => {
    expect(process.env[INVARIANT_ENV]).toBe("strict");
  });
});

describe("a later call raises certainty only when it runs on load, unconditionally", () => {
  const S = `import * as Sentry from "@sentry/browser";\n`;
  const init = `${S}Sentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 0, integrations: [Sentry.replayIntegration({ maskAllText: false, maskAllInputs: false })] });\n`;
  const START = `Sentry.getReplay()?.start();`;
  const none = app(SB, { "src/main.js": init }, "decision 1 none");
  const conditional: readonly (readonly [string, Record<string, string>, string])[] = [
    ["an environment value read into a constant", { "src/main.js": `${init}const replayOn = import.meta.env.VITE_REPLAY === "1";\nif (replayOn) ${START}\n` }, "only when replayOn"],
    ["a ternary on a mode", { "src/main.js": `${init}const mode = import.meta.env.MODE;\nmode === "development" ? ${START.slice(0, -1)} : null;\n` }, 'only when mode === "development"'],
    ["a destructured environment value", { "src/main.js": `${init}const { NEXT_PUBLIC_REPLAY } = process.env;\nif (NEXT_PUBLIC_REPLAY) ${START}\n` }, "only when NEXT_PUBLIC_REPLAY"],
    ["a host name test", { "src/main.js": `${init}if (location.hostname === "localhost") ${START}\n` }, 'only when location.hostname === "localhost"'],
    ["a host name flag", { "src/main.js": `${init}const isLocalhost = location.hostname === "localhost";\nif (isLocalhost) ${START}\n` }, "only when isLocalhost"],
    ["a test runner global", { "src/main.js": `${init}if (window.Cypress) ${START}\n` }, "only when window.Cypress"],
    ["a switch case", { "src/main.js": `${init}switch (location.hostname) {\n  case "staging.example.test":\n    ${START}\n    break;\n}\n` }, 'only when location.hostname: case "staging.example.test"'],
    ["if (false)", { "src/main.js": `${init}if (false) ${START}\n` }, "only when false"],
    ["a logical operator", { "src/main.js": `${init}window.__rec && ${START}\n` }, "only when window.__rec"],
    ["an early exit before it", { "src/main.js": `${init}function boot() {\n  if (!window.__rec) return;\n  ${START}\n}\nboot();\n` }, "only when boot runs"],
    ["a loop", { "src/main.js": `${init}for (const page of window.__pages || []) ${START}\n` }, "only inside the loop"],
    ["a try block", { "src/main.js": `${init}try {\n  ${START}\n} catch {}\n` }, "only when nothing before it in the try block throws"],
    ["a catch clause", { "src/main.js": `${init}try {\n  window.__x();\n} catch (e) {\n  ${START}\n}\n` }, "only when an error is caught"],
    ["a function whose only call is under a switch", { "src/main.js": `${init}import { startReplay } from "./rec.js";\nif (import.meta.env.DEV) startReplay();\n`, "src/rec.js": `${S}export function startReplay() { ${START} }\n` }, "only when startReplay runs"],
    ["a function called at load", { "src/main.js": `${init}import { startReplay } from "./rec.js";\nstartReplay();\n`, "src/rec.js": `${S}export function startReplay() { ${START} }\n` }, "only when startReplay runs"],
    ["an immediately called function", { "src/main.js": `${init}(() => { ${START} })();\n` }, "only when anonymous runs"],
    ["a handler", { "src/main.js": `${init}document.addEventListener("click", () => ${START.slice(0, -1)});\n` }, "only when the function given to document.addEventListener runs"],
    ["a class field", { "src/main.js": `${init}export class Rec { r = Sentry.getReplay()?.start(); }\n` }, "only when r runs"],
  ];
  for (const [label, files, wording] of conditional) {
    it(`${label}: nothing is high, the start is reported at its own site with its condition`, () => {
      const r = app(SB, files, `decision 1 ${label}`);
      expect(highAt(r, "src/main.js")).toEqual([]);
      neverRaises(r, none, label);
      const own = r.report.inits.find((i) => i.site.untiedCall === true);
      expect([label, own?.effective.find((s) => s.concern === "replay.enabled")?.state, own?.effective.find((s) => s.concern === "replay.enabled")?.certainty]).toEqual([label, "exposed", "unresolved"]);
      expect([label, own?.site.conditions.map((c) => conditionWording(c)).join(" / ").includes(wording)]).toEqual([label, true]);
    });
  }
  for (const [label, files] of [
    ["at the top level of the init's file", { "src/main.js": `${init}${START}\n` }],
    [
      "at the top level of a file the entry imports after the init's file",
      { "package.json": JSON.stringify({ name: "app", private: true, dependencies: SB, main: "src/index.js" }), "src/index.js": `import "./main.js";\nimport "./late.js";\n`, "src/main.js": init, "src/late.js": `${S}${START}\n` },
    ],
    ["in the init's own function, after it", { "src/main.js": `${S}function setup() {\n  Sentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 0, integrations: [Sentry.replayIntegration({ maskAllText: false })] });\n  ${START}\n}\nsetup();\n` }],
    ["under the init's own condition", { "src/main.js": `${S}if (window.__on) {\n  Sentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 0, integrations: [Sentry.replayIntegration({ maskAllText: false })] });\n  ${START}\n}\n` }],
  ] as const) {
    it(`control: a start ${label} counts`, () => {
      const r = app(SB, files, `decision 1 control ${label}`);
      expect(setting(r, "src/main.js", "replay.enabled")).toBe("exposed@code");
    });
  }
  it("control: a start in the init's own `loaded` callback counts (the init's own call chain)", () => {
    const P = `import posthog from "posthog-js";\n`;
    const r = app(PH, { "src/main.js": `${P}posthog.init("${PH_KEY}", { disable_session_recording: true, session_recording: { maskAllInputs: false }, loaded: (ph) => { ph.startSessionRecording(); } });\n` }, "decision 1 loaded");
    expect(r.report.inits.find((i) => i.site.location.file === "src/main.js")?.site.laterCalls.map((l) => l.method)).toEqual(["startSessionRecording"]);
  });
  it("an early exit between the init and the call in the init's function: does not count", () => {
    const r = app(SB, { "src/main.js": `${S}function setup() {\n  Sentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 0, integrations: [Sentry.replayIntegration({ maskAllText: false })] });\n  if (!window.__rec) return;\n  ${START}\n}\nsetup();\n` }, "decision 1 early exit");
    expect(highAt(r, "src/main.js").filter((k) => k.endsWith("replay.enabled"))).toEqual([]);
  });
  it("the init names the call's condition in its evidence", () => {
    const r = app(SB, { "src/main.js": `${init}if (location.hostname === "localhost") ${START}\n` }, "decision 1 wording");
    const e = r.report.inits.find((i) => i.site.untiedCall !== true)?.enablement;
    expect(JSON.stringify(e?.provenance)).toContain('getReplay.start runs only when location.hostname === \\"localhost\\"');
  });
});

describe("only a script the browser runs at load is on-load evidence", () => {
  const S = `import * as Sentry from "@sentry/browser";\n`;
  const initOff = `${S}Sentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 0, integrations: [Sentry.replayIntegration({ maskAllText: false })] });\n`;
  const MODULE_INIT = `<script type="module" src="./src/main.js"></script>`;
  const page = (tag: string, initTag = MODULE_INIT): string => `<!doctype html>${initTag}\n${tag}\n`;
  const files = (tag: string, initTag = MODULE_INIT): Record<string, string> => ({ "index.html": page(tag, initTag), "src/main.js": initOff, "src/start.js": `${S}Sentry.getReplay()?.start();\n` });
  for (const tag of [
    `<script type="text/plain" data-cookieconsent="statistics" src="./src/start.js"></script>`,
    `<script type="text/plain" data-category="analytics" src="./src/start.js"></script>`,
    `<script nomodule src="./src/start.js"></script>`,
    `<script type="text/partytown" src="./src/start.js"></script>`,
  ]) {
    it(`${tag}: never high`, () => {
      const r = scan({ ...site, ...files(tag) }, `decision 2 ${tag}`);
      expect(highAt(r, "src/main.js")).toEqual([]);
      expect(setting(r, "src/start.js", "replay.enabled")).toBe("exposed@unresolved");
    });
  }
  // A classic script runs while the page is read, before a module script written above it, so the
  // classic controls load the init with a classic script too.
  for (const [tag, initTag] of [
    [`<script type="module" src="./src/start.js"></script>`, MODULE_INIT],
    [`<script src="./src/start.js"></script>`, `<script src="./src/main.js"></script>`],
    [`<script type="text/javascript" src="./src/start.js"></script>`, `<script src="./src/main.js"></script>`],
  ] as const) {
    it(`control: ${tag} loads with the page`, () => {
      const r = scan({ ...site, ...files(tag, initTag) }, `decision 2 control ${tag}`);
      expect(setting(r, "src/main.js", "replay.enabled")).toBe("exposed@code");
    });
  }
  it("an inline consent-gated script's start is its own site, never high", () => {
    const r = scan({ ...site, "index.html": `<!doctype html>${CDN}\n<script>Sentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 0, integrations: [Sentry.replayIntegration({ maskAllText: false })] });</script>\n<script type="text/plain" data-cookieconsent="statistics">Sentry.getReplay().start();</script>\n` }, "decision 2 inline");
    expect(highAt(r, "index.html")).toEqual([]);
    expect(r.report.inits.find((i) => i.site.untiedCall === true)?.site.conditions.map((c) => c.kind)).toEqual(["markup"]);
  });
});

describe("example, demo and documentation folders are not entries", () => {
  const S = `import * as Sentry from "@sentry/browser";\n`;
  const initOff = `${S}Sentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 0, integrations: [Sentry.replayIntegration({ maskAllText: false })] });\n`;
  for (const dir of ["examples", "example", "demo", "demos", "docs", "doc", "samples", "sample", "storybook", ".storybook"]) {
    it(`a page in ${dir}/ that loads the init and a start gives the init nothing at a high certainty; the start keeps its value`, () => {
      const r = app(SB, { "src/main.js": initOff, [`${dir}/replay.html`]: `<!doctype html><script type="module" src="../src/main.js"></script>\n<script type="module" src="./rec.js"></script>\n`, [`${dir}/rec.js`]: `${S}Sentry.getReplay()?.start();\n` }, `decision 3 ${dir}`);
      expect(highAt(r, "src/main.js")).toEqual([]);
      expect(setting(r, `${dir}/rec.js`, "replay.enabled")).toBe("exposed@unresolved");
    });
  }
});

describe("a Loader Script with the init in another file", () => {
  const LOADER = `<script src="https://js.sentry-cdn.com/abc123def456.min.js" crossorigin="anonymous"></script>`;
  const onLoad = `window.sentryOnLoad = function () { Sentry.init({ replaysSessionSampleRate: 1, integrations: [Sentry.replayIntegration({ maskAllText: false })] }); };\n`;
  for (const [label, files] of [
    ["inline", { "index.html": `<!doctype html>${LOADER}\n<script>${onLoad}</script>\n` }],
    ["in app.js", { "index.html": `<!doctype html>${LOADER}\n<script src="./app.js"></script>\n`, "app.js": onLoad }],
    ["in app.js before the loader", { "index.html": `<!doctype html><script src="./app.js"></script>\n${LOADER}\n`, "app.js": onLoad }],
    ["in a module script", { "index.html": `<!doctype html>${LOADER}\n<script type="module" src="./src/app.js"></script>\n`, "src/app.js": onLoad }],
  ] as const) {
    it(`${label}: one init, no loss, the written value reported`, () => {
      const r = scan({ ...site, ...files }, `NEW-O ${label}`);
      expect(r.floorLosses).toEqual([]);
      expect(r.report.inits.filter((i) => i.site.vendor === "sentry" && i.site.untiedCall !== true).length).toBe(1);
      expect([...shown(r)].some(([k, v]) => k.endsWith(" replay.text") && v.startsWith("exposed@"))).toBe(true);
    });
  }
});

describe("an unreadable same-file call never makes a written value unknown in the per-file reading", () => {
  const P = `import posthog from "posthog-js";\n`;
  const init = `${P}import { cfg } from "./cfg.js";\nposthog.init("${PH_KEY}", { session_recording: { maskAllInputs: false }, autocapture: true });\n`;
  for (const [label, tail] of [["plain", "posthog.set_config(cfg);\n"], ["under a switch", "if (import.meta.env.DEV) posthog.set_config(cfg);\n"]] as const) {
    it(`${label}: autocapture.text stays exposed (at "could not resolve")`, () => {
      const r = app(PH, { "src/main.js": `${init}${tail}`, "src/cfg.js": "export const cfg = window.__cfg;\n" }, `NEW-P ${label}`);
      expect(r.floor.find((i) => i.site.location.file === "src/main.js" && i.site.untiedCall !== true)?.effective.find((s) => s.concern === "autocapture.text")?.state).toBe("exposed");
      expect(setting(r, "src/main.js", "autocapture.text")).toBe("exposed@unresolved");
    });
  }
});

describe("the per-file reading recognises a call by name where the SDK import is not traced", () => {
  const ri = `Sentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 1, integrations: [Sentry.replayIntegration({ maskAllText: false })] });\n`;
  for (const [label, files, pkg] of [
    ["a barrel four re-exports deep", { "src/main.js": `import * as Sentry from "./a.js";\n${ri}`, "src/a.js": `export * from "./b.js";\n`, "src/b.js": `export * from "./c.js";\n`, "src/c.js": `export * from "./d.js";\n`, "src/d.js": `export * from "@sentry/browser";\n` }, {}],
    ["a CommonJS re-export", { "src/main.js": `const Sentry = require("./obs.js");\n${ri}`, "src/obs.js": `module.exports = require("@sentry/browser");\n` }, {}],
  ] as const) {
    it(`${label}: the written value is reported at "could not resolve", "SDK import not traced", no loss`, () => {
      const r = app(SB, files, `NEW-Q ${label}`, pkg);
      const file = Object.keys(files)[0] as string;
      const init = r.report.inits.find((i) => i.site.location.file === file);
      expect(init?.site.untracedImport).toBeDefined();
      const text = init?.effective.find((s) => s.concern === "replay.text");
      expect([text?.state, text?.certainty]).toEqual(["exposed", "unresolved"]);
      expect(JSON.stringify(text?.provenance)).toContain("SDK import not traced");
      expect(r.floorLosses).toEqual([]);
    });
  }
  it("a path alias the cross-file reading now follows: traced to the SDK, no second site, no loss", () => {
    const files = { "src/main.ts": `import * as Sentry from "@/lib/obs";\n${ri}`, "src/lib/obs.ts": `export * from "@sentry/browser";\n`, "tsconfig.json": JSON.stringify({ compilerOptions: { baseUrl: ".", paths: { "@/*": ["src/*"] } } }) };
    const r = app(SB, files, "NEW-Q alias traced", { main: "src/main.ts" });
    expect(r.report.inits.map((i) => `${i.site.id} ${i.site.package} ${i.site.untracedImport ?? ""}`)).toEqual(["sentry:src/main.ts:2:1 @sentry/browser "]);
    expect(setting(r, "src/main.ts", "replay.text")).toBe("exposed@code");
    expect(r.floorLosses).toEqual([]);
  });
  it("a later call on an instance imported through a path alias keeps its value (now tied to the init)", () => {
    const lib = `import posthog from "posthog-js";\nposthog.init("${PH_KEY}", { session_recording: { maskAllInputs: true } });\nexport { posthog };\n`;
    const r = app(PH, {
      "tsconfig.json": JSON.stringify({ compilerOptions: { baseUrl: ".", paths: { "@/*": ["src/*"] } } }),
      "src/lib/posthog.ts": lib,
      "src/main.ts": `import "./lib/posthog";\nimport "./comp";\n`,
      "src/comp.ts": `import { posthog } from "@/lib/posthog";\nposthog.set_config({ session_recording: { maskAllInputs: false } });\nexport const c = 1;\n`,
    }, "NEW-Q alias later", { main: "src/main.ts" });
    expect(setting(r, "src/lib/posthog.ts", "replay.inputs")?.startsWith("exposed@")).toBe(true);
    expect(r.floorLosses).toEqual([]);
  });
  it("a barrel the resolver follows (three re-exports) is the cross-file reading's: no second site", () => {
    const r = app(SB, { "src/main.js": `import * as Sentry from "./a.js";\n${ri}`, "src/a.js": `export * from "./b.js";\n`, "src/b.js": `export * from "./c.js";\n`, "src/c.js": `export * from "@sentry/browser";\n` }, "NEW-Q hop3");
    expect(r.report.inits.map((i) => `${i.site.id} ${i.site.package} ${i.site.untracedImport ?? ""}`)).toEqual(["sentry:src/main.js:2:1 @sentry/browser "]);
    // It reads exactly as the same init imported directly (no value from a reading that lacks the version).
    const direct = app(SB, { "src/main.js": `import * as Sentry from "@sentry/browser";
${ri}` }, "NEW-Q direct");
    expect([...shown(r)].sort()).toEqual([...shown(direct)].sort());
  });
});

describe("the Loader Script on several pages with one shared sentryOnLoad file", () => {
  const LOADER = `<script src="https://js.sentry-cdn.com/abc123def456.min.js" crossorigin="anonymous"></script>`;
  const onLoad = `window.sentryOnLoad = function () { Sentry.init({ replaysSessionSampleRate: 1, integrations: [Sentry.replayIntegration({ maskAllText: false })] }); };\n`;
  const pageL = (src: string): string => `<!doctype html>${LOADER}\n<script src="${src}"></script>\n`;
  for (const [label, files, inits] of [
    ["two pages", { "index.html": pageL("./app.js"), "about.html": pageL("./app.js"), "app.js": onLoad }, 1],
    ["three pages", { "index.html": pageL("./app.js"), "about.html": pageL("./app.js"), "contact.html": pageL("./app.js"), "app.js": onLoad }, 1],
    ["a page in blog/", { "index.html": pageL("./app.js"), "blog/post.html": pageL("../app.js"), "app.js": onLoad }, 1],
    ["two pages and the file in js/", { "index.html": pageL("./js/app.js"), "about.html": pageL("./js/app.js"), "js/app.js": onLoad }, 1],
    // A page that loads the Loader Script and no init: the Loader Script starts the SDK itself there.
    ["two pages and one that loads no init", { "index.html": pageL("./app.js"), "about.html": pageL("./app.js"), "status.html": `<!doctype html>${LOADER}\n`, "app.js": onLoad }, 2],
  ] as const) {
    it(`${label}: no loss, the shared file is one init, the written value reported`, () => {
      const r = scan({ ...site, ...files }, `NEW-R ${label}`);
      expect(r.floorLosses).toEqual([]);
      expect(r.report.inits.filter((i) => i.site.vendor === "sentry" && i.site.untiedCall !== true).length).toBe(inits);
      expect(setting(r, "app.js", "replay.text") ?? setting(r, "js/app.js", "replay.text")).toMatch(/^exposed@/);
    });
  }
});

describe("example and docs folders are excluded by position; a docs site with its own package.json is shipped", () => {
  const S = `import * as Sentry from "@sentry/browser";\n`;
  const initOn = `${S}Sentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 1, integrations: [Sentry.replayIntegration({ maskAllText: false })] });\n`;
  const pkg = (name: string): string => JSON.stringify({ name, private: true, main: "src/main.js", dependencies: SB });
  // The written value stays exposed in every case; whether the file is reached decides certainty (findings are capped at "unresolved" when not).
  const reach = (r: InventoryRun, file: string): string | undefined => r.report.inits.find((i) => i.site.location.file === file)?.reachability.status;
  const mono = (files: Record<string, string>, label: string): InventoryRun =>
    scan({ "package.json": JSON.stringify({ name: "mono", private: true, workspaces: ["apps/*"] }), "package-lock.json": lock(SB), ...files }, label);
  it("apps/docs/ with its own package.json keeps its entry: an init writing a risky value stays high", () => {
    const r = mono({ "apps/docs/package.json": pkg("docs"), "apps/docs/src/main.js": initOn }, "NEW-S apps/docs");
    expect([setting(r, "apps/docs/src/main.js", "replay.text"), reach(r, "apps/docs/src/main.js")]).toEqual(["exposed@code", "reached"]);
  });
  it("a root docs/ with its own package.json (a documentation site) keeps its entry", () => {
    const r = scan({ "docs/package.json": pkg("docs"), "docs/package-lock.json": lock(SB), "docs/src/main.js": initOn }, "NEW-S docs site");
    expect([setting(r, "docs/src/main.js", "replay.text"), reach(r, "docs/src/main.js")]).toEqual(["exposed@code", "reached"]);
  });
  it("a route src/pages/docs/ imported by the real entry is ordinary code", () => {
    const r = app(SB, { "src/main.js": `import "./pages/docs/index.js";\n`, "src/pages/docs/index.js": initOn }, "NEW-S src/pages/docs");
    expect([setting(r, "src/pages/docs/index.js", "replay.text"), reach(r, "src/pages/docs/index.js")]).toEqual(["exposed@code", "reached"]);
  });
  it("a route src/pages/demo/ imported by the real entry is ordinary code", () => {
    const r = app(SB, { "src/main.js": `import "./pages/demo/index.js";\n`, "src/pages/demo/index.js": initOn }, "NEW-S src/pages/demo");
    expect([setting(r, "src/pages/demo/index.js", "replay.text"), reach(r, "src/pages/demo/index.js")]).toEqual(["exposed@code", "reached"]);
  });
  it("a root examples/next-app/ with its own package.json does not count (nested projects included)", () => {
    const r = app(SB, { "src/main.js": "export {};\n", "examples/next-app/package.json": pkg("next-app"), "examples/next-app/src/main.js": initOn }, "NEW-S examples/next-app");
    expect([setting(r, "examples/next-app/src/main.js", "replay.text"), reach(r, "examples/next-app/src/main.js")]).toEqual(["exposed@code", "not-reached"]);
  });
  it("a demo/ folder beside a project's package.json does not count", () => {
    const r = mono({ "apps/web/package.json": pkg("web"), "apps/web/src/main.js": "export {};\n", "apps/web/demo/index.html": `<!doctype html><script type="module" src="./main.js"></script>\n`, "apps/web/demo/main.js": initOn }, "NEW-S apps/web/demo");
    expect([setting(r, "apps/web/demo/main.js", "replay.text"), reach(r, "apps/web/demo/main.js")]).toEqual(["exposed@code", "not-reached"]);
  });
  it("a root docs/ without a package.json does not count", () => {
    const r = app(SB, { "src/main.js": "export {};\n", "docs/index.html": `<!doctype html><script type="module" src="./main.js"></script>\n`, "docs/main.js": initOn }, "NEW-S root docs");
    expect([setting(r, "docs/main.js", "replay.text"), reach(r, "docs/main.js")]).toEqual(["exposed@code", "not-reached"]);
  });
  it("a root docs/ whose only package.json is a sample's (docs/examples/app/) does not count", () => {
    const r = app(SB, { "src/main.js": "export {};\n", "docs/examples/app/package.json": pkg("sample"), "docs/examples/app/src/main.js": initOn }, "NEW-S docs sample");
    expect([setting(r, "docs/examples/app/src/main.js", "replay.text"), reach(r, "docs/examples/app/src/main.js")]).toEqual(["exposed@code", "not-reached"]);
  });
});

describe("a later call raises certainty only when it runs after the init", () => {
  const S = `import * as Sentry from "@sentry/browser";\n`;
  const initCall = `Sentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 0, integrations: [Sentry.replayIntegration({ maskAllText: false })] });`;
  const init = `${S}${initCall}\n`;
  const START = `Sentry.getReplay()?.start();`;
  const indexPkg = { main: "src/index.js" };
  const notHigh: readonly (readonly [string, Record<string, string>, Record<string, unknown>?])[] = [
    ["NEW-T: the init in a function run on a consent event, a top-level start in its file", { "src/main.js": `${S}function setup() {\n  ${initCall}\n}\nwindow.addEventListener("consent", setup);\n${START}\n` }],
    ["NEW-T: the init in a function called at load, a top-level start in its file", { "src/main.js": `${S}function setup() {\n  ${initCall}\n}\nsetup();\n${START}\n` }],
    ["NEW-U: a top-level start above the init", { "src/main.js": `${S}${START}\n${initCall}\n` }],
    ["NEW-U: a start in a module the init's file imports (imports run first)", { "src/main.js": `import "./start.js";\n${init}`, "src/start.js": `${S}${START}\n` }],
    ["NEW-U: the entry imports the start's file before the init's file", { "src/index.js": `import "./start.js";\nimport "./main.js";\n`, "src/main.js": init, "src/start.js": `${S}${START}\n` }, indexPkg],
    ["NEW-U: a start in another file, the init in a function", { "src/index.js": `import "./main.js";\nimport "./start.js";\n`, "src/main.js": `${S}export function boot() {\n  ${initCall}\n}\nboot();\n`, "src/start.js": `${S}${START}\n` }, indexPkg],
  ];
  for (const [label, files, pkg] of notHigh) {
    it(`${label}: the start never raises certainty, its value is reported`, () => {
      const r = app(SB, files, label, pkg ?? { main: "src/main.js" });
      expect(highAt(r, "src/main.js").filter((k) => k.endsWith("replay.enabled"))).toEqual([]);
      const own = r.report.inits.find((i) => i.site.untiedCall === true)?.effective.find((x) => x.concern === "replay.enabled");
      expect([own?.state, own?.certainty]).toEqual(["exposed", "unresolved"]);
    });
  }
  const CDN_INIT = `Sentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 0, integrations: [Sentry.replayIntegration({ maskAllText: false })] });`;
  for (const [label, html, more] of [
    ["a classic start script before the init script", `${CDN}\n<script src="./start.js"></script>\n<script src="./init.js"></script>\n`, { "init.js": `${CDN_INIT}\n`, "start.js": `Sentry.getReplay().start();\n` }],
    ["a module init script and a classic start script after it (the classic one runs first)", `${CDN}\n<script type="module" src="./init.js"></script>\n<script src="./start.js"></script>\n`, { "init.js": `${CDN_INIT}\n`, "start.js": `Sentry.getReplay().start();\n` }],
    ["an inline module init block and an inline classic start block after it", `${CDN}\n<script type="module">${CDN_INIT}</script>\n<script>Sentry.getReplay().start();</script>\n`, {}],
    ["an async start script after the init", `${CDN}\n<script>${CDN_INIT}</script>\n<script async src="./start.js"></script>\n`, { "start.js": `Sentry.getReplay().start();\n` }],
  ] as const) {
    it(`NEW-U on a page, ${label}: never high`, () => {
      const r = scan({ ...site, "index.html": `<!doctype html>${html}`, ...more }, `NEW-U page ${label}`);
      const initFile = r.report.inits.find((i) => i.site.untiedCall !== true && i.site.vendor === "sentry")?.site.location.file ?? "";
      expect(highAt(r, initFile).filter((k) => k.endsWith("replay.enabled"))).toEqual([]);
    });
  }
  for (const [label, html, more, initFile] of [
    ["a classic init script and a classic start script after it", `${CDN}\n<script src="./init.js"></script>\n<script src="./start.js"></script>\n`, { "init.js": `${CDN_INIT}\n`, "start.js": `Sentry.getReplay().start();\n` }, "init.js"],
    ["a classic init block and a module start script above it (modules run after the page is read)", `${CDN}\n<script type="module" src="./start.js"></script>\n<script>${CDN_INIT}</script>\n`, { "start.js": `Sentry.getReplay().start();\n` }, "index.html"],
    ["an inline classic init block and an inline module start block", `${CDN}\n<script>${CDN_INIT}</script>\n<script type="module">Sentry.getReplay().start();</script>\n`, {}, "index.html"],
  ] as const) {
    it(`control on a page, ${label}: counts`, () => {
      const r = scan({ ...site, "index.html": `<!doctype html>${html}`, ...more }, `NEW-U page control ${label}`);
      expect(setting(r, initFile, "replay.enabled")).toBe("exposed@code");
    });
  }
});
