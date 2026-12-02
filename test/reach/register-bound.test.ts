// One bound for what the scan reads in Next.js `register`, so that a form it does not read gives what a scan that reads
// nothing of `register` gives (a file `register` imports: unknown; a setup written there, and a call tied to it: as
// found by their own files):
// - a file `register` imports counts as reached only when every test and exit on the import's path is read as letting
//   it run on a runtime the app uses (a literal runtime test, another environment variable, a constant read as true);
// - a setup, or a call tied to it, is lowered only by a test read as reading the runtime or as fixed off; a test on a
//   member, a call, a parameter or a name not traced to the runtime changes nothing. A name is read by the binding
//   visible where the test is written;
// - a setup whose own path in its file is read as running only on Edge is held, in an app with no Edge entry, however
//   `register` is written or exported, and in any file of the app.

import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { defaultConfig } from "../../src/config/config.ts";
import { runScan } from "../../src/pipeline.ts";
import { tempDir, writeTree, type TreeSpec } from "../harness/tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const NEXT = "16.2.0";
const PACKAGE: TreeSpec = {
  "package.json": JSON.stringify({ name: "app", private: true, dependencies: { "@sentry/nextjs": "10.30.0", next: NEXT } }),
  "package-lock.json": JSON.stringify({
    name: "app",
    lockfileVersion: 3,
    packages: { "": { name: "app", dependencies: { "@sentry/nextjs": "10.30.0", next: NEXT } }, "node_modules/@sentry/nextjs": { version: "10.30.0" }, "node_modules/next": { version: NEXT } },
  }),
  // A proxy runs on Node.js: no Edge entry unless a test adds one.
  "proxy.ts": "export function proxy() {}\n",
};
const EDGE_ROUTE: TreeSpec = { "app/api/og/route.tsx": 'export const runtime = "edge";\nexport function GET() {\n  return new Response("ok");\n}\n' };
// A server page that attaches the signed-in person: a call tied to the server setup by side.
const PAGE: TreeSpec = {
  "app/account/page.tsx": [
    'import * as Sentry from "@sentry/nextjs";',
    'import { viewer } from "../../lib/viewer";',
    "",
    "export default async function Account() {",
    "  const who = await viewer();",
    "  Sentry.setUser({ id: who.id, email: who.email });",
    "  return <main>{who.id}</main>;",
    "}",
    "",
  ].join("\n"),
  "lib/viewer.ts": 'export async function viewer() {\n  return { id: "u1", email: "person@example.com" };\n}\n',
};
const lines = (...l: string[]): string => `${l.join("\n")}\n`;
const IMPORT_SDK = 'import * as Sentry from "@sentry/nextjs";';
const INIT = (indent: string): string[] => [`${indent}Sentry.init({`, `${indent}  dsn: "https://public@o1.ingest.example.io/1",`, `${indent}  sendDefaultPii: true,`, `${indent}});`];
const SERVER_CONFIG = lines(IMPORT_SDK, ...INIT(""));
const test = (runtime: string): string => `process.env.NEXT_RUNTIME === "${runtime}"`;

interface Row {
  rule: string;
  file: string;
  certainty: string;
  reason: string | null;
}

function scan(files: TreeSpec): Row[] {
  const root = tempDir("register-bound");
  dirs.push(root);
  writeTree(root, { ...PACKAGE, ...files });
  const report = runScan({ target: root, config: defaultConfig(), experimental: false });
  return report.findings
    .filter((f) => f.ruleId === "ER-001" || f.ruleId === "ID-002")
    .map((f) => ({ rule: f.ruleId, file: f.location.file, certainty: f.certainty, reason: f.reachability.reason }))
    .sort((a, b) => (a.rule + a.file < b.rule + b.file ? -1 : 1));
}
const levels = (rows: readonly Row[]): string[] => rows.map((r) => `${r.rule} ${r.file} ${r.certainty}`);

