// The whole condition path of a setup that Next.js `register` runs: its own conditions, those of every function that
// holds it within its file, and those of the entry that reaches it (the branch of `register` it is under, the guards
// of the import that loads its file), however `register` is written or exported. Two gates read that path: the
// runtime hold (a path that rules Node.js out, or reads the runtime in a way not read as Node.js, in an app with no
// Edge entry, holds the setup) and the "appears switched off in code" gate (a test fixed false in code anywhere on the
// path). Both only lower. A name is read by the binding visible where the test is written. A switch on the runtime
// before a setup is read per value, by the case it jumps to.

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
const SERVER_CONFIG = ['import * as Sentry from "@sentry/nextjs";', "Sentry.init({", '  dsn: "https://public@o1.ingest.example.io/1",', "  sendDefaultPii: true,", "});", ""].join("\n");

interface Row {
  file: string;
  line: number;
  certainty: string;
  reach: string;
  reason: string | null;
}

function scan(files: TreeSpec): Row[] {
  const root = tempDir("register-path");
  dirs.push(root);
  writeTree(root, { ...PACKAGE, ...files });
  const report = runScan({ target: root, config: defaultConfig(), experimental: false });
  return report.findings
    .filter((f) => f.ruleId === "ER-001")
    .map((f) => ({ file: f.location.file, line: f.location.startLine, certainty: f.certainty, reach: f.reachability.status, reason: f.reachability.reason }))
    .sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line));
}
const levels = (rows: readonly Row[]): string[] => rows.map((r) => `${r.file} ${r.certainty}`);
const lines = (...l: string[]): string => `${l.join("\n")}\n`;
const INIT = (indent: string, sdk = "Sentry"): string[] => [`${indent}${sdk}.init({`, `${indent}  dsn: "https://public@o1.ingest.example.io/1",`, `${indent}  sendDefaultPii: true,`, `${indent}});`];
const IMPORT_SDK = 'import * as Sentry from "@sentry/nextjs";';
const test = (runtime: string): string => `process.env.NEXT_RUNTIME === "${runtime}"`;

// Each form puts an init under a runtime test inside register; `runtime` picks the branch.
const forms: [string, (runtime: string) => TreeSpec, string][] = [
  [
    "register re-exported by name from another file",
    (rt) => ({
      "instrumentation.ts": 'export { register } from "./lib/register";\n',
      "lib/register.ts": lines(IMPORT_SDK, "export async function register() {", `  if (${test(rt)}) {`, ...INIT("    "), "  }", "}"),
    }),
    "lib/register.ts",
  ],
  [
    "register re-exported with export *",
    (rt) => ({
      "instrumentation.ts": 'export * from "./lib/register";\n',
      "lib/register.ts": lines(IMPORT_SDK, "export async function register() {", `  if (${test(rt)}) {`, ...INIT("    "), "  }", "}"),
    }),
    "lib/register.ts",
  ],
  [
    "register imported under another name and exported as register",
    (rt) => ({
      "instrumentation.ts": lines('import { startMonitoring } from "./lib/monitoring";', "export { startMonitoring as register };"),
      "lib/monitoring.ts": lines(IMPORT_SDK, "export async function startMonitoring() {", `  if (${test(rt)}) {`, ...INIT("    "), "  }", "}"),
    }),
    "lib/monitoring.ts",
  ],
  [
    "register as an alias of a local function",
    (rt) => ({ "instrumentation.ts": lines(IMPORT_SDK, "async function setUp() {", `  if (${test(rt)}) {`, ...INIT("    "), "  }", "}", "export const register = setUp;") }),
    "instrumentation.ts",
  ],
  [
    "register as the function a wrapping call is given",
    (rt) => ({
      "instrumentation.ts": lines(IMPORT_SDK, "const traced = <T,>(fn: T): T => fn;", "export const register = traced(async () => {", `  if (${test(rt)}) {`, ...INIT("    "), "  }", "});"),
    }),
    "instrumentation.ts",
  ],
  [
    "an arrow defined in the branch and called there",
    (rt) => ({
      "instrumentation.ts": lines(IMPORT_SDK, "export async function register() {", `  if (${test(rt)}) {`, "    const start = () =>", ...INIT("      "), "    start();", "  }", "}"),
    }),
    "instrumentation.ts",
  ],
  [
    "a callback given to the SDK's dynamic import",
    (rt) => ({
      "instrumentation.ts": lines("export async function register() {", `  if (${test(rt)}) {`, '    await import("@sentry/nextjs").then((Sentry) =>', ...INIT("      ").map((l) => l.replace(/;$/, "")), "    );", "  }", "}"),
    }),
    "instrumentation.ts",
  ],
];

