// The `includes` predicate: a list with an element equal to one of the given values (Bugsnag's
// `enabledBreadcrumbTypes` holding 'user'; Jitsu's identity cookie lists later). A default list in the
// knowledge base is read the same way as a written one.

import { describe, expect, it } from "vitest";
import { evalPredicate, syntheticValue } from "../../src/effective/value.ts";
import { validateKbVendor } from "../../src/kb/schema.ts";
import { loadKnowledgeBase } from "../../src/kb/load.ts";
import type { ResolvedValue, RiskyPredicate, SourceLocation } from "../../src/types.ts";

const at: SourceLocation = { file: "a.ts", startLine: 1, startColumn: 1, endLine: 1, endColumn: 1 };
const origin = { at, via: [] };
const USER: RiskyPredicate = { op: "includes", values: ["user"] };
const v = (x: unknown): ResolvedValue => syntheticValue(x, at);
const unknown: ResolvedValue = { kind: "unknown", reason: "expression", text: "types", origin };

describe("includes", () => {
  it("holds for a list with an element equal to one of the values, default lists included", () => {
    expect(evalPredicate(USER, v(["error", "user"]))).toBe(true);
    expect(evalPredicate(USER, v(["navigation", "request", "process", "log", "user", "state", "error", "manual"]))).toBe(true);
    expect(evalPredicate({ op: "includes", values: ["_ga", "_fbp"] }, v(["_fbp"]))).toBe(true);
  });

  it("is false for a list of literals holding none of them, an empty list and a value that is no list", () => {
    expect(evalPredicate(USER, v(["error", "navigation"]))).toBe(false);
    expect(evalPredicate(USER, v([]))).toBe(false);
    expect(evalPredicate(USER, v(null))).toBe(false);
    expect(evalPredicate(USER, v(undefined))).toBe(false);
    expect(evalPredicate(USER, v("user"))).toBe(false);
  });

  it("is undecided for an element or a value the scan cannot read, unless a literal element holds", () => {
    expect(evalPredicate(USER, { kind: "array", elements: [v("error"), unknown], origin })).toBeNull();
    expect(evalPredicate(USER, { kind: "array", elements: [unknown, v("user")], origin })).toBe(true);
    expect(evalPredicate(USER, unknown)).toBeNull();
    expect(evalPredicate(USER, { kind: "env", name: "TYPES", source: "process.env", origin })).toBeNull();
  });

  it("is checked by the schema: a non-empty list of scalars", () => {
    const base = loadKnowledgeBase().vendors.find((x) => x.vendor === "bugsnag");
    if (base === undefined) throw new Error("bugsnag");
    const withRisky = (risky: unknown) => {
      const copy = JSON.parse(JSON.stringify(base)) as { options: { id: string; risky?: unknown }[] };
      const o = copy.options.find((x) => x.id === "bugsnag.enabledBreadcrumbTypes.user");
      if (o === undefined) throw new Error("option");
      o.risky = risky;
      return validateKbVendor(copy).filter((e) => e.pointer.includes("risky"));
    };
    expect(withRisky([{ op: "includes", values: ["user"] }])).toEqual([]);
    expect(withRisky([{ op: "includes", values: [] }]).length).toBe(1);
    expect(withRisky([{ op: "includes", values: [["user"]] }]).length).toBe(1);
    expect(withRisky([{ op: "includes", value: "user" }]).length).toBeGreaterThan(0);
  });
});
