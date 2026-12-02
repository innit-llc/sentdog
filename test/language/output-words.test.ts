// No legal-conclusion words (violation, illegal, breach and their inflections) in the output or
// rule text: the source's strings and comments and the knowledge-base text that reaches output.

import { describe, expect, it } from "vitest";
import { FORBIDDEN, kbTexts, sourceTexts } from "./text-sources.ts";

describe("no legal-conclusion words", () => {
  it("the checker recognises the words it forbids", () => {
    for (const w of ["violation", "Violates", "illegally", "breached", "a data breach"]) expect(FORBIDDEN.test(w)).toBe(true);
    for (const w of ["violet", "legal", "breaking"]) expect(FORBIDDEN.test(w)).toBe(false);
  });
  it("source strings and comments", () => {
    expect(sourceTexts().filter((t) => FORBIDDEN.test(t.text)).map((t) => t.where)).toEqual([]);
  });
  it("knowledge-base text (evidence quotes excluded)", () => {
    expect(kbTexts().filter((t) => FORBIDDEN.test(t.text)).map((t) => t.where)).toEqual([]);
  });
});
