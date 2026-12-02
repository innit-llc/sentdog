// A framework entry whose knowledge-base row names the function the framework calls (Next.js
// `instrumentation.*` and its `register`): a dynamic import of a literal path written in that
// function's own body loads with the entry, so the imported file is reached; the conditions around
// the import (the function itself, a NEXT_RUNTIME test) are shown as the init's conditions. Every
// other dynamic import keeps making a file "unknown".

import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { defaultConfig } from "../../src/config/config.ts";
import { conditionWording } from "../../src/facts/conditions.ts";
import { runScan } from "../../src/pipeline.ts";
import { tempDir, writeTree, type TreeSpec } from "../harness/tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const PACKAGE = (next: string): TreeSpec => ({
  "package.json": JSON.stringify({ name: "app", private: true, dependencies: { "@sentry/nextjs": "10.30.0", next } }),
  "package-lock.json": JSON.stringify({
    name: "app",
    lockfileVersion: 3,
    packages: { "": { name: "app", dependencies: { "@sentry/nextjs": "10.30.0", next } }, "node_modules/@sentry/nextjs": { version: "10.30.0" }, "node_modules/next": { version: next } },
  }),
});

const SERVER_CONFIG = ['import * as Sentry from "@sentry/nextjs";', "Sentry.init({", '  dsn: "https://public@o1.ingest.example.io/1",', "  sendDefaultPii: true,", "});", ""].join("\n");

function er001(files: TreeSpec, next = "15.3.0"): { certainty: string; file: string; conditions: string[] }[] {
  const root = tempDir("instrumentation-register");
  dirs.push(root);
  writeTree(root, { ...PACKAGE(next), ...files });
  const report = runScan({ target: root, config: defaultConfig(), experimental: false });
  return report.findings
    .filter((f) => f.ruleId === "ER-001")
    .map((f) => ({ certainty: f.certainty, file: f.location.file, conditions: f.conditions.map((c) => `${conditionWording(c)} (${c.location.file}:${c.location.startLine})`) }));
}

describe("a dynamic import in the body of Next.js instrumentation's register", () => {
  it("reaches the imported file: the finding is set in code, with the runtime test and register shown", () => {
    const got = er001({
      "instrumentation.ts": ["export async function register() {", '  if (process.env.NEXT_RUNTIME === "nodejs") {', '    await import("./sentry.server.config");', "  }", "}", ""].join("\n"),
      "sentry.server.config.ts": SERVER_CONFIG,
    });
    expect(got).toEqual([
      {
        certainty: "code",
        file: "sentry.server.config.ts",
        conditions: ["only when register runs (instrumentation.ts:1)", 'only in builds or for users where this holds: process.env.NEXT_RUNTIME === "nodejs" (instrumentation.ts:2)'],
      },
    ]);
  });

  it("also under src/, from a register written as an exported arrow function, with no condition but the function", () => {
    const got = er001({
      "src/instrumentation.ts": ["export const register = async () => {", '  await import("./sentry.server.config");', "};", ""].join("\n"),
      "src/sentry.server.config.ts": SERVER_CONFIG,
    });
    expect(got).toEqual([{ certainty: "code", file: "src/sentry.server.config.ts", conditions: ["only when register runs (src/instrumentation.ts:1)"] }]);
  });

  it("a file the imported file imports is reached too, with the same conditions", () => {
    const got = er001({
      "instrumentation.ts": ["export async function register() {", '  if (process.env.NEXT_RUNTIME === "nodejs") await import("./server-setup");', "}", ""].join("\n"),
      "server-setup.ts": 'import "./sentry.server.config";\n',
      "sentry.server.config.ts": SERVER_CONFIG,
    });
    expect(got.map((g) => [g.certainty, g.conditions.length])).toEqual([["code", 2]]);
  });

  it("a require() of a literal path in register's own body reaches the file as the dynamic import does", () => {
    const got = er001({
      "instrumentation.ts": ["export function register() {", '  if (process.env.NEXT_RUNTIME === "edge") {', '    return require("./sentry.edge.config");', "  } else {", '    return require("./sentry.server.config");', "  }", "}", ""].join("\n"),
      "sentry.edge.config.ts": SERVER_CONFIG.replace("  sendDefaultPii: true,\n", ""),
      "sentry.server.config.ts": SERVER_CONFIG,
    });
    expect(got.map((g) => [g.certainty, g.file, g.conditions[0]])).toEqual([["code", "sentry.server.config.ts", "only when register runs (instrumentation.ts:1)"]]);
    expect(got[0]?.conditions.length).toBe(2);
  });

  it("an import in a function nested in register, in another export, or a require() of a computed path stays unknown", () => {
    const nested = er001({
      "instrumentation.ts": ["export async function register() {", '  setTimeout(() => import("./sentry.server.config"), 0);', "}", ""].join("\n"),
      "sentry.server.config.ts": SERVER_CONFIG,
    });
    const other = er001({
      "instrumentation.ts": ["export async function register() {}", "export async function onRequestError() {", '  await import("./sentry.server.config");', "}", ""].join("\n"),
      "sentry.server.config.ts": SERVER_CONFIG,
    });
    const required = er001({
      "instrumentation.ts": ["export function register() {", '  const name = "./sentry.server.config";', "  require(name);", "}", ""].join("\n"),
      "sentry.server.config.ts": SERVER_CONFIG,
    });
    const nestedRequire = er001({
      "instrumentation.ts": ["export function register() {", '  process.nextTick(() => require("./sentry.server.config"));', "}", ""].join("\n"),
      "sentry.server.config.ts": SERVER_CONFIG,
    });
    const computed = er001({
      "instrumentation.ts": ["export async function register() {", '  const name = "./sentry.server.config";', "  await import(name);", "}", ""].join("\n"),
      "sentry.server.config.ts": SERVER_CONFIG,
    });
    for (const got of [nested, other, required, nestedRequire, computed]) expect(got.map((g) => g.certainty)).toEqual(["unresolved"]);
  });

  it("only where the row applies: an instrumentation file of a Next.js before 15 is no entry, and nothing changes", () => {
    const got = er001(
      {
        "instrumentation.ts": ["export async function register() {", '  await import("./sentry.server.config");', "}", ""].join("\n"),
        "sentry.server.config.ts": SERVER_CONFIG,
      },
      "14.2.0",
    );
    expect(got.map((g) => g.certainty)).toEqual(["unresolved"]);
  });
});

