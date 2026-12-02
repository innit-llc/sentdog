// A Next.js middleware that sets its runtime to "nodejs" (in its exported `config`, or by exporting `runtime`) leaves
// the Edge runtime only where Next.js honours that: from 15.5.0, the version whose build reads it without a flag. Below
// 15.2.0 Next.js builds middleware for Edge whatever it sets; from 15.2.0 to 15.4 it reads the setting only with
// `experimental.nodeMiddleware` in next.config, which the scan does not read. So the middleware is read as no Edge entry
// only where the app's Next.js version is read and is 15.5.0 or later; below 15.2.0 it is an Edge entry; otherwise
// (15.2.0 to 15.4, a version not read, a runtime the scan does not read) it is neither: nothing is held for it and
// nothing is raised for it, which is what a scan that reads nothing of `register` shows.

import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { defaultConfig } from "../../src/config/config.ts";
import { runScan } from "../../src/pipeline.ts";
import { tempDir, writeTree, type TreeSpec } from "../harness/tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const SDK = "10.30.0";
const lines = (...l: string[]): string => `${l.join("\n")}\n`;
const IMPORT_SDK = 'import * as Sentry from "@sentry/nextjs";';
const INIT = (indent: string): string[] => [`${indent}Sentry.init({`, `${indent}  dsn: "https://public@o1.ingest.example.io/1",`, `${indent}  sendDefaultPii: true,`, `${indent}});`];
const EDGE_ONLY = (indent: string): string[] => [`${indent}if (process.env.NEXT_RUNTIME === "edge") {`, ...INIT(`${indent}  `), `${indent}}`];
const PAGE = "export default function Home() {\n  return null;\n}\n";

/** One app: package.json, and a lockfile that pins `next` unless `locked` is false (then the range is all there is). */
function app(next: string, locked = true): TreeSpec {
  const deps = { "@sentry/nextjs": SDK, next, react: "19.0.0" };
  return {
    "package.json": JSON.stringify({ name: "app", private: true, dependencies: deps }),
    ...(locked
      ? {
          "package-lock.json": JSON.stringify({
            name: "app",
            lockfileVersion: 3,
            packages: { "": { name: "app", dependencies: deps }, "node_modules/@sentry/nextjs": { version: SDK }, "node_modules/next": { version: next }, "node_modules/react": { version: "19.0.0" } },
          }),
        }
      : {}),
    "app/page.tsx": PAGE,
  };
}

interface Row {
  rule: string;
  file: string;
  certainty: string;
  reach: string;
  reason: string | null;
}

function scan(files: TreeSpec): Row[] {
  const root = tempDir("middleware-runtime");
  dirs.push(root);
  writeTree(root, files);
  const report = runScan({ target: root, config: defaultConfig(), experimental: false });
  return report.findings
    .filter((f) => f.ruleId === "ER-001")
    .map((f) => ({ rule: f.ruleId, file: f.location.file, certainty: f.certainty, reach: f.reachability.status, reason: f.reachability.reason }))
    .sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
}
const levels = (rows: readonly Row[]): string[] => rows.map((r) => `${r.rule} ${r.file} ${r.certainty}`);

const REGISTER_EDGE_SETUP = { "instrumentation.ts": lines(IMPORT_SDK, "export async function register() {", ...EDGE_ONLY("  "), "}") };
const MIDDLEWARE = (...exports: string[]): TreeSpec => ({ "middleware.ts": lines('import { NextResponse } from "next/server";', "export function middleware() {", "  return NextResponse.next();", "}", ...exports) });
const CONFIG_NODE = 'export const config = { runtime: "nodejs", matcher: ["/account/:path*"] };';
const NOTHING_ON_EDGE = /^register runs this setup only when process\.env\.NEXT_RUNTIME is "edge" \(.+\), and nothing in this project was found to run on that runtime$/;

