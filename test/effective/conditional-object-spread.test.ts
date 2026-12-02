// As for arrays: a conditional spread in a
// config object (`...(c ? { a } : { b })`, `...(c && { a })`) is read on both branches; a finding
// placed at a value written in a branch shows the branch's test as a condition; keys written after
// the spread overwrite it; anything else spread stays unknown. Synthetic trees only.

import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { defaultConfig } from "../../src/config/config.ts";
import { runScan } from "../../src/pipeline.ts";
import { readPath } from "../../src/effective/value.ts";
import type { ResolvedValue, SourceLocation } from "../../src/types.ts";
import { tempDir, writeTree } from "../harness/tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const PH = { "posthog-js": "1.300.0" };

function scan(main: string, extra: Record<string, string> = {}) {
  const root = tempDir("condspread");
  dirs.push(root);
  writeTree(root, {
    "package.json": JSON.stringify({ name: "app", private: true, main: "src/main.js", dependencies: PH }),
    "package-lock.json": JSON.stringify({ name: "app", lockfileVersion: 3, packages: { "": { name: "app", dependencies: PH }, "node_modules/posthog-js": { version: "1.300.0" } } }),
    "src/main.js": main,
    ...extra,
  });
  return runScan({ target: root, config: defaultConfig(), experimental: false }).findings;
}

describe("a conditional spread of config objects", () => {
  it("reads both branches: the branch's written value is reported with its test, and the init's defaults are not made unknown", () => {
    const findings = scan(
      [
        'import posthog from "posthog-js";',
        'import { isHosted } from "./env";',
        'import { HOSTED, SELF_RUN } from "./options";',
        "const key = window.KEY;",
        "if (key) {",
        '  posthog.init(key, { api_host: "https://eu.i.posthog.com", ...(isHosted() ? HOSTED : SELF_RUN) });',
        "}",
        "",
      ].join("\n"),
      {
        "src/env.js": "export const isHosted = () => window.location.hostname.endsWith('.example.com');\n",
        "src/options.js": ["export const HOSTED = {", "  session_recording: { maskAllInputs: false },", "};", "export const SELF_RUN = { capture_pageview: false };", ""].join("\n"),
      },
    );
    const sr002 = findings.find((f) => f.ruleId === "SR-002");
    expect(sr002 && [sr002.certainty, `${sr002.location.file}:${sr002.location.startLine}`]).toEqual(["dashboard", "src/options.js:2"]);
    expect(sr002?.conditions.map((c) => [c.kind, c.text])).toContainEqual(["ternary", "isHosted()"]);
    const atInit = findings.filter((f) => f.location.file === "src/main.js");
    expect(atInit.length).toBeGreaterThan(0);
    for (const f of atInit) {
      expect(f.certainty).toBe("dashboard");
      expect(f.conditions.map((c) => c.text)).not.toContain("isHosted()");
    }
  });

  it("an unknown alternative still makes the spread unknown", () => {
    const findings = scan(['import posthog from "posthog-js";', "posthog.init(window.KEY, { ...(window.HOSTED ? window.OPTIONS : {}) });", ""].join("\n"));
    expect(findings.filter((f) => f.ruleId === "SR-002" || f.ruleId === "SR-001").every((f) => f.certainty === "unresolved")).toBe(true);
  });
});

describe("readPath over a conditional spread", () => {
  const at: SourceLocation = { file: "a.js", startLine: 1, startColumn: 1, endLine: 1, endColumn: 2 };
  const origin = { at, via: [] };
  const lit = (value: boolean): ResolvedValue => ({ kind: "literal", value, origin });
  const obj = (props: Record<string, ResolvedValue>, opaque: ResolvedValue[] = []): ResolvedValue => ({
    kind: "object",
    properties: Object.entries(props).map(([key, value]) => ({ key, value, keyAt: at })),
    opaque,
    origin,
  });
  const choice = (operator: "?:" | "&&", a: ResolvedValue, b: ResolvedValue): ResolvedValue => ({ kind: "one-of", operator, options: [a, b], testText: "c", origin });
  const unknown: ResolvedValue = { kind: "unknown", reason: "expression", text: "x", origin };

  it("a branch that sets the key gives its value; one that does not keeps the value before it", () => {
    const r = readPath(obj({ a: lit(true) }, [choice("?:", obj({ a: lit(false) }), obj({}))]), ["a"]);
    expect(r.leaves.map((l) => (l.kind === "literal" ? l.value : l.kind))).toEqual([false, true]);
    expect(r.blockers).toEqual([]);
  });

  it("`c && { a }` adds the key on one branch only; nothing else is unknown", () => {
    const r = readPath(obj({}, [choice("&&", unknown, obj({ a: lit(false) }))]), ["a"]);
    expect(r.leaves.map((l) => (l.kind === "literal" ? l.value : l.kind))).toEqual([false]);
    expect([r.blockers, r.partlyUnset]).toEqual([[], true]);
  });

  it("a branch replaces the whole value at its key (a spread is shallow)", () => {
    const r = readPath(obj({ s: obj({ a: lit(false) }) }, [choice("?:", obj({ s: obj({}) }), obj({}))]), ["s", "a"]);
    expect([r.leaves.length, r.partlyUnset]).toEqual([1, true]);
  });

  it("an alternative that is not an object or nothing blocks, as an unknown spread does", () => {
    const r = readPath(obj({}, [choice("?:", unknown, obj({}))]), ["a"]);
    expect(r.blockers.length).toBe(1);
  });
});