describe("a setup inside register, however register is written or exported", () => {
  it.each(forms)("%s: under the Edge test, with no Edge entry, it is held (at most unresolved, the reason given)", (_name, files, at) => {
    const got = scan(files("edge"));
    expect(levels(got)).toEqual([`${at} unresolved`]);
    expect(got[0]?.reach).toBe("unknown");
    expect(got[0]?.reason).toMatch(/runs this setup only when process\.env\.NEXT_RUNTIME is "edge" \(.+, [\w/.]+:\d+\), and nothing in this project was found to run on that runtime$/);
  });

  it.each(forms)("%s: under the Edge test with an Edge entry, or under the Node.js test, it is set in code", (_name, files, at) => {
    expect(levels(scan({ ...files("edge"), ...EDGE_ROUTE }))).toEqual([`${at} code`]);
    expect(levels(scan(files("nodejs")))).toEqual([`${at} code`]);
  });

  it("a function declared at the top of register and called under the test stays set in code (a named limit)", () => {
    const body = lines(IMPORT_SDK, "export async function register() {", "  function start() {", ...INIT("    "), "  }", `  if (${test("edge")}) start();`, "}");
    expect(levels(scan({ "instrumentation.ts": body }))).toEqual(["instrumentation.ts code"]);
  });

  it("a function declaration is hoisted: an exit before it does not hold it", () => {
    const body = lines(IMPORT_SDK, "export async function register() {", "  start();", `  if (${test("edge")}) return;`, "  return;", "  function start() {", ...INIT("    "), "  }", "}");
    expect(levels(scan({ "instrumentation.ts": body }))).toEqual(["instrumentation.ts code"]);
  });
});

describe("a register import behind a switch fixed off in code", () => {
  const off: [string, string][] = [
    ["an early return on a constant", lines("const MONITORING = false;", "export async function register() {", "  if (!MONITORING) return;", `  if (${test("nodejs")}) await import("./sentry.server.config");`, "}")],
    ["a constant beside the runtime test", lines("const MONITORING = false;", "export async function register() {", `  if (MONITORING && ${test("nodejs")}) await import("./sentry.server.config");`, "}")],
    ["a constant around the import", lines("const MONITORING = false;", "export async function register() {", "  if (MONITORING) {", '    await import("./sentry.server.config");', "  }", "}")],
    ["a literal false", lines("export async function register() {", "  if (false) {", '    await import("./sentry.server.config");', "  }", "}")],
  ];

  it.each(off)("%s: the file's settings appear switched off in code (at most unresolved)", (_name, body) => {
    const got = scan({ "instrumentation.ts": body, "sentry.server.config.ts": SERVER_CONFIG });
    expect(levels(got)).toEqual(["sentry.server.config.ts unresolved"]);
  });

  it.each(off)("%s: switched on, the same import keeps its settings set in code", (_name, body) => {
    const on = body.replace("const MONITORING = false;", "const MONITORING = true;").replace("if (false)", "if (true)");
    expect(levels(scan({ "instrumentation.ts": on, "sentry.server.config.ts": SERVER_CONFIG }))).toEqual(["sentry.server.config.ts code"]);
  });
});

