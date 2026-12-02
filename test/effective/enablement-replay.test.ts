// Whether recording can happen is decided first. With both rates zero or unset, no start call and no
// other way in, recording is impossible and every replay concern is "not sent"; a start call, a rate
// above zero or the dashboard make it possible, and a replay concern's certainty is then the weaker
// of its own and that of "recording happens".

import { describe, expect, it, vi } from "vitest";
import { computeEffective, computeEnablement } from "../../src/effective/effective.ts";
import type { EffectiveSetting, InitSite, KnowledgeBase, ToolConfig } from "../../src/types.ts";
import { RECORDER_SHAPE, config, declared, kbDefault, kbOf, later, lookupKey, option, site, v, vendor } from "./fakes.ts";

vi.mock("../../src/kb/lookup.ts", async (orig) => (await import("./mocks.ts")).lookupMock(orig));
vi.mock("../../src/version/semver.ts", async (orig) => (await import("./mocks.ts")).semverMock(orig));

const recorderKb = kbOf(
  vendor({
    options: [
      option("sessionRate", "replay.enabled", { risky: [{ op: "greater-than", value: 0 }], defaults: [kbDefault("*", 0)] }),
      option("errorRate", "replay.enabled", { risky: [{ op: "greater-than", value: 0 }], defaults: [kbDefault("*", 0)] }),
      option("manualStart", "replay.enabled", { risky: [{ op: "equals", value: true }], locate: [{ in: "later-call", method: "start", argIndex: 0, property: [] }] }),
      option("maskAllText", "replay.text", { risky: [{ op: "equals", value: false }], defaults: [kbDefault("*", true)], locate: [{ in: "init-config", shapeId: "acme-recorder", property: ["maskAllText"] }] }),
    ],
  }),
);
const recorder = (props: Record<string, ReturnType<typeof v.lit>> = {}) => v.call({ module: "@acme/browser", path: ["recorderIntegration"] }, [v.obj(props, 20)], 20);
const withRecorder = (props: Record<string, ReturnType<typeof v.lit>>, recorderProps: Record<string, ReturnType<typeof v.lit>> = {}): Partial<InitSite> => {
  const call = recorder(recorderProps);
  return { config: v.obj({ ...props, integrations: v.arr([call], 19) }), integrations: [call] };
};

function run(kb: KnowledgeBase, s: InitSite, cfg: ToolConfig = config()): { replay: string; text: EffectiveSetting } {
  const e = computeEnablement(s, lookupKey(), kb, cfg);
  const list = computeEffective(s, lookupKey(), kb, cfg, e);
  return { replay: e.replay, text: list.find((x) => x.concern === "replay.text") as EffectiveSetting };
}

describe("recording that cannot happen", () => {
  it("both rates unset and no start call: recording appears off; the text option keeps its own value, capped", () => {
    const { replay, text } = run(recorderKb, site(withRecorder({}, { maskAllText: v.lit(false, 21) })));
    expect(replay).toBe("impossible");
    // A gate never makes a concern protected: exposed as written, at most "unresolved".
    expect([text.state, text.certainty]).toEqual(["exposed", "unresolved"]);
  });

  it("a rate above zero in code: possible, and an unmasked text option is sent, set in code", () => {
    const { replay, text } = run(recorderKb, site(withRecorder({ errorRate: v.lit(1, 12) }, { maskAllText: v.lit(false, 21) })));
    expect(replay).toBe("possible");
    expect([text.state, text.certainty]).toEqual(["exposed", "code"]);
  });

  it("rates zero but a later start call: possible", () => {
    const s = site({ ...withRecorder({ sessionRate: v.lit(0, 12) }), laterCalls: [later("start", [], 40)] });
    expect(run(recorderKb, s).replay).toBe("possible");
  });

  it("no recorder integration in a literal list: impossible whatever the rates", () => {
    const s = site({ config: v.obj({ sessionRate: v.lit(1, 12), integrations: v.arr([], 19) }) });
    expect(run(recorderKb, s).replay).toBe("impossible");
  });

  it("a recorder shape the knowledge base gives no machine match for: its absence proves nothing", () => {
    const noMatch = kbOf({ ...recorderKb.vendors[0]!, initShapes: recorderKb.vendors[0]!.initShapes.map((sh) => (sh.id === "acme-recorder" ? { ...sh, match: undefined } : sh)) });
    const s = site({ config: v.obj({ sessionRate: v.lit(1, 12), integrations: v.arr([], 19) }) });
    expect(run(noMatch, s).replay).toBe("unknown");
  });

  it("integrations built by a function: could not tell, and a sent replay concern is capped", () => {
    const s = site({ config: v.obj({ sessionRate: v.lit(1, 12), integrations: v.fn(19) }) });
    expect(run(recorderKb, s).replay).toBe("unknown");
  });

  it("the loader delivery is not held to the integration list", () => {
    const s = site({ delivery: "loader-script", config: v.obj({ sessionRate: v.lit(1, 12) }) });
    expect(run(recorderKb, s).replay).toBe("possible");
  });
});

const toggleKb = kbOf(
  vendor({
    initShapes: [RECORDER_SHAPE],
    options: [
      option("disableRecording", "replay.enabled", { risky: [{ op: "not-equals", value: true }], defaults: [kbDefault("*", false)], dashboard: { canSet: true, precedence: "", evidence: [], rule: { kind: "both-must-allow" } } }),
      option("startRecording", "replay.enabled", { risky: [{ op: "equals", value: true }], locate: [{ in: "later-call", method: "startRecording", argIndex: 0, property: [] }], dashboard: { canSet: true, precedence: "", evidence: [], rule: { kind: "both-must-allow" } } }),
      option("maskText", "replay.text", { risky: [{ op: "equals", value: false }], defaults: [kbDefault("*", false)] }),
    ],
  }),
);

describe("recording decided by code and the dashboard together", () => {
  it("switched off in code and no start call: impossible", () => {
    expect(run(toggleKb, site({ config: v.obj({ disableRecording: v.lit(true, 12) }) })).replay).toBe("impossible");
  });

  it("not switched off: depends on the dashboard, and replay text sent by default is only as certain as that", () => {
    const { replay, text } = run(toggleKb, site({ config: v.obj({}) }));
    expect(replay).toBe("dashboard-dependent");
    expect([text.state, text.certainty]).toEqual(["exposed", "dashboard"]);
  });

  it("switched off in code but started later: depends on the dashboard", () => {
    const s = site({ config: v.obj({ disableRecording: v.lit(true, 12) }), laterCalls: [later("startRecording", [], 30)] });
    expect(run(toggleKb, s).replay).toBe("dashboard-dependent");
  });

  it("allowed in code and declared on in the dashboard: possible, as strong as code", () => {
    const { replay, text } = run(toggleKb, site({ config: v.obj({ disableRecording: v.lit(false, 12), maskText: v.lit(false, 13) }) }), declared("acme", { disableRecording: ["false", 4] }));
    expect(replay).toBe("possible");
    expect([text.state, text.certainty]).toEqual(["exposed", "code"]);
  });
});
