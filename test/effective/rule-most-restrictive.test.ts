// Most-restrictive: the stricter of code and dashboard applies.
import { describe, expect, it, vi } from "vitest";
import { declaredExposed, declaredProtected, exposedInCode, protectedInCode, settingUnder, summary } from "./rules.ts";
vi.mock("../../src/kb/lookup.ts", async (orig) => (await import("./mocks.ts")).lookupMock(orig));
vi.mock("../../src/version/semver.ts", async (orig) => (await import("./mocks.ts")).semverMock(orig));

describe("most-restrictive", () => {
  it("code restricts: protected in code", () => expect(summary(settingUnder({ kind: "most-restrictive" }, protectedInCode))).toEqual(["protected", "code", "code"]));
  it("code allows, nothing declared: the dashboard may restrict", () => expect(summary(settingUnder({ kind: "most-restrictive" }, exposedInCode))).toEqual(["dashboard-dependent", "dashboard", "dashboard"]));
  it("code allows, declared restricts: protected", () => expect(summary(settingUnder({ kind: "most-restrictive" }, exposedInCode, declaredProtected))).toEqual(["protected", "code", "declared"]));
  it("code allows, declared allows: exposed", () => expect(summary(settingUnder({ kind: "most-restrictive" }, exposedInCode, declaredExposed))).toEqual(["exposed", "code", "declared"]));
});