describe("a name read by the binding visible where the test is written", () => {
  const EDGE_CONFIG = SERVER_CONFIG;
  const shadowed: [string, string][] = [
    [
      "a var of the name in register",
      lines(
        "const isEdge = false;",
        "export async function register() {",
        "  if (process.env.NEXT_RUNTIME) {",
        `    var isEdge = ${test("edge")};`,
        "  }",
        "  if (isEdge) {",
        '    await import("./sentry.edge.config");',
        "  }",
        "}",
      ),
    ],
    [
      "a parameter of the name in another function",
      lines("const isEdge = false;", "export function pick(isEdge: boolean) {", "  return isEdge;", "}", "export async function register() {", '  if (isEdge) await import("./sentry.edge.config");', "}"),
    ],
    [
      "a destructuring of the name in another function",
      lines("const isEdge = false;", "export function pick(o: { isEdge: boolean }) {", "  const { isEdge } = o;", "  return isEdge;", "}", "export async function register() {", '  if (isEdge) await import("./sentry.edge.config");', "}"),
    ],
  ];

  it("a var of the name in register is read as bound from the runtime: the edge config is held without an Edge entry", () => {
    const got = scan({ "instrumentation.ts": (shadowed[0] as [string, string])[1], "sentry.edge.config.ts": EDGE_CONFIG });
    expect(levels(got)).toEqual(["sentry.edge.config.ts unresolved"]);
    expect(got[0]?.reason).toMatch(/^register imports it under a test the scan does not read as process\.env\.NEXT_RUNTIME being "nodejs" \(isEdge, instrumentation\.ts:\d+\)/);
  });

  it.each(shadowed.slice(1))("%s does not bind the name in register: the module constant is read there, fixed off, and the edge config appears switched off", (_name, body) => {
    const got = scan({ "instrumentation.ts": body, "sentry.edge.config.ts": EDGE_CONFIG });
    expect(levels(got)).toEqual(["sentry.edge.config.ts unresolved"]);
    expect(got[0]?.reason).toMatch(/^register imports it only under a test fixed off in code \(isEdge, instrumentation\.ts:\d+\), so its settings appear switched off$/);
  });

  it("a constant declared once and never assigned is still read: a free test keeps the import reached", () => {
    const body = lines("const DSN = process.env.SENTRY_DSN;", "export async function register() {", '  if (DSN) await import("./sentry.server.config");', "}");
    expect(levels(scan({ "instrumentation.ts": body, "sentry.server.config.ts": SERVER_CONFIG }))).toEqual(["sentry.server.config.ts code"]);
  });
});

describe("a switch on the runtime before a setup, read per value by the case it jumps to", () => {
  const inline = (...sw: string[]): string => lines(IMPORT_SDK, "export async function register() {", ...sw, ...INIT("  "), "}");
  const before = (...sw: string[]): string => lines("export async function register() {", ...sw, '  await import("./sentry.server.config");', "}");

  it("a case that leaves on Edge, or a default that leaves after a Node.js break: the Node.js setup is set in code", () => {
    expect(levels(scan({ "instrumentation.ts": inline("  switch (process.env.NEXT_RUNTIME) {", '    case "edge":', "      return;", "  }") }))).toEqual(["instrumentation.ts code"]);
    expect(levels(scan({ "instrumentation.ts": inline("  switch (process.env.NEXT_RUNTIME) {", '    case "nodejs":', "      break;", "    default:", "      return;", "  }") }))).toEqual(["instrumentation.ts code"]);
    expect(levels(scan({ "instrumentation.ts": inline("  switch (process.env.NEXT_RUNTIME) {", '    case "edge":', '    case "browser":', "      return;", "  }") }))).toEqual(["instrumentation.ts code"]);
    expect(levels(scan({ "instrumentation.ts": before("  switch (process.env.NEXT_RUNTIME) {", '    case "edge":', "      return;", "  }"), "sentry.server.config.ts": SERVER_CONFIG }))).toEqual(["sentry.server.config.ts code"]);
  });

  it("a case that leaves on Node.js, also through fall-through or a default: what follows is held without an Edge entry", () => {
    const held = [
      inline("  switch (process.env.NEXT_RUNTIME) {", '    case "nodejs":', "      return;", "  }"),
      inline("  switch (process.env.NEXT_RUNTIME) {", '    case "nodejs":', '    case "browser":', "      return;", "  }"),
      inline("  switch (process.env.NEXT_RUNTIME) {", '    case "edge":', "      break;", "    default:", "      return;", "  }"),
    ];
    for (const body of held) expect(levels(scan({ "instrumentation.ts": body })), body).toEqual(["instrumentation.ts unresolved"]);
  });

  it("a break under a further test inside a case is not read: what follows is held (a named limit)", () => {
    const body = inline("  switch (process.env.NEXT_RUNTIME) {", '    case "nodejs":', "      if (process.env.SENTRY_DSN) break;", "      return;", "  }");
    expect(levels(scan({ "instrumentation.ts": body }))).toEqual(["instrumentation.ts unresolved"]);
  });

  it("an exit inside a loop that reads the runtime before the setup holds it; one inside a try that does not changes nothing (named limits)", () => {
    const loop = inline('  for (const name of ["a"]) {', `    if (${test("edge")}) return;`, "  }");
    const tried = inline("  try {", '    await fetch("https://example.invalid");', "  } catch {", "    return;", "  }");
    expect(levels(scan({ "instrumentation.ts": loop }))).toEqual(["instrumentation.ts unresolved"]);
    expect(levels(scan({ "instrumentation.ts": tried }))).toEqual(["instrumentation.ts code"]);
  });
});
