// Fp_ + the first 16 hex digits of sha256(ruleId|file|whitespace-collapsed line).

import { describe, expect, it } from "vitest";
import { fingerprint } from "../../src/report/fingerprint.ts";

describe("fingerprints", () => {
  it("matches the value computed separately with the same formula", () => {
    expect(fingerprint("SR-001", "src/app.ts", "  maskAllText:   false, ")).toBe("fp_c69a8984ad687af8");
  });

  it("ignores whitespace changes and depends on rule, file and text", () => {
    const a = fingerprint("SR-001", "src/app.ts", "maskAllText: false,");
    expect(fingerprint("SR-001", "src/app.ts", "\tmaskAllText:\tfalse,\n")).toBe(a);
    expect(fingerprint("SR-002", "src/app.ts", "maskAllText: false,")).not.toBe(a);
    expect(fingerprint("SR-001", "src/other.ts", "maskAllText: false,")).not.toBe(a);
    expect(fingerprint("SR-001", "src/app.ts", "maskAllText: true,")).not.toBe(a);
    expect(a).toMatch(/^fp_[0-9a-f]{16}$/);
  });
});
