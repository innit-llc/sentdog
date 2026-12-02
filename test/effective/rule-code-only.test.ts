// Code-only (e.g. a replay masking option the dashboard cannot change): code, else the SDK default.
import { describe, expect, it, vi } from "vitest";
import { declaredExposed, exposedInCode, settingUnder, summary } from "./rules.ts";
vi.mock("../../src/kb/lookup.ts", async (orig) => (await import("./mocks.ts")).lookupMock(orig));
vi.mock("../../src/version/semver.ts", async (orig) => (await import("./mocks.ts")).semverMock(orig));

describe("code-only", () => {
  it("code decides", () => expect(summary(settingUnder({ kind: "code-only" }, exposedInCode))).toEqual(["exposed", "code", "code"]));
  it("unset: the SDK default decides", () => expect(summary(settingUnder({ kind: "code-only" }, null))).toEqual(["protected", "sdk-default", "sdk-default"]));
  it("a declared dashboard value is ignored", () => expect(summary(settingUnder({ kind: "code-only" }, null, declaredExposed))).toEqual(["protected", "sdk-default", "sdk-default"]));
});
