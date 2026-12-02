// Two readings of the Next.js Edge runtime, each giving what a scan that reads nothing of `register` gives where the
// scan cannot tell:
// - which app loads a file is not told by folders: a setup read from the top of its file as running only on Edge is
//   held only when no project of the scanned folder shows an Edge entry. One Edge entry anywhere, and such a setup
//   outside `register` is set in code. A setup in `register` is still read by the app of its instrumentation file,
//   the app Next.js calls it for.
// - Next.js reads a runtime only from `export const` (its build skips an exported declaration that is not `const`): a
//   `let` or `var` export sets no runtime, so the default applies (a middleware on Edge, a route on Node.js).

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
const LAYOUT = (lib: string): string => lines(`import "${lib}";`, "export default function Layout({ children }: { children: unknown }) {", "  return children;", "}");
const EDGE_FILE = lines(IMPORT_SDK, ...EDGE_ONLY(""), "export {};");
const NEXT_CONFIG = "module.exports = {};\n";
const pkg = (name: string, deps: Record<string, Record<string, string>>, extra: Record<string, unknown> = {}): string => JSON.stringify({ name, private: true, ...extra, ...deps });
const APP_DEPS = (next: string): Record<string, Record<string, string>> => ({ dependencies: { next, "@sentry/nextjs": SDK, react: "19.0.0" } });

interface Row {
  rule: string;
  file: string;
  certainty: string;
  reason: string | null;
}

function scan(files: TreeSpec): Row[] {
  const root = tempDir("edge-hold-target");
  dirs.push(root);
  writeTree(root, files);
  const report = runScan({ target: root, config: defaultConfig(), experimental: false });
  return report.findings
    .filter((f) => f.ruleId === "ER-001")
    .map((f) => ({ rule: f.ruleId, file: f.location.file, certainty: f.certainty, reason: f.reachability.reason }))
    .sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
}
const levels = (rows: readonly Row[]): string[] => rows.map((r) => `${r.rule} ${r.file} ${r.certainty}`);
const NOTHING_ON_EDGE = /^this setup runs only when process\.env\.NEXT_RUNTIME is "edge" \(.+\), and nothing in this project was found to run on that runtime$/;

describe("a setup read from the top of its file as running only on Edge is held only when no project of the target shows an Edge entry", () => {
  const NEXT = "15.3.0";
  // An app at the top with a nested app in docs/; the top app's layout imports lib/sentry-edge.ts.
  const nested = (docsMiddleware: string | null): TreeSpec => ({
    "package.json": pkg("site", APP_DEPS(NEXT)),
    "next.config.js": NEXT_CONFIG,
    "app/page.tsx": PAGE,
    "app/layout.tsx": LAYOUT("../lib/sentry-edge"),
    "lib/sentry-edge.ts": EDGE_FILE,
    "docs/package.json": pkg("docs", APP_DEPS(NEXT)),
    "docs/next.config.js": NEXT_CONFIG,
    "docs/app/page.tsx": PAGE,
    ...(docsMiddleware === null ? {} : { "docs/middleware.ts": docsMiddleware }),
  });

  it("a nested app's middleware imports the parent app's file: set in code", () => {
    expect(levels(scan(nested(lines('import "../lib/sentry-edge";', "export function middleware() {}"))))).toEqual(["ER-001 lib/sentry-edge.ts code"]);
  });

  it("a nested app's middleware imports nothing of the parent app: set in code too (folders cannot tell which app loads a file)", () => {
    expect(levels(scan(nested("export function middleware() {}\n")))).toEqual(["ER-001 lib/sentry-edge.ts code"]);
  });

  it("no middleware anywhere: listed to check (control)", () => {
    const got = scan(nested(null));
    expect(levels(got)).toEqual(["ER-001 lib/sentry-edge.ts unresolved"]);
    expect(got[0]?.reason).toMatch(NOTHING_ON_EDGE);
  });

  it("an app's middleware imports a file of a sibling app: set in code", () => {
    const files: TreeSpec = {
      "package.json": pkg("workspace", {}, { workspaces: ["apps/*"] }),
      "apps/web/package.json": pkg("web", APP_DEPS(NEXT)),
      "apps/web/next.config.js": NEXT_CONFIG,
      "apps/web/app/page.tsx": PAGE,
      "apps/web/app/layout.tsx": LAYOUT("../lib/sentry-edge"),
      "apps/web/lib/sentry-edge.ts": EDGE_FILE,
      "apps/admin/package.json": pkg("admin", APP_DEPS(NEXT)),
      "apps/admin/next.config.js": NEXT_CONFIG,
      "apps/admin/app/page.tsx": PAGE,
      "apps/admin/middleware.ts": lines('import "../web/lib/sentry-edge";', "export function middleware() {}"),
    };
    expect(levels(scan(files))).toEqual(["ER-001 apps/web/lib/sentry-edge.ts code"]);
  });

  // A workspace: apps/web's middleware imports a file of packages/observability, which declares next for development.
  const workspace = (own: TreeSpec): TreeSpec => ({
    "package.json": pkg("workspace", {}, { workspaces: ["apps/*", "packages/*"] }),
    "apps/web/package.json": pkg("web", APP_DEPS(NEXT)),
    "apps/web/next.config.js": NEXT_CONFIG,
    "apps/web/app/page.tsx": PAGE,
    "apps/web/middleware.ts": lines('import "../../packages/observability/src/edge";', "export function middleware() {}"),
    "packages/observability/package.json": pkg("observability", { dependencies: { "@sentry/nextjs": SDK }, devDependencies: { next: NEXT } }),
    "packages/observability/src/edge.ts": EDGE_FILE,
    ...own,
  });
  it.each([
    ["a next.config.js", { "packages/observability/next.config.js": NEXT_CONFIG }],
    ["a src/pages directory", { "packages/observability/src/pages/sign-in.tsx": "export function SignIn() {\n  return null;\n}\n" }],
    ["an app directory", { "packages/observability/app/helpers.ts": "export const helper = 1;\n" }],
    ["none of these (control)", {}],
  ])("a package holding %s, imported by an app's middleware: set in code", (_name, own) => {
    expect(levels(scan(workspace(own)))).toEqual(["ER-001 packages/observability/src/edge.ts code"]);
  });

  it("a setup in register keeps the app of its instrumentation file: listed to check although another app shows an Edge entry (control)", () => {
    const files: TreeSpec = {
      "package.json": pkg("workspace", {}, { workspaces: ["apps/*"] }),
      "apps/web/package.json": pkg("web", APP_DEPS(NEXT)),
      "apps/web/next.config.js": NEXT_CONFIG,
      "apps/web/app/page.tsx": PAGE,
      "apps/web/instrumentation.ts": lines(IMPORT_SDK, "export async function register() {", ...EDGE_ONLY("  "), "}"),
      "apps/admin/package.json": pkg("admin", APP_DEPS(NEXT)),
      "apps/admin/next.config.js": NEXT_CONFIG,
      "apps/admin/app/page.tsx": PAGE,
      "apps/admin/middleware.ts": "export function middleware() {}\n",
    };
    const got = scan(files);
    expect(levels(got)).toEqual(["ER-001 apps/web/instrumentation.ts unresolved"]);
    expect(got[0]?.reason).toMatch(/^register runs this setup only when process\.env\.NEXT_RUNTIME is "edge" \(.+\), and nothing in this project was found to run on that runtime$/);
  });
});