// The Edge runtime branch of register (the knowledge base row's `runtimes`): Next.js calls register on the
// Node.js runtime always, and on the Edge runtime only when something of the app runs there (an Edge
// middleware, or a route or page exporting runtime "edge"). An import that only the Edge branch writes is
// reached only when the app shows such an entry; otherwise it stays "unknown" (lowered and shown, never hidden).
describe("the Edge runtime branch of register", () => {
  const WIZARD = ["export async function register() {", '  if (process.env.NEXT_RUNTIME === "nodejs") {', '    await import("./sentry.server.config");', "  }", '  if (process.env.NEXT_RUNTIME === "edge") {', '    await import("./sentry.edge.config");', "  }", "}", ""].join("\n");
  const BOTH = { "sentry.server.config.ts": SERVER_CONFIG, "sentry.edge.config.ts": SERVER_CONFIG };

  function scan(files: TreeSpec, next = "16.2.0"): { certainty: string; file: string; reach: string; reason: string | null }[] {
    const root = tempDir("instrumentation-edge");
    dirs.push(root);
    writeTree(root, { ...PACKAGE(next), ...files });
    const report = runScan({ target: root, config: defaultConfig(), experimental: false });
    return report.findings
      .filter((f) => f.ruleId === "ER-001")
      .map((f) => ({ certainty: f.certainty, file: f.location.file, reach: f.reachability.status, reason: f.reachability.reason }))
      .sort((a, b) => (a.file < b.file ? -1 : 1));
  }
  const levels = (got: ReturnType<typeof scan>): string[] => got.map((g) => `${g.file} ${g.certainty}`);

  it("with no Edge entry (a proxy only, which runs on Node.js), the edge config is unknown and its finding at most unresolved; the server config stays in code", () => {
    const got = scan({ "instrumentation.ts": WIZARD, ...BOTH, "proxy.ts": "export function proxy() {}\n", "app/page.tsx": "export default function Page() {\n  return null;\n}\n" });
    expect(levels(got)).toEqual(["sentry.edge.config.ts unresolved", "sentry.server.config.ts code"]);
    expect(got[0]?.reach).toBe("unknown");
    expect(got[0]?.reason).toMatch(/only when process\.env\.NEXT_RUNTIME is "edge"/);
  });

  it("a route exporting runtime \"edge\", a page config with runtime \"experimental-edge\", or a middleware without a Node.js runtime makes the edge branch reached", () => {
    const route = scan({ "instrumentation.ts": WIZARD, ...BOTH, "proxy.ts": "export function proxy() {}\n", "app/api/og/route.tsx": 'export const runtime = "edge";\nexport function GET() {\n  return new Response("ok");\n}\n' });
    const pages = scan({ "instrumentation.ts": WIZARD, ...BOTH, "pages/api/hello.ts": "export const config = { runtime: 'experimental-edge' };\nexport default function handler() {}\n" });
    const middleware = scan({ "src/instrumentation.ts": WIZARD, "src/sentry.server.config.ts": SERVER_CONFIG, "src/sentry.edge.config.ts": SERVER_CONFIG, "src/middleware.ts": 'export function middleware() {}\nexport const config = { matcher: "/x" };\n' });
    const middleware15 = scan({ "instrumentation.ts": WIZARD, ...BOTH, "middleware.js": "export default function middleware() {}\n" }, "15.3.0");
    expect(levels(route)).toEqual(["sentry.edge.config.ts code", "sentry.server.config.ts code"]);
    expect(levels(pages)).toEqual(["sentry.edge.config.ts code", "sentry.server.config.ts code"]);
    expect(levels(middleware)).toEqual(["src/sentry.edge.config.ts code", "src/sentry.server.config.ts code"]);
    expect(levels(middleware15)).toEqual(["sentry.edge.config.ts code", "sentry.server.config.ts code"]);
  });

  it("what does not show an Edge entry: a middleware on the Node.js runtime (Next.js 15.5 and later), a runtime \"nodejs\", a commented-out export, a test file, another project's route", () => {
    const cases: TreeSpec[] = [
      { "middleware.ts": "export function middleware() {}\nexport const config = { runtime: 'nodejs' };\n" },
      { "app/page.tsx": 'export const runtime = "nodejs";\nexport default function Page() {\n  return null;\n}\n' },
      { "app/page.tsx": '// export const runtime = "edge";\nexport default function Page() {\n  return null;\n}\n' },
      { "app/__tests__/route.test.ts": 'export const runtime = "edge";\n' },
      { "packages/other/package.json": JSON.stringify({ name: "other", dependencies: { next: "16.2.0" } }), "packages/other/app/api/og/route.ts": 'export const runtime = "edge";\nexport function GET() {}\n' },
    ];
    for (const extra of cases) expect(levels(scan({ "instrumentation.ts": WIZARD, ...BOTH, ...extra }))).toEqual(["sentry.edge.config.ts unresolved", "sentry.server.config.ts code"]);
  });

  it("a middleware whose runtime is read from elsewhere is not read: the edge config stays unknown, neither reached nor held", () => {
    const got = scan({ "instrumentation.ts": WIZARD, ...BOTH, "middleware.ts": "import { shared } from './shared';\nexport function middleware() {}\nexport const config = shared;\n", "shared.ts": 'export const shared = { runtime: "edge" as string };\n' });
    expect(levels(got)).toEqual(["sentry.edge.config.ts unresolved", "sentry.server.config.ts code"]);
    expect(got[0]?.reason).toMatch(/whether this app runs anything on that runtime is not read \(middleware\.ts sets its runtime in a way the scan does not read\)$/);
  });

  it("reads the branch through else, early returns, ternaries, &&, negations and a switch; a test that leaves Node.js possible keeps the file reached", () => {
    const edgeOnly = [
      ["export async function register() {", '  if (process.env.NEXT_RUNTIME === "nodejs") {', '    await import("./sentry.server.config");', "  } else {", '    await import("./sentry.edge.config");', "  }", "}"],
      ["export async function register() {", '  if (process.env.NEXT_RUNTIME === "nodejs") {', '    await import("./sentry.server.config");', "    return;", "  }", '  await import("./sentry.edge.config");', "}"],
      ["export async function register() {", '  if (process.env["NEXT_RUNTIME"] !== "edge") return import("./sentry.server.config");', '  await import("./sentry.edge.config");', "}"],
      ["export const register = async () => {", '  await (process.env.NEXT_RUNTIME === "edge" ? import("./sentry.edge.config") : import("./sentry.server.config"));', "};"],
      ["export async function register() {", '  process.env.NEXT_RUNTIME === "nodejs" && (await import("./sentry.server.config"));', '  (process.env.NEXT_RUNTIME as string) === "edge" && process.env.SENTRY_DSN && (await import("./sentry.edge.config"));', "}"],
      ["export async function register() {", "  switch (process.env.NEXT_RUNTIME) {", '    case "nodejs":', '      await import("./sentry.server.config");', "      break;", '    case "edge":', '      await import("./sentry.edge.config");', "      break;", "  }", "}"],
      ["export async function register() {", '  if (!(process.env.NEXT_RUNTIME == "edge")) {', '    await import("./sentry.server.config");', "  } else {", '    await import("./sentry.edge.config");', "  }", "}"],
    ];
    for (const body of edgeOnly) expect(levels(scan({ "instrumentation.ts": `${body.join("\n")}\n`, ...BOTH }))).toEqual(["sentry.edge.config.ts unresolved", "sentry.server.config.ts code"]);
    const nodeToo = [
      ["export async function register() {", '  if (process.env.NEXT_RUNTIME === "nodejs" || process.env.NEXT_RUNTIME === "edge") {', '    await import("./sentry.server.config");', '    await import("./sentry.edge.config");', "  }", "}"],
      ["export async function register() {", '  if (process.env.NEXT_RUNTIME === "edge" || process.env.FORCE) await import("./sentry.edge.config");', '  await import("./sentry.server.config");', "}"],
      ["export async function register() {", "  switch (process.env.NEXT_RUNTIME) {", '    case "nodejs":', '      await import("./sentry.server.config");', '    case "edge":', '      await import("./sentry.edge.config");', "  }", "}"],
    ];
    for (const body of nodeToo) expect(levels(scan({ "instrumentation.ts": `${body.join("\n")}\n`, ...BOTH }))).toEqual(["sentry.edge.config.ts code", "sentry.server.config.ts code"]);
  });

  it("a file imported by both branches is reached through the Node.js one", () => {
    const body = ["export async function register() {", '  if (process.env.NEXT_RUNTIME === "edge") await import("./sentry.server.config");', '  if (process.env.NEXT_RUNTIME === "nodejs") await import("./sentry.server.config");', "}", ""].join("\n");
    expect(levels(scan({ "instrumentation.ts": body, "sentry.server.config.ts": SERVER_CONFIG }))).toEqual(["sentry.server.config.ts code"]);
  });
});