describe("a setup in register that runs only on Edge, in an app whose middleware sets config.runtime to nodejs", () => {
  it.each([
    ["15.0.8", "Next.js builds middleware for Edge whatever it sets"],
    ["15.1.12", "Next.js builds middleware for Edge whatever it sets"],
    ["15.3.4", "the setting needs experimental.nodeMiddleware, which is not read"],
    ["15.4.11", "the setting needs experimental.nodeMiddleware, which is not read"],
  ])("Next.js %s: set in code, as a scan that reads nothing of register shows (%s)", (next) => {
    expect(levels(scan({ ...app(next), ...REGISTER_EDGE_SETUP, ...MIDDLEWARE(CONFIG_NODE) }))).toEqual(["ER-001 instrumentation.ts code"]);
  });

  it("Next.js 15.4.11 with experimental.nodeMiddleware in next.config: set in code (the flag is not read)", () => {
    const flag = { "next.config.js": "module.exports = { experimental: { nodeMiddleware: true } };\n" };
    expect(levels(scan({ ...app("15.4.11"), ...flag, ...REGISTER_EDGE_SETUP, ...MIDDLEWARE(CONFIG_NODE) }))).toEqual(["ER-001 instrumentation.ts code"]);
  });

  it.each(["15.5.0", "16.2.0"])("Next.js %s: listed to check, as nothing in the app runs on Edge (control)", (next) => {
    const got = scan({ ...app(next), ...REGISTER_EDGE_SETUP, ...MIDDLEWARE(CONFIG_NODE) });
    expect(levels(got)).toEqual(["ER-001 instrumentation.ts unresolved"]);
    expect(got[0]?.reason).toMatch(NOTHING_ON_EDGE);
  });
});

describe("the middleware's runtime as Next.js reads it: an exported runtime first, then config.runtime", () => {
  it("Next.js 15.5.0, export const runtime = \"edge\" beside config.runtime nodejs: an Edge entry, set in code", () => {
    expect(levels(scan({ ...app("15.5.0"), ...REGISTER_EDGE_SETUP, ...MIDDLEWARE('export const runtime = "edge";', CONFIG_NODE) }))).toEqual(["ER-001 instrumentation.ts code"]);
  });

  it("Next.js 15.5.0, export const runtime = \"nodejs\" without a config runtime: no Edge entry, listed to check", () => {
    const got = scan({ ...app("15.5.0"), ...REGISTER_EDGE_SETUP, ...MIDDLEWARE('export const runtime = "nodejs";', 'export const config = { matcher: "/account/:path*" };') });
    expect(levels(got)).toEqual(["ER-001 instrumentation.ts unresolved"]);
    expect(got[0]?.reason).toMatch(NOTHING_ON_EDGE);
  });

  it("Next.js 15.1.12, export const runtime = \"nodejs\": still an Edge entry, set in code (control)", () => {
    expect(levels(scan({ ...app("15.1.12"), ...REGISTER_EDGE_SETUP, ...MIDDLEWARE('export const runtime = "nodejs";') }))).toEqual(["ER-001 instrumentation.ts code"]);
  });

  it.each([
    ["a config from a name", ["const settings = { runtime: \"nodejs\" as const };", "export const config = settings;"]],
    ["a config with a spread", ["const base = { runtime: \"nodejs\" as const };", "export const config = { ...base, matcher: \"/x\" };"]],
    ["a config re-exported", ['export { config } from "./middleware-config";']],
    ["a runtime value the knowledge base does not name", ["export const config = { runtime: \"node\" };"]],
  ])("Next.js 16.2.0, %s: not read, set in code", (_name, exports) => {
    const extra = { "middleware-config.ts": 'export const config = { runtime: "nodejs" };\n' };
    expect(levels(scan({ ...app("16.2.0"), ...extra, ...REGISTER_EDGE_SETUP, ...MIDDLEWARE(...exports) }))).toEqual(["ER-001 instrumentation.ts code"]);
  });
});