describe("Next.js reads a runtime only from export const", () => {
  // One app on Next.js 15.5.0, the first version that runs a middleware choosing nodejs on Node.js without a flag.
  const APP: TreeSpec = {
    "package.json": pkg("app", APP_DEPS("15.5.0")),
    "package-lock.json": JSON.stringify({
      name: "app",
      lockfileVersion: 3,
      packages: { "": { name: "app", ...APP_DEPS("15.5.0") }, "node_modules/@sentry/nextjs": { version: SDK }, "node_modules/next": { version: "15.5.0" }, "node_modules/react": { version: "19.0.0" } },
    }),
    "next.config.js": NEXT_CONFIG,
    "app/page.tsx": PAGE,
  };
  const REGISTER_EDGE_SETUP = { "instrumentation.ts": lines(IMPORT_SDK, "export async function register() {", ...EDGE_ONLY("  "), "}") };
  const MIDDLEWARE = (...exports: string[]): TreeSpec => ({ "middleware.ts": lines('import { NextResponse } from "next/server";', "export function middleware() {", "  return NextResponse.next();", "}", ...exports) });

  it.each([
    ["export let config", 'export let config = { runtime: "nodejs", matcher: ["/account/:path*"] };'],
    ["export var config", 'export var config = { runtime: "nodejs" };'],
    ["export let runtime", 'export let runtime = "nodejs";'],
    ["export var runtime", 'export var runtime = "nodejs";'],
  ])("a middleware choosing nodejs through %s still runs on Edge: a setup in register on Edge is set in code", (_name, exported) => {
    expect(levels(scan({ ...APP, ...REGISTER_EDGE_SETUP, ...MIDDLEWARE(exported) }))).toEqual(["ER-001 instrumentation.ts code"]);
  });

  it("export const config choosing nodejs: no Edge entry, listed to check (control)", () => {
    expect(levels(scan({ ...APP, ...REGISTER_EDGE_SETUP, ...MIDDLEWARE('export const config = { runtime: "nodejs" };') }))).toEqual(["ER-001 instrumentation.ts unresolved"]);
  });

  const EDGE_IMPORT = {
    "instrumentation.ts": lines("export async function register() {", '  if (process.env.NEXT_RUNTIME === "edge") await import("./sentry.edge.config");', "}"),
    "sentry.edge.config.ts": lines(IMPORT_SDK, ...INIT("")),
  };
  const ROUTE = (exported: string): TreeSpec => ({ "app/api/og/route.ts": lines(exported, 'export function GET() {', '  return new Response("x");', "}") });

  it.each(["export let runtime", "export var runtime"])("a route with %s = \"edge\" runs on Node.js: the edge config is not raised to set in code", (decl) => {
    const got = scan({ ...APP, ...EDGE_IMPORT, ...ROUTE(`${decl} = "edge";`) });
    expect(levels(got)).toEqual(["ER-001 sentry.edge.config.ts unresolved"]);
  });

  it("a route with export const runtime = \"edge\": an Edge entry, the edge config is set in code (control)", () => {
    expect(levels(scan({ ...APP, ...EDGE_IMPORT, ...ROUTE('export const runtime = "edge";') }))).toEqual(["ER-001 sentry.edge.config.ts code"]);
  });
});