describe("a setup read as running only on Edge is held wherever it is written", () => {
  const edgeOnly = (indent: string): string[] => [`${indent}if (${test("edge")}) {`, ...INIT(`${indent}  `), `${indent}}`];
  const forms: [string, TreeSpec, string][] = [
    [
      "register re-exported as another file's default export",
      { "instrumentation.ts": 'export { default as register } from "./lib/register";\n', "lib/register.ts": lines(IMPORT_SDK, "export default async function register() {", ...edgeOnly("  "), "}") },
      "lib/register.ts",
    ],
    [
      "a default import exported again as register",
      {
        "instrumentation.ts": lines('import register from "./lib/register";', "export { register };"),
        "lib/register.ts": lines(IMPORT_SDK, "export default async function register() {", ...edgeOnly("  "), "}"),
      },
      "lib/register.ts",
    ],
    [
      "a member of a namespace import exported as register",
      {
        "instrumentation.ts": lines('import * as setup from "./lib/register";', "export const register = setup.register;"),
        "lib/register.ts": lines(IMPORT_SDK, "export async function register() {", ...edgeOnly("  "), "}"),
      },
      "lib/register.ts",
    ],
    ["register written as a CommonJS export", { "instrumentation.js": lines('const Sentry = require("@sentry/nextjs");', "exports.register = async function () {", ...edgeOnly("  "), "};") }, "instrumentation.js"],
    ["a setup at the top of the instrumentation file", { "instrumentation.ts": lines(IMPORT_SDK, ...edgeOnly(""), "export async function register() {}") }, "instrumentation.ts"],
    [
      "a setup in a module a server page imports",
      {
        "lib/monitoring.ts": lines(IMPORT_SDK, "export function startMonitoring() {", ...edgeOnly("  "), "}"),
        "app/page.tsx": lines('import { startMonitoring } from "../lib/monitoring";', "startMonitoring();", "export default function Home() {", "  return null;", "}"),
      },
      "lib/monitoring.ts",
    ],
  ];

  it.each(forms)("%s: held with no Edge entry (at most unresolved, the reason names the runtime)", (_name, files, at) => {
    const got = scan(files).filter((r) => r.rule === "ER-001");
    expect(levels(got)).toEqual([`ER-001 ${at} unresolved`]);
    expect(got[0]?.reason).toMatch(/only when process\.env\.NEXT_RUNTIME is "edge".*nothing in this project was found to run on that runtime$/);
  });

  it.each(forms)("%s: set in code with an Edge entry, and on the Node.js branch", (_name, files, at) => {
    expect(levels(scan({ ...files, ...EDGE_ROUTE }).filter((r) => r.rule === "ER-001"))).toEqual([`ER-001 ${at} code`]);
    const node = Object.fromEntries(Object.entries(files).map(([k, v]) => [k, typeof v === "string" ? v.replace(test("edge"), test("nodejs")) : v]));
    expect(levels(scan(node).filter((r) => r.rule === "ER-001"))).toEqual([`ER-001 ${at} code`]);
  });

  it("a test that leaves the browser possible (not Node.js) holds nothing: a module a client component imports", () => {
    const files: TreeSpec = {
      "lib/monitoring.ts": lines(IMPORT_SDK, "export function startMonitoring() {", '  if (process.env.NEXT_RUNTIME !== "nodejs") {', ...INIT("    "), "  }", "}"),
      "app/tracker.tsx": lines('"use client";', 'import { startMonitoring } from "../lib/monitoring";', "startMonitoring();", "export function Tracker() {", "  return null;", "}"),
      "app/page.tsx": lines('import { Tracker } from "./tracker";', "export default function Home() {", "  return <Tracker />;", "}"),
    };
    expect(levels(scan(files).filter((r) => r.rule === "ER-001"))).toEqual(["ER-001 lib/monitoring.ts code"]);
  });
});

