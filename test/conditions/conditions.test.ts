// The conditions that enclose an init or a later call, outermost first, with their text and
// location: if / else, ternary, early return, && / || / ??, switch case, JSX conditional rendering,
// and the enclosing function or callback. Conditions are never classified by name.

import { describe, expect, it } from "vitest";
import type { Node as BabelNode } from "@babel/types";
import { walk } from "../../src/facts/ast.ts";
import { enclosingConditions } from "../../src/facts/conditions.ts";
import type { ConditionFact } from "../../src/types.ts";
import { project } from "../facts/helpers.ts";
import { TEST_KB } from "../facts/test-kb.ts";

/** Conditions of every `target(...)` call in the file, keyed by line. */
function conditionsOfTargets(file: string, text: string): Record<number, string[]> {
  const p = project({ [file]: text }, TEST_KB);
  const facts = p.facts(file);
  const out: Record<number, string[]> = {};
  for (const { ast } of facts.asts) {
    walk(ast.program, (n) => {
      if (n.type === "CallExpression" && n.callee.type === "Identifier" && n.callee.name === "target") {
        const line = n.loc?.start.line ?? 0;
        out[line] = enclosingConditions(ast, { file, node: n as BabelNode }).map((c: ConditionFact) => `${c.kind} ${c.text} @${c.location.startLine}:${c.location.startColumn}`);
      }
    });
  }
  return out;
}

describe("enclosing conditions", () => {
  it("collects if / else / ternary / logical operators, outermost first", () => {
    const got = conditionsOfTargets(
      "a.ts",
      [
        "if (consent.given) {", //                                    1
        "  if (region === 'eu') target();", //                         2
        "  else target();", //                                         3
        "}", //                                                        4
        "const x = isProd ? target() : null;", //                      5
        "allowed && target();", //                                     6
        "blocked || target();", //                                     7
        "maybe ?? target();", //                                       8
        "target();", //                                                9
      ].join("\n"),
    );
    expect(got).toEqual({
      2: ["if consent.given @1:5", "if region === 'eu' @2:7"],
      3: ["if consent.given @1:5", "else region === 'eu' @2:7"],
      5: ["ternary isProd @5:11"],
      6: ["logical-and allowed @6:1"],
      7: ["logical-or blocked @7:1"],
      8: ["nullish maybe @8:1"],
      9: [],
    });
  });

  it("collects early returns before the node, in every enclosing block, and switch cases", () => {
    const got = conditionsOfTargets(
      "a.js",
      [
        "function setup(user) {", //                                   1
        "  if (!user.optedIn) return;", //                             2
        "  if (window.blocked) { log(); throw new Error('x'); }", //   3
        "  if (later) { return; } else { other(); }", //               4
        "  target();", //                                              5
        "  if (after) return;", //                                     6
        "}", //                                                        7
        "switch (mode) {", //                                          8
        "  case 'full':", //                                           9
        "    target();", //                                            10
        "    break;", //                                               11
        "  default:", //                                               12
        "    target();", //                                            13
        "}", //                                                        14
      ].join("\n"),
    );
    expect(got).toEqual({
      5: ["function setup @1:1", "early-return !user.optedIn @2:7", "early-return window.blocked @3:7"],
      10: ["switch-case mode: case 'full' @9:8"],
      13: ["switch-case mode: default @12:3"],
    });
  });

  it("names the enclosing callback by its callee and a function by its name", () => {
    const got = conditionsOfTargets(
      "a.tsx",
      [
        "onConsent(() => target());", //                               1
        "useEffect(function () { target(); }, []);", //                2
        "const start = () => { target(); };", //                       3
        "window.sentryOnLoad = function () { target(); };", //         4
        "const obj = { loaded(ph) { target(); } };", //              5
        "class A { run() { target(); } }", //                           6
        "promise.then(() => { if (ok) target(); });", //               7
        "const el = <button onClick={() => target()} />;", //          8
        "export default function () { target(); }", //                 9
        "const obj2 = { cb: () => target() };", //                    10
      ].join("\n"),
    );
    expect(got).toEqual({
      1: ["callback onConsent @1:1"],
      2: ["callback useEffect @2:1"],
      3: ["function start @3:15"],
      4: ["function window.sentryOnLoad @4:23"],
      5: ["function loaded @5:15"],
      6: ["function run @6:11"],
      7: ["callback promise.then @7:1", "if ok @7:26"],
      8: ["callback onClick @8:20"],
      9: ["function default @9:16"],
      10: ["function cb @10:20"],
    });
  });

  it("marks JSX conditional rendering", () => {
    const got = conditionsOfTargets(
      "a.tsx",
      [
        "const App = () => (", //                                      1
        "  <div>", //                                                  2
        "    {enabled && <Provider client={target()} />}", //          3
        "    {mode === 'x' ? <Provider client={target()} /> : null}", // 4
        "  </div>", //                                                 5
        ");", //                                                       6
      ].join("\n"),
    );
    expect(got).toEqual({
      3: ["function App @1:13", "jsx-conditional enabled @3:6"],
      4: ["function App @1:13", "jsx-conditional mode === 'x' @4:6"],
    });
  });

  it("truncates long condition text to 120 characters and never reads names", () => {
    const long = `if (${"a".repeat(80)} && ${"b".repeat(80)}) target();`;
    const got = conditionsOfTargets("a.js", long);
    const text = (got[1]?.[0] ?? "").replace(/^if /, "").replace(/ @1:5$/, "");
    expect(text.length).toBe(120);
    expect(text.endsWith("...")).toBe(true);
    // Same shapes with different names give the same kinds: nothing is classified by name.
    const a = conditionsOfTargets("b.js", "if (hasConsent()) target();\nonConsent(() => target());");
    const b = conditionsOfTargets("c.js", "if (isTuesday()) target();\nonResize(() => target());");
    expect(a[1]?.map((s) => s.split(" ")[0])).toEqual(b[1]?.map((s) => s.split(" ")[0]));
    expect(a[2]?.map((s) => s.split(" ")[0])).toEqual(b[2]?.map((s) => s.split(" ")[0]));
  });
});
