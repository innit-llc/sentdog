// Three readings the Next.js `register` bound depends on, each giving what a scan that reads nothing of `register`
// gives where it cannot tell:
// - which apps may load a file: a setup read from the top of its file as running only on Edge is held only when no
//   project of the target shows an Edge entry (folders cannot tell which app loads a file:
//   edge-hold-target-and-const-runtime.test.ts), and never after the `register` that holds it was read in an app
//   that shows one;
// - which files are Edge entries: `middleware` with every page extension Next.js reads by default, at the app's top
//   or under `src/`;
// - which values are fixed: a name is read as its first value only when nothing in its file writes it again, in any
//   form the language has, and a member of an object or array only when the object is never written, passed out or
//   exported.

import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { defaultConfig } from "../../src/config/config.ts";
import { runScan } from "../../src/pipeline.ts";
import { tempDir, writeTree, type TreeSpec } from "../harness/tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const NEXT = "15.3.0";
const SDK = "10.30.0";
type Deps = Partial<Record<"dependencies" | "devDependencies", Record<string, string>>>;
const pkg = (name: string, deps: Deps, extra: Record<string, unknown> = {}): string => JSON.stringify({ name, private: true, ...extra, ...deps });
const lines = (...l: string[]): string => `${l.join("\n")}\n`;
const IMPORT_SDK = 'import * as Sentry from "@sentry/nextjs";';
const INIT = (indent: string): string[] => [`${indent}Sentry.init({`, `${indent}  dsn: "https://public@o1.ingest.example.io/1",`, `${indent}  sendDefaultPii: true,`, `${indent}});`];
const EDGE_ONLY = (indent: string): string[] => [`${indent}if (process.env.NEXT_RUNTIME === "edge") {`, ...INIT(`${indent}  `), `${indent}}`];

interface Row {
  rule: string;
  file: string;
  certainty: string;
  reason: string | null;
}

function scan(files: TreeSpec): Row[] {
  const root = tempDir("register-apps");
  dirs.push(root);
  writeTree(root, files);
  const report = runScan({ target: root, config: defaultConfig(), experimental: false });
  return report.findings
    .filter((f) => f.ruleId === "ER-001" || f.ruleId === "ID-002")
    .map((f) => ({ rule: f.ruleId, file: f.location.file, certainty: f.certainty, reason: f.reachability.reason }))
    .sort((a, b) => (a.rule + a.file < b.rule + b.file ? -1 : 1));
}
const levels = (rows: readonly Row[]): string[] => rows.map((r) => `${r.rule} ${r.file} ${r.certainty}`);

describe("the Edge hold reads every project of the target", () => {
  // A workspace: one Next.js app and one shared package.
  const workspace = (obsDeps: Deps, rootDeps: Deps, files: TreeSpec): TreeSpec => ({
    "package.json": pkg("workspace", rootDeps, { workspaces: ["apps/*", "packages/*"] }),
    "apps/web/package.json": pkg("web", { dependencies: { next: NEXT, "@sentry/nextjs": SDK, react: "19.0.0" } }),
    "apps/web/next.config.js": "module.exports = {};\n",
    "apps/web/app/page.tsx": "export default function Home() {\n  return null;\n}\n",
    "packages/monitoring/package.json": pkg("monitoring", obsDeps),
    ...files,
  });
  const inFunction = lines(IMPORT_SDK, "export function startMonitoring() {", ...EDGE_ONLY("  "), "}");
  const atTop = lines(IMPORT_SDK, ...EDGE_ONLY(""), "export const started = true;");
  const middlewareCalls = { "apps/web/middleware.ts": lines('import { startMonitoring } from "../../packages/monitoring/src/start";', "startMonitoring();", "export function middleware() {}") };
  const middlewareImports = { "apps/web/middleware.ts": lines('import "../../packages/monitoring/src/start";', "export function middleware() {}") };
  const withNext = { dependencies: { next: NEXT, "@sentry/nextjs": SDK } };
  const asDev = { dependencies: { "@sentry/nextjs": SDK }, devDependencies: { next: NEXT } };
  const plain = { dependencies: { "@sentry/nextjs": SDK } };
  const MONITORING = "ER-001 packages/monitoring/src/start.ts";

  const loadedByEdgeApp: [string, TreeSpec][] = [
    ["a package that declares next, the setup in a function the app's middleware calls", workspace(withNext, {}, { "packages/monitoring/src/start.ts": inFunction, ...middlewareCalls })],
    ["a package that declares next, the setup at the top of a file the middleware imports", workspace(withNext, {}, { "packages/monitoring/src/start.ts": atTop, ...middlewareImports })],
    ["a package that declares next only for development", workspace(asDev, {}, { "packages/monitoring/src/start.ts": inFunction, ...middlewareCalls })],
    ["a package whose next is declared at the workspace root", workspace(plain, { dependencies: { next: NEXT } }, { "packages/monitoring/src/start.ts": inFunction, ...middlewareCalls })],
    ["a package without next (control)", workspace(plain, {}, { "packages/monitoring/src/start.ts": inFunction, ...middlewareCalls })],
  ];
  it.each(loadedByEdgeApp)("%s: set in code, as the app runs it on Edge", (_name, files) => {
    expect(levels(scan(files))).toEqual([`${MONITORING} code`]);
  });

  const reexported = (deps: Deps): TreeSpec =>
    workspace(deps, {}, {
      "apps/web/instrumentation.ts": 'export { register } from "../../packages/monitoring/src/start";\n',
      "apps/web/middleware.ts": "export function middleware() {}\n",
      "packages/monitoring/src/start.ts": lines(IMPORT_SDK, "export async function register() {", ...EDGE_ONLY("  "), "}"),
    });
  it("a register re-exported from a package that declares next, in an app with middleware: set in code (and without next)", () => {
    expect(levels(scan(reexported(withNext)))).toEqual([`${MONITORING} code`]);
    expect(levels(scan(reexported(plain)))).toEqual([`${MONITORING} code`]);
  });

  it("a package outside any app is held when no app of the target shows an Edge entry, with or without next", () => {
    const layout = { "apps/web/app/layout.tsx": lines('import { startMonitoring } from "../../../packages/monitoring/src/start";', "startMonitoring();", "export default function Layout({ children }: { children: unknown }) {", "  return children;", "}"), "apps/web/proxy.ts": "export function proxy() {}\n" };
    for (const deps of [withNext, plain]) {
      const got = scan(workspace(deps, {}, { "packages/monitoring/src/start.ts": inFunction, ...layout }));
      expect(levels(got)).toEqual([`${MONITORING} unresolved`]);
      expect(got[0]?.reason).toMatch(/^this setup runs only when process\.env\.NEXT_RUNTIME is "edge" \(.+\), and nothing in this project was found to run on that runtime$/);
    }
  });
});

