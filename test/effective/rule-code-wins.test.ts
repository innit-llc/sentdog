// Code-wins (code, else the dashboard): an option set in code is definite; unset depends on the dashboard.
import { describe, expect, it, vi } from "vitest";
import { declaredExposed, exposedInCode, protectedInCode, settingUnder, summary } from "./rules.ts";
vi.mock("../../src/kb/lookup.ts", async (orig) => (await import("./mocks.ts")).lookupMock(orig));
vi.mock("../../src/version/semver.ts", async (orig) => (await import("./mocks.ts")).semverMock(orig));

describe("code-wins", () => {
  it("code set: code decides", () => {
    expect(summary(settingUnder({ kind: "code-wins" }, exposedInCode))).toEqual(["exposed", "code", "code"]);
    expect(summary(settingUnder({ kind: "code-wins" }, protectedInCode, declaredExposed))).toEqual(["protected", "code", "code"]);
  });
  it("unset, nothing declared: depends on the dashboard", () => {
    const s = settingUnder({ kind: "code-wins" }, null);
    expect(summary(s)).toEqual(["dashboard-dependent", "dashboard", "dashboard"]);
    expect(s.provenance).toEqual([{ kind: "dashboard", vendor: "acme", optionId: "maskInputs" }]);
  });
  it("unset, declared: the declared value counts as code, with the configuration line", () => {
    const s = settingUnder({ kind: "code-wins" }, null, declaredExposed);
    expect(summary(s)).toEqual(["exposed", "code", "declared"]);
    expect(s.provenance).toEqual([{ kind: "declared", configFile: s.provenance[0]?.kind === "declared" ? s.provenance[0].configFile : "", line: 7, key: "declared.dashboard.acme.maskInputs" }]);
  });
});