// A test in register that reads the runtime in a way the scan does not decide (a local constant or a copy of the
// variable, an early return on one) may be the Edge branch: with no Edge entry the file is held ("unknown", the test
// named, and a call tied to a setup there is held with it). A test not traced to the runtime (a typeof of a global, a
// helper imported from another file) holds the file as a scan that reads nothing of register does, the test named.
// Either way the file is reached only through a path read as running: with an Edge entry too, such a test leaves it
// "unknown". A test that reads nothing of the runtime (another environment variable, a constant copied from one)
// leaves the import reached; an unread test beside a literal Node.js one does not.
describe("a register test the scan does not read as the Node.js branch", () => {
  const NODE_LITERAL = ['  if (process.env.NEXT_RUNTIME === "nodejs") {', '    await import("./sentry.server.config");', "  }"];
  const BOTH = { "sentry.server.config.ts": SERVER_CONFIG, "sentry.edge.config.ts": SERVER_CONFIG };
  const EDGE_ROUTE = { "app/api/og/route.tsx": 'export const runtime = "edge";\nexport function GET() {\n  return new Response("ok");\n}\n' };

  function scan(files: TreeSpec): { certainty: string; file: string; line: number; reach: string; reason: string | null }[] {
    const root = tempDir("instrumentation-unread");
    dirs.push(root);
    writeTree(root, { ...PACKAGE("16.2.0"), "proxy.ts": "export function proxy() {}\n", ...files });
    const report = runScan({ target: root, config: defaultConfig(), experimental: false });
    return report.findings
      .filter((f) => f.ruleId === "ER-001")
      .map((f) => ({ certainty: f.certainty, file: f.location.file, line: f.location.startLine, reach: f.reachability.status, reason: f.reachability.reason }))
      .sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line));
  }
  const levels = (got: ReturnType<typeof scan>): string[] => got.map((g) => `${g.file} ${g.certainty}`);
  const register = (...lines: string[]): string => `${lines.join("\n")}\n`;

  const runtimeRead: [string, string, string][] = [
    ["a local constant", "onEdge", register("export async function register() {", ...NODE_LITERAL, '  const onEdge = process.env.NEXT_RUNTIME === "edge";', '  if (onEdge) await import("./sentry.edge.config");', "}")],
    ["a copied variable", 'current === "edge"', register("export async function register() {", ...NODE_LITERAL, "  const current = process.env.NEXT_RUNTIME;", '  if (current === "edge") await import("./sentry.edge.config");', "}")],
    ["an early return on a constant", "!onEdge", register("export async function register() {", ...NODE_LITERAL, '  const onEdge = process.env.NEXT_RUNTIME === "edge";', "  if (!onEdge) return;", '  await import("./sentry.edge.config");', "}")],
  ];
  const notTraced: [string, string, string][] = [
    ["a typeof test", "typeof EdgeRuntime", register("export async function register() {", ...NODE_LITERAL, '  if (typeof EdgeRuntime === "string") await import("./sentry.edge.config");', "}")],
    ["a helper call", "runtimeName()", register('import { runtimeName } from "./env";', "export async function register() {", ...NODE_LITERAL, '  if (runtimeName() === "edge") await import("./sentry.edge.config");', "}")],
  ];

  it.each(runtimeRead)("%s: without an Edge entry the edge config is held, at most unresolved, with the test named", (_name, test, body) => {
    const got = scan({ "instrumentation.ts": body, ...BOTH });
    expect(levels(got)).toEqual(["sentry.edge.config.ts unresolved", "sentry.server.config.ts code"]);
    expect(got[0]?.reach).toBe("unknown");
    expect(got[0]?.reason).toMatch(/^register imports it under a test the scan does not read as process\.env\.NEXT_RUNTIME being "nodejs" \(/);
    expect(got[0]?.reason).toContain(test);
    expect(got[0]?.reason).toMatch(/instrumentation\.ts:\d+\), and nothing in this project was found to run on "edge"$/);
  });

  it.each(notTraced)("%s: the edge config is unknown as when register is not read, the test named", (_name, test, body) => {
    const got = scan({ "instrumentation.ts": body, ...BOTH });
    expect(levels(got)).toEqual(["sentry.edge.config.ts unresolved", "sentry.server.config.ts code"]);
    expect(got[0]?.reach).toBe("unknown");
    expect(got[0]?.reason).toMatch(/^register imports it under a test the scan does not read \(/);
    expect(got[0]?.reason).toContain(test);
  });

  it.each([...runtimeRead, ...notTraced])("%s: with an Edge entry the edge config stays unknown (the test is not read as running there); the server config is set in code", (_name, _test, body) => {
    expect(levels(scan({ "instrumentation.ts": body, ...BOTH, ...EDGE_ROUTE }))).toEqual(["sentry.edge.config.ts unresolved", "sentry.server.config.ts code"]);
  });

  it("a switch on the runtime with a constant case is read through the constant: held without an Edge entry, set in code with one", () => {
    const body = register('const EDGE_NAME = "edge";', "export async function register() {", ...NODE_LITERAL, "  switch (process.env.NEXT_RUNTIME) {", "    case EDGE_NAME:", '      await import("./sentry.edge.config");', "  }", "}");
    const got = scan({ "instrumentation.ts": body, ...BOTH });
    expect(levels(got)).toEqual(["sentry.edge.config.ts unresolved", "sentry.server.config.ts code"]);
    expect(got[0]?.reason).toBe('register imports it only when process.env.NEXT_RUNTIME is "edge" (EDGE_NAME, instrumentation.ts:7), and nothing in this project was found to run on that runtime');
    expect(levels(scan({ "instrumentation.ts": body, ...BOTH, ...EDGE_ROUTE }))).toEqual(["sentry.edge.config.ts code", "sentry.server.config.ts code"]);
  });

  it("a server import behind a constant Node.js test is held without an Edge entry, and stays unknown with one", () => {
    const body = register("export async function register() {", '  const onNode = process.env.NEXT_RUNTIME === "nodejs";', '  if (onNode) await import("./sentry.server.config");', "}");
    const without = scan({ "instrumentation.ts": body, "sentry.server.config.ts": SERVER_CONFIG });
    expect(levels(without)).toEqual(["sentry.server.config.ts unresolved"]);
    expect(without[0]?.reason).toContain("onNode");
    expect(levels(scan({ "instrumentation.ts": body, "sentry.server.config.ts": SERVER_CONFIG, ...EDGE_ROUTE }))).toEqual(["sentry.server.config.ts unresolved"]);
  });

  it("a test that reads nothing of the runtime keeps the import reached; an unread test beside a literal Node.js one does not", () => {
    const reached = [
      register("export async function register() {", '  if (process.env.SENTRY_DSN) await import("./sentry.server.config");', "}"),
      register("export async function register() {", '  if (process.env.NEXT_RUNTIME) await import("./sentry.server.config");', "}"),
      register("export async function register() {", "  const dsn = process.env.SENTRY_DSN;", "  if (!dsn) return;", '  await import("./sentry.server.config");', "}"),
      register("const LABEL = `monitor-${process.env.STAGE}`;", "export async function register() {", '  if (LABEL !== "monitor-off" && process.env.NODE_ENV === "production") await import("./sentry.server.config");', "}"),
    ];
    const unknown = [
      register('import { enabled } from "./flags";', "export async function register() {", '  if (process.env.NEXT_RUNTIME === "nodejs" && enabled()) {', '    await import("./sentry.server.config");', "  }", "}"),
      register('import { enabled } from "./flags";', "export async function register() {", "  if (process.env.NEXT_RUNTIME !== \"nodejs\") return;", "  if (enabled()) await import(\"./sentry.server.config\");", "}"),
    ];
    for (const body of reached) expect(levels(scan({ "instrumentation.ts": body, "sentry.server.config.ts": SERVER_CONFIG })), body).toEqual(["sentry.server.config.ts code"]);
    for (const body of unknown) {
      const got = scan({ "instrumentation.ts": body, "sentry.server.config.ts": SERVER_CONFIG });
      expect(levels(got), body).toEqual(["sentry.server.config.ts unresolved"]);
      expect(got[0]?.reason, body).toMatch(/^register imports it under a test the scan does not read \(.*enabled\(\), instrumentation\.ts:\d+\)$/);
    }
  });

  it("an if-else chain that returns on both runtimes leaves what follows it held", () => {
    const body = register(
      "export async function register() {",
      '  if (process.env.NEXT_RUNTIME === "nodejs") {',
      '    await import("./sentry.server.config");',
      "    return;",
      '  } else if (process.env.NEXT_RUNTIME === "edge") {',
      "    return;",
      "  }",
      '  await import("./sentry.edge.config");',
      "}",
    );
    expect(levels(scan({ "instrumentation.ts": body, ...BOTH }))).toEqual(["sentry.edge.config.ts unresolved", "sentry.server.config.ts code"]);
  });
});

