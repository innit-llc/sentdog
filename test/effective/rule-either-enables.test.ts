// Either-enables: code true enables, code false refuses, unset leaves it to the dashboard.
import { describe, expect, it, vi } from "vitest";
import { declaredExposed, exposedInCode, protectedInCode, settingUnder, summary } from "./rules.ts";
vi.mock("../../src/kb/lookup.ts", async (orig) => (await import("./mocks.ts")).lookupMock(orig));
vi.mock("../../src/version/semver.ts", async (orig) => (await import("./mocks.ts")).semverMock(orig));

describe("either-enables", () => {
  it("code enables: exposed in code", () => expect(summary(settingUnder({ kind: "either-enables" }, exposedInCode))).toEqual(["exposed", "code", "code"]));
  it("code refuses: protected in code, whatever is declared", () => expect(summary(settingUnder({ kind: "either-enables" }, protectedInCode, declaredExposed))).toEqual(["protected", "code", "code"]));
  it("unset: depends on the dashboard", () => expect(summary(settingUnder({ kind: "either-enables" }, null))).toEqual(["dashboard-dependent", "dashboard", "dashboard"]));
  it("unset, declared on: exposed", () => expect(summary(settingUnder({ kind: "either-enables" }, null, declaredExposed))).toEqual(["exposed", "code", "declared"]));
});
