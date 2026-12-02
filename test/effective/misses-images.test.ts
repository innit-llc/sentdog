// SR-003: a block selector written in code
// replaces the project's, so one that selects no image (no comma-separated part is `img`, `*` or a
// broad selector) leaves every image recorded.

import { describe, expect, it } from "vitest";
import { evalPredicate } from "../../src/effective/value.ts";
import type { ResolvedValue, SourceLocation } from "../../src/types.ts";

describe("A8: a block selector that selects no image (misses-images)", () => {
  const at: SourceLocation = { file: "a.js", startLine: 1, startColumn: 1, endLine: 1, endColumn: 2 };
  const str = (value: string | null): ResolvedValue => ({ kind: "literal", value, origin: { at, via: [] } });
  const misses = (v: ResolvedValue) => evalPredicate({ op: "misses-images" }, v);

  it("is true when no comma-separated part is img, * or a broad selector", () => {
    expect(misses(str("input[data-private], [data-secret] textarea"))).toBe(true);
    expect(misses(str("iframe.embed"))).toBe(true);
    expect(misses(str("img.avatar"))).toBe(true);
  });

  it("is false when a part is img or *, or the selector is broad; not compared when empty or not a string", () => {
    expect(misses(str("[data-private], IMG , video"))).toBe(false);
    expect(misses(str("video, *"))).toBe(false);
    expect(misses(str("body"))).toBe(false);
    expect(misses(str(null))).toBe(false);
    expect(misses(str("  "))).toBe(null);
    expect(misses({ kind: "unknown", reason: "expression", text: "x", origin: { at, via: [] } })).toBe(null);
  });
});