describe("middleware with each page extension Next.js reads by default is an Edge entry", () => {
  const APP: TreeSpec = {
    "package.json": pkg("app", { dependencies: { next: NEXT, "@sentry/nextjs": SDK, react: "19.0.0" } }),
    "next.config.js": "module.exports = {};\n",
    "app/page.tsx": "export default function Home() {\n  return null;\n}\n",
  };
  const inRegister = { "instrumentation.ts": lines(IMPORT_SDK, "export async function register() {", ...EDGE_ONLY("  "), "}") };
  const MIDDLEWARE = "export function middleware() {\n  return undefined;\n}\n";

  it.each(["middleware.tsx", "middleware.jsx", "middleware.ts", "middleware.js"])("%s beside app/: a setup in register on Edge is set in code", (file) => {
    expect(levels(scan({ ...APP, ...inRegister, [file]: MIDDLEWARE }))).toEqual(["ER-001 instrumentation.ts code"]);
  });

  it("src/middleware.tsx beside src/app/, and middleware.tsx beside a setup at the top of a file the layout imports: set in code", () => {
    const srcApp: TreeSpec = { "package.json": APP["package.json"] as string, "next.config.js": "module.exports = {};\n", "src/app/page.tsx": APP["app/page.tsx"] as string };
    expect(levels(scan({ ...srcApp, "src/instrumentation.ts": inRegister["instrumentation.ts"], "src/middleware.tsx": MIDDLEWARE }))).toEqual(["ER-001 src/instrumentation.ts code"]);
    const topOfFile = { "lib/edge-monitoring.ts": lines(IMPORT_SDK, ...EDGE_ONLY("")), "app/layout.tsx": lines('import "../lib/edge-monitoring";', "export default function Layout({ children }: { children: unknown }) {", "  return children;", "}") };
    expect(levels(scan({ ...APP, ...topOfFile, "middleware.tsx": MIDDLEWARE }))).toEqual(["ER-001 lib/edge-monitoring.ts code"]);
    expect(levels(scan({ ...APP, ...topOfFile }))).toEqual(["ER-001 lib/edge-monitoring.ts unresolved"]);
  });

  it("a proxy.tsx runs on Node.js: no Edge entry, the setup is held", () => {
    expect(levels(scan({ ...APP, ...inRegister, "proxy.tsx": "export function proxy() {}\n" }))).toEqual(["ER-001 instrumentation.ts unresolved"]);
  });
});

