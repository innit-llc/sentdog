// Dashboard-wins-if:<option> where the named option is a dashboard setting (its own rule dashboard-only;
// Statsig session replay: the project's privacy settings replace the rrwebConfig masking options unless
// they are at the default). Code cannot show whether the condition holds, so it may: a risky value written in
// code stays exposed on its line at "dashboard", a protective one depends on the dashboard, nothing written
// takes a risky default at "dashboard". A declared value of the condition decides it: not risky (the default)
// gives the code's own reading; risky gives the dashboard's. A non-replay concern here, so no recording switch
// caps the certainty.
import { describe, expect, it, vi } from "vitest";
import { computeEffective, computeEnablement } from "../../src/effective/effective.ts";
import type { EffectiveSetting, ResolvedValue, ToolConfig } from "../../src/types.ts";
import { config, kbDefault, kbOf, lookupKey, option, site, v, vendor } from "./fakes.ts";
vi.mock("../../src/kb/lookup.ts", async (orig) => (await import("./mocks.ts")).lookupMock(orig));
vi.mock("../../src/version/semver.ts", async (orig) => (await import("./mocks.ts")).semverMock(orig));

function setting(code: ResolvedValue | null, dashboard: Record<string, string> = {}, defaultValue: boolean = false): EffectiveSetting {
  const opts = [
    option("maskInputs", "autocapture.inputs", {
      risky: [{ op: "unset" }, { op: "equals", value: false }],
      defaults: [kbDefault("*", defaultValue)],
      dashboard: { canSet: true, precedence: "", evidence: [], rule: { kind: "dashboard-wins-if", ifOption: "privacyMode" } },
    }),
    option("privacyMode", "config.remote", { risky: [{ op: "not-equals", value: "min" }], defaults: [], dashboard: { canSet: true, precedence: "", evidence: [], rule: { kind: "dashboard-only" } } }),
  ];
  const kb = kbOf(vendor({ options: opts }));
  const s = site({ config: v.obj(code === null ? {} : { maskInputs: code }) });
  const cfg: ToolConfig = config({ dashboard: { acme: Object.fromEntries(Object.entries(dashboard).map(([k, value]) => [k, { value, line: 3 }])) } });
  const key = lookupKey("2.0.0");
  return computeEffective(s, key, kb, cfg, computeEnablement(s, key, kb, cfg)).find((e) => e.concern === "autocapture.inputs") as EffectiveSetting;
}
const summary = (s: EffectiveSetting): string => `${s.state} ${s.certainty} ${s.decidedBy.winner}`;

describe("dashboard-wins-if on a condition the dashboard holds", () => {
  it("nothing declared: a risky value written in code stays exposed at the dashboard, on its line", () => {
    const s = setting(v.lit(false, 12));
    expect(summary(s)).toBe("exposed dashboard code");
    expect(s.provenance.some((p) => p.kind === "code" && p.location.startLine === 12)).toBe(true);
  });
  it("nothing declared: a protective value written in code depends on the dashboard", () => expect(summary(setting(v.lit(true, 12)))).toBe("dashboard-dependent dashboard dashboard"));
  it("nothing declared, nothing written: the risky default is exposed at the dashboard", () => expect(summary(setting(null))).toBe("exposed dashboard dashboard"));
  it("the condition declared at its default: code decides", () => {
    expect(summary(setting(v.lit(true, 12), { privacyMode: "min" }))).toBe("protected code code");
    expect(summary(setting(v.lit(false, 12), { privacyMode: "min" }))).toBe("exposed code code");
  });
  it("the condition declared to hold: the dashboard decides (its own value declared or not)", () => {
    expect(summary(setting(v.lit(true, 12), { privacyMode: "max" }))).toBe("dashboard-dependent dashboard dashboard");
    expect(summary(setting(v.lit(false, 12), { privacyMode: "max", maskInputs: "true" }))).toBe("protected code declared");
  });
});