describe("a register test not traced to the runtime leaves a setup and its tied call as their files show them", () => {
  const inline = (...before: string[]): TreeSpec => ({ "instrumentation.ts": lines(IMPORT_SDK, ...before) });
  const kept: [string, TreeSpec][] = [
    [
      "a local of the same name in another exported function",
      inline(
        "export async function register() {",
        "  const dsn = process.env.SENTRY_DSN;",
        "  if (!dsn) return;",
        ...INIT("  "),
        "}",
        "export function onRequestError(error: unknown) {",
        "  const dsn = process.env.SENTRY_DSN;",
        "  if (dsn) Sentry.captureException(error);",
        "}",
      ),
    ],
    [
      "a module flag beside a parameter of the same name elsewhere",
      inline('const enabled = process.env.SENTRY_ENABLED === "1";', "export async function register() {", "  if (!enabled) return;", ...INIT("  "), "}", "export function log(message: string, enabled = true) {", "  if (enabled) console.log(message);", "}"),
    ],
    [
      "a module constant beside a destructured parameter of the same name",
      inline("const dsn = process.env.SENTRY_DSN;", "export async function register() {", "  if (!dsn) return;", ...INIT("  "), "}", "export const onRequestError = (error: unknown, { dsn }: { dsn?: string } = {}) => console.error(error, dsn);"),
    ],
    [
      "a member of an imported settings object",
      {
        "env.ts": "export const env = { SENTRY_DSN: process.env.SENTRY_DSN };\n",
        "instrumentation.ts": lines(IMPORT_SDK, 'import { env } from "./env";', "export async function register() {", "  if (!env.SENTRY_DSN) return;", ...INIT("  "), "}"),
      },
    ],
    ["a member of a nested function's parameter", inline("export async function register() {", "  const setup = (options: { pii: boolean }) => {", "    if (options.pii) {", ...INIT("      "), "    }", "  };", "  setup({ pii: true });", "}")],
    [
      "a call of a helper imported from another file",
      {
        "lib/flags.ts": "export function monitoringOn(): boolean {\n  return process.env.MONITORING === \"on\";\n}\n",
        "instrumentation.ts": lines(IMPORT_SDK, 'import { monitoringOn } from "./lib/flags";', "export async function register() {", "  if (!monitoringOn()) return;", ...INIT("  "), "}"),
      },
    ],
  ];

  it.each(kept)("%s: the setup and the page's call stay set in code", (_name, files) => {
    expect(levels(scan({ ...files, ...PAGE }))).toEqual(["ER-001 instrumentation.ts code", "ID-002 app/account/page.tsx code"]);
  });

  it("a test fixed off in code, or a switch that leaves on every runtime, holds the setup and its tied call, the reason saying so", () => {
    const constant = inline('const MODE = "off";', "export async function register() {", '  if (MODE === "off") return;', ...INIT("  "), "}");
    const everyRuntime = inline("export async function register() {", "  switch (process.env.NEXT_RUNTIME) {", '    case "nodejs":', '      console.log("starting");', "    default:", "      return;", "  }", ...INIT("  "), "}");
    for (const files of [constant, everyRuntime]) {
      const got = scan({ ...files, ...PAGE });
      expect(levels(got)).toEqual(["ER-001 instrumentation.ts unresolved", "ID-002 app/account/page.tsx unresolved"]);
      expect(got[0]?.reason).toMatch(/^register runs this setup only under a test fixed off in code \(.+, instrumentation\.ts:\d+\), so its settings appear switched off$/);
    }
  });

  it("a test that reads the runtime through a same-file function holds the setup without an Edge entry", () => {
    const files = inline("function onEdge(): boolean {", `  return ${test("edge")};`, "}", "export async function register() {", "  if (onEdge()) {", ...INIT("    "), "  }", "}");
    const got = scan(files);
    expect(levels(got)).toEqual(["ER-001 instrumentation.ts unresolved"]);
    expect(got[0]?.reason).toMatch(/under a test the scan does not read as process\.env\.NEXT_RUNTIME being "nodejs" \(onEdge\(\), instrumentation\.ts:\d+\)/);
    expect(levels(scan({ ...files, ...EDGE_ROUTE }))).toEqual(["ER-001 instrumentation.ts code"]);
  });
});