describe("a value is folded only when nothing writes it", () => {
  const APP: TreeSpec = {
    "package.json": pkg("app", { dependencies: { next: NEXT, "@sentry/nextjs": SDK, react: "19.0.0" } }),
    "next.config.js": "module.exports = {};\n",
    "sentry.server.config.ts": lines(IMPORT_SDK, ...INIT("")),
    "app/account/page.tsx": lines(IMPORT_SDK, 'import { viewer } from "../../lib/viewer";', "export default async function Account() {", "  const who = await viewer();", "  Sentry.setUser({ id: who.id, email: who.email });", "  return null;", "}"),
    "lib/viewer.ts": 'export async function viewer() {\n  return { id: "u1", email: "person@example.com" };\n}\n',
    "lib/settings.ts": "export function readSettings() {\n  return { enabled: process.env.MONITORING === \"on\" };\n}\n",
  };
  const IMPORT_ON_NODE = '  if (process.env.NEXT_RUNTIME === "nodejs") await import("./sentry.server.config");';
  const importUnder = (test: string, ...before: string[]): TreeSpec => ({ ...APP, "instrumentation.ts": lines('import { readSettings } from "./lib/settings";', ...before, "export async function register() {", `  if (!(${test})) return;`, IMPORT_ON_NODE, "}") });
  const AS_010 = ["ER-001 sentry.server.config.ts unresolved", "ID-002 app/account/page.tsx code"];

  const written: [string, TreeSpec][] = [
    ["an array pattern", importUnder("enabled", "let enabled = true;", "[enabled] = [false];")],
    ["an object pattern from a call", importUnder("enabled", "let enabled = true;", "({ enabled } = readSettings());")],
    ["a pattern default", importUnder("enabled", "let enabled = true;", "[enabled = false] = [];")],
    ["a rest element", importUnder("enabled", "let enabled: unknown = true;", "({ ...enabled } = {});")],
    ["a for...of target", importUnder("enabled", "let enabled = true;", "for (enabled of [false]) console.log(enabled);")],
    ["a for...in target", importUnder("enabled", "let enabled: unknown = true;", 'for (enabled in { "": 0 }) console.log(enabled);')],
    ["a pattern in a function", importUnder("enabled", "let enabled = true;", "export function configure() {", "  ({ enabled } = readSettings());", "}")],
    [
      "a pattern in register itself",
      { ...APP, "instrumentation.ts": lines('import { readSettings } from "./lib/settings";', "export async function register() {", "  let enabled = true;", "  ({ enabled } = readSettings());", "  if (!enabled) return;", IMPORT_ON_NODE, "}") },
    ],
    [
      "a pattern in the module that exports the name",
      { ...APP, "lib/flags.ts": lines('import { readSettings } from "./settings";', "export let enabled = true;", "({ enabled } = readSettings());"), "instrumentation.ts": lines('import { enabled } from "./lib/flags";', "export async function register() {", "  if (!enabled) return;", IMPORT_ON_NODE, "}") },
    ],
    ["an element write", importUnder("flags[0]", "const flags = [true];", "flags[0] = false;")],
    ["a member written by a pattern", importUnder("flags.on", "const flags = { on: true };", "[flags.on] = [false];")],
    ["an object passed to a call", importUnder("flags.on", "const flags = { on: true };", "Object.freeze(flags);", "configure(flags);", "function configure(f: { on: boolean }) {", "  f.on = readSettings().enabled;", "}")],
    ["an object whose method is called", importUnder("flags.on", "const flags = { on: true, off() {", "  this.on = false;", "} };", "flags.off();")],
    ["an object copied to another name", importUnder("flags.on", "const flags = { on: true };", "const same = flags;", "same.on = false;")],
    ["an exported object", importUnder("flags.on", "export const flags = { on: true };")],
    [
      "an object imported from another module",
      { ...APP, "lib/flags.ts": "export const flags = { on: true };\n", "instrumentation.ts": lines('import { flags } from "./lib/flags";', "export async function register() {", "  if (!flags.on) return;", IMPORT_ON_NODE, "}") },
    ],
  ];
  it.each(written)("%s: the test is not read, so the import gives what 0.1.0 gave", (_name, files) => {
    const got = scan(files);
    expect(levels(got)).toEqual(AS_010);
    expect(got[0]?.reason).toMatch(/^register imports it under a test the scan does not read \(.+, instrumentation\.ts:\d+\)$/);
  });

  it("a name or an object nothing writes is still read: the import runs", () => {
    for (const files of [importUnder("enabled", "const enabled = true;"), importUnder("enabled", "let enabled = true;"), importUnder("flags.on", "const flags = { on: true };", 'console.log(flags.on ? "on" : "off", typeof flags);')]) {
      expect(levels(scan(files))).toEqual(["ER-001 sentry.server.config.ts code", "ID-002 app/account/page.tsx code"]);
    }
  });

  it("a name first false and then rewritten is not fixed off: the call tied to the setup keeps its level", () => {
    for (const files of [importUnder("enabled", "let enabled = false;", "[enabled] = [true];"), importUnder("enabled", "let enabled = false;", "({ enabled } = readSettings());")]) {
      expect(levels(scan(files))).toEqual(AS_010);
    }
  });

  it("a setup in register under such a name is not read as switched off (0.1.0 read it so; it is set in code)", () => {
    const { "sentry.server.config.ts": _imported, ...app } = APP;
    const inline = (...before: string[]): TreeSpec => ({ ...app, "instrumentation.ts": lines(IMPORT_SDK, 'import { readSettings } from "./lib/settings";', ...before, "export async function register() {", "  if (!enabled) return;", ...INIT("  "), "}") });
    for (const files of [inline("let enabled = false;", "[enabled] = [true];"), inline("let enabled = false;", "export function configure(v: { on: boolean }) {", "  ({ on: enabled } = v);", "}")]) {
      const got = scan(files);
      expect(levels(got)).toEqual(["ER-001 instrumentation.ts code", "ID-002 app/account/page.tsx code"]);
    }
  });
});
