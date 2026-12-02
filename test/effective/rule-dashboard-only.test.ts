// Dashboard-only (masking set only in the dashboard): code is ignored.
import { describe, expect, it, vi } from "vitest";
import { declaredExposed, exposedInCode, settingUnder, summary } from "./rules.ts";
vi.mock("../../src/kb/lookup.ts", async (orig) => (await import("./mocks.ts")).lookupMock(orig));
vi.mock("../../src/version/semver.ts", async (orig) => (await import("./mocks.ts")).semverMock(orig));

describe("dashboard-only", () => {
  it("nothing declared: depends on the dashboard, even with a value in code", () => expect(summary(settingUnder({ kind: "dashboard-only" }, exposedInCode))).toEqual(["dashboard-dependent", "dashboard", "dashboard"]));
  it("declared: the declared value decides", () => expect(summary(settingUnder({ kind: "dashboard-only" }, null, declaredExposed))).toEqual(["exposed", "code", "declared"]));
});
