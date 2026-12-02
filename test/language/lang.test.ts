// (and the language policy): output and rule text are English. No CJK character in the
// source's strings and comments or in the knowledge-base text (evidence quotes excluded); a detector
// pattern for non-English content would be the one exception, and there is none yet.

import { describe, expect, it } from "vitest";
import { kbTexts, sourceTexts } from "./text-sources.ts";

const CJK = /[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef\uac00-\ud7af]/u;

describe("English only", () => {
  it("the checker recognises CJK text", () => {
    expect(CJK.test("\u8a2d\u5b9a")).toBe(true);
    expect(CJK.test("settings")).toBe(false);
  });
  it("source strings and comments", () => {
    expect(sourceTexts().filter((t) => CJK.test(t.text)).map((t) => t.where)).toEqual([]);
  });
  it("knowledge-base text (evidence quotes excluded)", () => {
    expect(kbTexts().filter((t) => CJK.test(t.text)).map((t) => t.where)).toEqual([]);
  });
});
