// Both-must-allow (e.g. recording needs the code and the project toggle): code or default
// refusing decides; allowing leaves it to the dashboard.
import { describe, expect, it, vi } from "vitest";
import { declaredExposed, declaredProtected, exposedInCode, protectedInCode, settingUnder, summary } from "./rules.ts";
vi.mock("../../src/kb/lookup.ts", async (orig) => (await import("./mocks.ts")).lookupMock(orig));
vi.mock("../../src/version/semver.ts", async (orig) => (await import("./mocks.ts")).semverMock(orig));

describe("both-must-allow", () => {
  it("code refuses: protected in code", () => expect(summary(settingUnder({ kind: "both-must-allow" }, protectedInCode))).toEqual(["protected", "code", "code"]));
  it("unset, the default refuses: protected by the default", () => expect(summary(settingUnder({ kind: "both-must-allow" }, null))).toEqual(["protected", "sdk-default", "sdk-default"]));
  it("code allows, nothing declared: depends on the dashboard", () => expect(summary(settingUnder({ kind: "both-must-allow" }, exposedInCode))).toEqual(["dashboard-dependent", "dashboard", "dashboard"]));
  it("code allows and the declared dashboard allows: exposed", () => expect(summary(settingUnder({ kind: "both-must-allow" }, exposedInCode, declaredExposed))).toEqual(["exposed", "code", "declared"]));
  it("code allows and the declared dashboard refuses: protected", () => expect(summary(settingUnder({ kind: "both-must-allow" }, exposedInCode, declaredProtected))).toEqual(["protected", "code", "declared"]));
});
