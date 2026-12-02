// Dashboard-wins-if:<option>: the dashboard wins only when the named option is set in code.
import { describe, expect, it, vi } from "vitest";
import { v } from "./fakes.ts";
import { declaredProtected, exposedInCode, protectedInCode, settingUnder, summary } from "./rules.ts";
import { config } from "./fakes.ts";
vi.mock("../../src/kb/lookup.ts", async (orig) => (await import("./mocks.ts")).lookupMock(orig));
vi.mock("../../src/version/semver.ts", async (orig) => (await import("./mocks.ts")).semverMock(orig));

const rule = { kind: "dashboard-wins-if" as const, ifOption: "remoteId" };

describe("dashboard-wins-if", () => {
  it("the named option unset: code decides", () => expect(summary(settingUnder(rule, exposedInCode))).toEqual(["exposed", "code", "code"]));
  // A gate lowers certainty and never hides: the written risky value runs unless the dashboard carries
  // the field, so it stays exposed on its own line at "dashboard".
  it("the named option set: a risky value written in code stays exposed, capped at the dashboard", () => expect(summary(settingUnder(rule, exposedInCode, config(), { remoteId: v.lit("cfg-1", 9) }))).toEqual(["exposed", "dashboard", "code"]));
  it("the named option set: the capped finding sits at the written value", () => {
    const s = settingUnder(rule, exposedInCode, config(), { remoteId: v.lit("cfg-1", 9) });
    expect(s.provenance.some((p) => p.kind === "code" && p.location.startLine === 12)).toBe(true);
    expect(s.provenance.some((p) => p.kind === "dashboard")).toBe(true);
  });
  it("the named option set: a protective value written in code depends on the dashboard", () => expect(summary(settingUnder(rule, protectedInCode, config(), { remoteId: v.lit("cfg-1", 9) }))).toEqual(["dashboard-dependent", "dashboard", "dashboard"]));
  it("the named option set, the dashboard value declared protective: the declared value wins over the written one", () => expect(summary(settingUnder(rule, exposedInCode, declaredProtected, { remoteId: v.lit("cfg-1", 9) }))).toEqual(["protected", "code", "declared"]));
  it("the named option set from an environment variable is still set: capped at the dashboard", () => expect(settingUnder(rule, exposedInCode, config(), { remoteId: v.env("REMOTE", 9) }).certainty).toBe("dashboard"));
});
