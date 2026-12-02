// A helper that only returns an expression is read like the expression written in place (parameters
// unknown, nested helpers alike, imported through an alias at the cost of one hop); imported values
// follow aliases and workspace packages; a spread of alternatives of arrays keeps its calls and
// shows the test as a condition. Synthetic trees only.

import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { defaultConfig } from "../../src/config/config.ts";
import { runScan } from "../../src/pipeline.ts";
import type { Finding } from "../../src/types.ts";
import { tempDir, writeTree, type TreeSpec } from "../harness/tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const SB = { "@sentry/browser": "10.51.0" };
const DSN = "https://public@o1.ingest.example.io/1";

function scan(spec: TreeSpec): readonly Finding[] {
  const root = tempDir("callres");
  dirs.push(root);
  writeTree(root, spec);
  return runScan({ target: root, config: defaultConfig(), experimental: false }).findings;
}

const brief = (fs: readonly Finding[]): string[] => fs.map((f) => `${f.ruleId} ${f.certainty} ${f.location.file}:${f.location.startLine}`);

function app(files: TreeSpec): TreeSpec {
  return {
    "package.json": JSON.stringify({ name: "app", version: "1.0.0", main: "src/main.ts", dependencies: SB }),
    "package-lock.json": JSON.stringify({ name: "app", lockfileVersion: 3, packages: { "": { name: "app", dependencies: SB }, "node_modules/@sentry/browser": { version: "10.51.0" } } }),
    "tsconfig.json": JSON.stringify({ compilerOptions: { baseUrl: ".", paths: { "~/*": ["src/*"] } } }),
    ...files,
  };
}

const MAIN = [
  'import * as Sentry from "@sentry/browser";',
  'import { recorderList } from "~/telemetry/recorders";',
  "",
  "if (window.location.hostname !== 'localhost') {",
  `  Sentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 0.2, integrations: [...recorderList()] });`,
  "}",
  "",
].join("\n");

const RECORDERS = [
  'import { replayIntegration } from "@sentry/browser";',
  "",
  "const pageAllowsRecording = () => !window.location.pathname.startsWith('/billing');",
  "",
  "export const buildRecorder = () =>",
  "  replayIntegration({",
  "    maskAllText: false,",
  "  });",
  "",
  "export function recorderList() {",
  "  return pageAllowsRecording() ? [buildRecorder()] : [];",
  "}",
  "",
].join("\n");

describe("A1: helpers that return an expression", () => {
  it("follows two levels of helpers through an alias and shows the init's and the spread's conditions", () => {
    const found = scan(app({ "src/main.ts": MAIN, "src/telemetry/recorders.ts": RECORDERS }));
    expect(brief(found)).toEqual(["SR-001 code src/telemetry/recorders.ts:7"]);
    const conds = found[0]?.conditions.map((c) => `${c.kind} ${c.location.file}:${c.location.startLine} ${c.text}`);
    expect(conds).toEqual([
      "if src/main.ts:4 window.location.hostname !== 'localhost'",
      "ternary src/telemetry/recorders.ts:11 pageAllowsRecording()",
    ]);
  });

  it("the other branch of the spread is shown as its negation", () => {
    const recorders = RECORDERS.replace("pageAllowsRecording() ? [buildRecorder()] : []", "pageAllowsRecording() ? [] : [buildRecorder()]");
    const found = scan(app({ "src/main.ts": MAIN, "src/telemetry/recorders.ts": recorders }));
    expect(brief(found)).toEqual(["SR-001 code src/telemetry/recorders.ts:7"]);
    expect(found[0]?.conditions.map((c) => c.kind)).toEqual(["if", "else"]);
  });

  it("a helper with more than one statement is not followed: the value stays where it is written, at most unresolved", () => {
    const recorders = RECORDERS.replace("export function recorderList() {\n  return", "export function recorderList() {\n  const list = 1;\n  return");
    const found = scan(app({ "src/main.ts": MAIN, "src/telemetry/recorders.ts": recorders }));
    expect(brief(found)).toEqual(["SR-001 unresolved src/telemetry/recorders.ts:7"]);
  });

  it("an async helper is not followed", () => {
    const recorders = RECORDERS.replace("export function recorderList()", "export async function recorderList()");
    const found = scan(app({ "src/main.ts": MAIN, "src/telemetry/recorders.ts": recorders }));
    expect(brief(found)).toEqual(["SR-001 unresolved src/telemetry/recorders.ts:7"]);
  });

  it("a helper assigned again is not followed", () => {
    const main = MAIN.replace('import { recorderList } from "~/telemetry/recorders";', [
      'import { replayIntegration } from "@sentry/browser";',
      "function recorderList() { return [replayIntegration({ maskAllText: false })]; }",
      "// @ts-ignore",
      "recorderList = () => [];",
    ].join("\n"));
    const found = scan(app({ "src/main.ts": main }));
    expect(found.every((f) => f.certainty !== "code")).toBe(true);
    expect(found.some((f) => f.ruleId === "SR-001")).toBe(true);
  });

  it("recursion stops and nothing is lost", () => {
    const main = MAIN.replace('import { recorderList } from "~/telemetry/recorders";', [
      'import { replayIntegration } from "@sentry/browser";',
      "const recorderList = () => (Math.random() > 0.5 ? [replayIntegration({ maskAllText: false })] : recorderList());",
    ].join("\n"));
    const found = scan(app({ "src/main.ts": main }));
    expect(brief(found).length).toBe(1);
    expect(found[0]?.ruleId).toBe("SR-001");
  });

  it("parameters stay unknown: a value passed in is never read as written", () => {
    const main = [
      'import * as Sentry from "@sentry/browser";',
      "const withMask = (mask) => Sentry.replayIntegration({ maskAllText: mask });",
      `Sentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 0.2, integrations: [withMask(false)] });`,
      "",
    ].join("\n");
    const found = scan(app({ "src/main.ts": main }));
    expect(found.filter((f) => f.ruleId === "SR-001" && f.certainty === "code")).toEqual([]);
  });
});

describe("A1-2: imported values through an alias", () => {
  it("a constant imported through a tsconfig alias is read", () => {
    const main = [
      'import * as Sentry from "@sentry/browser";',
      'import { REPLAY_OPTIONS } from "~/telemetry/options";',
      `Sentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 0.2, integrations: [Sentry.replayIntegration(REPLAY_OPTIONS)] });`,
      "",
    ].join("\n");
    const found = scan(app({ "src/main.ts": main, "src/telemetry/options.ts": "export const REPLAY_OPTIONS = {\n  maskAllText: false,\n};\n" }));
    expect(brief(found)).toEqual(["SR-001 code src/telemetry/options.ts:2"]);
  });
});
