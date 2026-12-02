// Dashboard-wins: the dashboard overrides code, so code alone is never definite.
import { describe, expect, it, vi } from "vitest";
import { declaredProtected, exposedInCode, settingUnder, summary } from "./rules.ts";
vi.mock("../../src/kb/lookup.ts", async (orig) => (await import("./mocks.ts")).lookupMock(orig));
vi.mock("../../src/version/semver.ts", async (orig) => (await import("./mocks.ts")).semverMock(orig));

describe("dashboard-wins", () => {
  it("code set, nothing declared: depends on the dashboard, code line kept", () => {
    const s = settingUnder({ kind: "dashboard-wins" }, exposedInCode);
    expect(summary(s)).toEqual(["dashboard-dependent", "dashboard", "dashboard"]);
    expect(s.provenance.map((p) => p.kind)).toEqual(["code", "dashboard"]);
  });
  it("declared: the declared value decides over code", () => expect(summary(settingUnder({ kind: "dashboard-wins" }, exposedInCode, declaredProtected))).toEqual(["protected", "code", "declared"]));
  it("an option the dashboard can set with no recorded rule is treated as dashboard-wins", () => expect(summary(settingUnder(null, exposedInCode))).toEqual(["dashboard-dependent", "dashboard", "dashboard"]));
});