describe("a file register imports is reached only when the import's path is read as running", () => {
  const instr = (...body: string[]): TreeSpec => ({ "instrumentation.ts": lines(...body), "sentry.server.config.ts": SERVER_CONFIG, ...PAGE });
  const off: [string, TreeSpec][] = [
    ["an empty branch on a constant, with the exit in its else", instr("const SENTRY_ON = false;", "export async function register() {", "  if (SENTRY_ON) {", "  } else {", "    return;", "  }", '  await import("./sentry.server.config");', "}")],
    ["a constant compared with false", instr("const SENTRY_ON = false;", "export async function register() {", "  if (SENTRY_ON === false) return;", '  await import("./sentry.server.config");', "}")],
    ["a constant after the Node.js test", instr("const SENTRY_ON = false;", "export async function register() {", `  if (${test("nodejs")} && SENTRY_ON) {`, '    await import("./sentry.server.config");', "  }", "}")],
    ["a string constant compared with its own value", instr('const MODE = "off";', "export async function register() {", '  if (MODE === "off") return;', '  await import("./sentry.server.config");', "}")],
  ];

  it.each(off)("%s: the file is not reached (at most unresolved), its settings appear switched off, and the page's call follows it", (_name, files) => {
    const got = scan(files);
    expect(levels(got)).toEqual(["ER-001 sentry.server.config.ts unresolved", "ID-002 app/account/page.tsx unresolved"]);
    expect(got[0]?.reason).toMatch(/^register imports it only under a test fixed off in code \(.+, instrumentation\.ts:\d+\)/);
  });

  it("a call beside the Node.js test is not read: the file is not reached, and the page's call keeps its level", () => {
    const got = scan(instr('import { ready } from "./lib/ready";', "export async function register() {", `  if (${test("nodejs")} && ready()) {`, '    await import("./sentry.server.config");', "  }", "}"));
    expect(levels(got)).toEqual(["ER-001 sentry.server.config.ts unresolved", "ID-002 app/account/page.tsx code"]);
    expect(got[0]?.reason).toBe('register imports it under a test the scan does not read (process.env.NEXT_RUNTIME === "nodejs" && ready(), instrumentation.ts:3)');
  });

  it("another environment variable, directly or through a local of a name used elsewhere too, keeps the import reached", () => {
    const direct = instr("export async function register() {", `  if (process.env.SENTRY_DSN && ${test("nodejs")}) {`, '    await import("./sentry.server.config");', "  }", "}");
    const local = instr(
      "export async function register() {",
      "  const dsn = process.env.SENTRY_DSN;",
      "  if (!dsn) return;",
      `  if (${test("nodejs")}) await import("./sentry.server.config");`,
      "}",
      "export function onRequestError(error: unknown, dsn?: string) {",
      "  console.error(error, dsn);",
      "}",
    );
    expect(levels(scan(direct))).toEqual(["ER-001 sentry.server.config.ts code", "ID-002 app/account/page.tsx code"]);
    expect(levels(scan(local))).toEqual(["ER-001 sentry.server.config.ts code", "ID-002 app/account/page.tsx code"]);
  });

  it("a file imported first under a constant fixed off, then on the Node.js branch, is reached through the second import", () => {
    const files = instr("const OFF = false;", "export async function register() {", '  if (OFF) await import("./sentry.server.config");', `  if (${test("nodejs")}) await import("./sentry.server.config");`, "}");
    expect(levels(scan(files))).toEqual(["ER-001 sentry.server.config.ts code", "ID-002 app/account/page.tsx code"]);
  });
});
