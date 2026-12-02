// The `omits` predicate: a list that lacks one of the given values (a mask attribute list that leaves
// out an attribute every verified default masks). A default list in the knowledge base is read the
// same way as a written one.

import { describe, expect, it } from "vitest";
import { evalPredicate, syntheticValue } from "../../src/effective/value.ts";
import type { ResolvedValue, RiskyPredicate, SourceLocation } from "../../src/types.ts";

const at: SourceLocation = { file: "a.ts", startLine: 1, startColumn: 1, endLine: 1, endColumn: 1 };
const origin = { at, via: [] };
const DEFAULTS: RiskyPredicate = { op: "omits", values: ["title", "placeholder"] };
const v = (x: unknown): ResolvedValue => syntheticValue(x, at);
const unknown: ResolvedValue = { kind: "unknown", reason: "expression", text: "attrs", origin };

describe("omits", () => {
  it("holds for a list of literals that lacks one of the values, the empty list included", () => {
    expect(evalPredicate(DEFAULTS, v(["placeholder"]))).toBe(true);
    expect(evalPredicate(DEFAULTS, v(["aria-label"]))).toBe(true);
    expect(evalPredicate(DEFAULTS, v([]))).toBe(true);
  });

  it("is false for a list holding every value (default lists included) and for a value that is no list", () => {
    expect(evalPredicate(DEFAULTS, v(["title", "placeholder"]))).toBe(false);
    expect(evalPredicate(DEFAULTS, v(["title", "placeholder", "aria-label"]))).toBe(false);
    expect(evalPredicate(DEFAULTS, v(undefined))).toBe(false);
    expect(evalPredicate(DEFAULTS, v("title"))).toBe(false);
  });

  it("is undecided where an element or the value cannot be read and a value is missing from the rest", () => {
    expect(evalPredicate(DEFAULTS, { kind: "array", elements: [v("title"), unknown], origin })).toBeNull();
    expect(evalPredicate(DEFAULTS, { kind: "array", elements: [v("title"), v("placeholder"), unknown], origin })).toBe(false);
    expect(evalPredicate(DEFAULTS, unknown)).toBeNull();
  });
});