// An init written inline in register is held the same way as a file register imports: under a test that rules Node.js
// out (or one the scan does not read as the Node.js branch), in an app with no Edge entry, it may never run, so what
// it sets is at most unresolved; with an Edge entry, or on the Node.js branch, it keeps its certainty.
describe("an init written inline in register", () => {
  const INIT = ["    Sentry.init({", '      dsn: "https://public@o1.ingest.example.io/1",', "      sendDefaultPii: true,", "    });"];
  const EDGE_ROUTE = { "app/api/og/route.tsx": 'export const runtime = "edge";\nexport function GET() {\n  return new Response("ok");\n}\n' };

  function scan(body: string, extra: TreeSpec = {}): { certainty: string; line: number; reach: string; reason: string | null }[] {
    const root = tempDir("instrumentation-inline");
    dirs.push(root);
    writeTree(root, { ...PACKAGE("16.2.0"), "proxy.ts": "export function proxy() {}\n", "instrumentation.ts": body, ...extra });
    const report = runScan({ target: root, config: defaultConfig(), experimental: false });
    return report.findings
      .filter((f) => f.ruleId === "ER-001")
      .map((f) => ({ certainty: f.certainty, line: f.location.startLine, reach: f.reachability.status, reason: f.reachability.reason }))
      .sort((a, b) => a.line - b.line);
  }
  const file = (...lines: string[]): string => ['import * as Sentry from "@sentry/nextjs";', "", ...lines, ""].join("\n");

  it("under a literal Edge test, with no Edge entry: at most unresolved, the reason given; the Node.js branch keeps code", () => {
    const body = file("export async function register() {", '  if (process.env.NEXT_RUNTIME === "nodejs") {', ...INIT, "  }", '  if (process.env.NEXT_RUNTIME === "edge") {', ...INIT, "  }", "}");
    const got = scan(body);
    expect(got.map((g) => g.certainty)).toEqual(["code", "unresolved"]);
    expect(got[1]?.reach).toBe("unknown");
    expect(got[1]?.reason).toBe('register runs this setup only when process.env.NEXT_RUNTIME is "edge" (process.env.NEXT_RUNTIME === "edge", instrumentation.ts:10), and nothing in this project was found to run on that runtime');
    expect(scan(body, EDGE_ROUTE).map((g) => g.certainty)).toEqual(["code", "code"]);
  });

  it("under a constant edge test: held without an Edge entry, set in code with one", () => {
    const body = file("export async function register() {", '  const onEdge = process.env.NEXT_RUNTIME === "edge";', "  if (onEdge) {", ...INIT, "  }", "}");
    const got = scan(body);
    expect(got.map((g) => g.certainty)).toEqual(["unresolved"]);
    expect(got[0]?.reason).toMatch(/^register runs this setup under a test the scan does not read as process\.env\.NEXT_RUNTIME being "nodejs" \(onEdge, instrumentation\.ts:5\)/);
    expect(scan(body, EDGE_ROUTE).map((g) => g.certainty)).toEqual(["code"]);
  });

  it("a call in another file tied to the held init is held with it; with an Edge entry it keeps its certainty", () => {
    const body = file("export async function register() {", '  if (process.env.NEXT_RUNTIME === "edge") {', ...INIT, "  }", "}");
    const page = {
      "app/profile/page.tsx": [
        'import * as Sentry from "@sentry/nextjs";',
        'import { viewer } from "../../lib/viewer";',
        "",
        "export default async function Profile() {",
        "  const who = await viewer();",
        "  Sentry.setUser({ id: who.id, email: who.email });",
        "  return <main>{who.id}</main>;",
        "}",
        "",
      ].join("\n"),
      "lib/viewer.ts": 'export async function viewer() {\n  return { id: "u1", email: "person@example.com" };\n}\n',
    };
    const ids = (extra: TreeSpec): string[] => {
      const root = tempDir("instrumentation-inline-call");
      dirs.push(root);
      writeTree(root, { ...PACKAGE("16.2.0"), "proxy.ts": "export function proxy() {}\n", "instrumentation.ts": body, ...page, ...extra });
      return runScan({ target: root, config: defaultConfig(), experimental: false })
        .findings.filter((f) => f.ruleId === "ID-002")
        .map((f) => `${f.location.file}:${f.location.startLine} ${f.certainty} ${f.reachability.reason ?? ""}`);
    };
    expect(ids({})).toEqual(['app/profile/page.tsx:6 unresolved register runs this setup only when process.env.NEXT_RUNTIME is "edge" (process.env.NEXT_RUNTIME === "edge", instrumentation.ts:4), and nothing in this project was found to run on that runtime']);
    expect(ids(EDGE_ROUTE)).toEqual(["app/profile/page.tsx:6 code "]);
  });

  it("on both runtimes behind a constant copied from another variable: set in code; under the Edge test at the top of the file: held as in register", () => {
    const both = file(
      "export async function register() {",
      '  if (process.env.NEXT_RUNTIME === "nodejs" || process.env.NEXT_RUNTIME === "edge") {',
      "    const key = process.env.NEXT_PUBLIC_SENTRY_DSN;",
      "    if (key) {",
      ...INIT,
      "    }",
      "  }",
      "}",
    );
    const top = file('if (process.env.NEXT_RUNTIME === "edge") {', ...INIT, "}", "export async function register() {}");
    expect(scan(both).map((g) => g.certainty)).toEqual(["code"]);
    expect(scan(top).map((g) => g.certainty)).toEqual(["unresolved"]);
    expect(scan(top)[0]?.reason).toMatch(/^this setup runs only when process\.env\.NEXT_RUNTIME is "edge" \(process\.env\.NEXT_RUNTIME === "edge", instrumentation\.ts:3\), and nothing in this project was found to run on that runtime$/);
    expect(scan(top, EDGE_ROUTE).map((g) => g.certainty)).toEqual(["code"]);
  });
});