describe("a file register imports only on Edge, in an app whose middleware sets config.runtime to nodejs", () => {
  const SERVER_CONFIG = lines(IMPORT_SDK, ...INIT(""));
  const WIZARD = {
    "instrumentation.ts": lines(
      "export async function register() {",
      '  if (process.env.NEXT_RUNTIME === "nodejs") {',
      '    await import("./sentry.server.config");',
      "  }",
      '  if (process.env.NEXT_RUNTIME === "edge") {',
      '    await import("./sentry.edge.config");',
      "  }",
      "}",
    ),
    "sentry.server.config.ts": SERVER_CONFIG,
    "sentry.edge.config.ts": SERVER_CONFIG,
  };

  it("Next.js 15.1.12: the edge config runs (the middleware is on Edge), set in code", () => {
    expect(levels(scan({ ...app("15.1.12"), ...WIZARD, ...MIDDLEWARE(CONFIG_NODE) }))).toEqual(["ER-001 sentry.edge.config.ts code", "ER-001 sentry.server.config.ts code"]);
  });

  it("Next.js 15.3.4: whether the app runs on Edge is not read, so the edge config is neither raised nor held", () => {
    const got = scan({ ...app("15.3.4"), ...WIZARD, ...MIDDLEWARE(CONFIG_NODE) });
    expect(levels(got)).toEqual(["ER-001 sentry.edge.config.ts unresolved", "ER-001 sentry.server.config.ts code"]);
    expect(got[0]?.reach).toBe("unknown");
    expect(got[0]?.reason).toBe('register imports it only when process.env.NEXT_RUNTIME is "edge" (process.env.NEXT_RUNTIME === "edge", instrumentation.ts:5), and whether this app runs anything on that runtime is not read (middleware.ts sets its runtime to "nodejs", and whether the app\'s version honours that is not read)');
  });

  it("Next.js 15.5.0: no Edge entry, the edge config is held (control)", () => {
    const got = scan({ ...app("15.5.0"), ...WIZARD, ...MIDDLEWARE(CONFIG_NODE) });
    expect(levels(got)).toEqual(["ER-001 sentry.edge.config.ts unresolved", "ER-001 sentry.server.config.ts code"]);
    expect(got[0]?.reason).toMatch(/only when process\.env\.NEXT_RUNTIME is "edge" .*nothing in this project was found to run on that runtime/);
  });
});

describe("a workspace package whose setup runs only on Edge, where another app's middleware sets config.runtime to nodejs", () => {
  // apps/web (Next.js 15.5.0, no middleware) loads the package; apps/admin, another app that may load it, has the middleware.
  const workspace = (adminNext: string): TreeSpec => ({
    "package.json": JSON.stringify({ name: "workspace", private: true, workspaces: ["apps/*", "packages/*"] }),
    "apps/web/package.json": JSON.stringify({ name: "web", private: true, dependencies: { next: "15.5.0", "@sentry/nextjs": SDK, react: "19.0.0" } }),
    "apps/web/next.config.js": "module.exports = {};\n",
    "apps/web/app/layout.tsx": lines('import { startMonitoring } from "../../../packages/monitoring/src/start";', "startMonitoring();", "export default function Layout({ children }: { children: unknown }) {", "  return children;", "}"),
    "apps/admin/package.json": JSON.stringify({ name: "admin", private: true, dependencies: { next: adminNext, react: "19.0.0" } }),
    "apps/admin/next.config.js": "module.exports = {};\n",
    "apps/admin/app/page.tsx": PAGE,
    "apps/admin/middleware.ts": lines("export function middleware() {}", CONFIG_NODE),
    "packages/monitoring/package.json": JSON.stringify({ name: "monitoring", private: true, dependencies: { "@sentry/nextjs": SDK } }),
    "packages/monitoring/src/start.ts": lines(IMPORT_SDK, "export function startMonitoring() {", ...EDGE_ONLY("  "), "}"),
  });

  it.each([
    ["^15.5.0", "a version not read"],
    ["15.1.12", "a version that builds middleware for Edge"],
  ])("the other app on next %s (%s): set in code", (next) => {
    expect(levels(scan(workspace(next)))).toEqual(["ER-001 packages/monitoring/src/start.ts code"]);
  });

  it("the other app on next 15.5.0: listed to check (control)", () => {
    const got = scan(workspace("15.5.0"));
    expect(levels(got)).toEqual(["ER-001 packages/monitoring/src/start.ts unresolved"]);
    expect(got[0]?.reason).toMatch(/^this setup runs only when process\.env\.NEXT_RUNTIME is "edge" \(.+\), and nothing in this project was found to run on that runtime$/);
  });
});
