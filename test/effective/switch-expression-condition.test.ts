// A knowledge-base switch that stops recording or the SDK, written as an expression, is a run-time
// condition: the concerns read it as the alternative where nothing is stopped, and the gate shows
// the condition. It is never "unknown" for that reason alone, and a literal keeps its earlier
// reading. Synthetic trees only.

import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { defaultConfig } from "../../src/config/config.ts";
import { runInventory } from "../../src/pipeline.ts";
import { tempDir, writeTree } from "../harness/tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const PH = { "posthog-js": "1.300.0" };

function inventory(options: string) {
  const root = tempDir("switch-expr");
  dirs.push(root);
  writeTree(root, {
    "package.json": JSON.stringify({ name: "app", version: "1.0.0", main: "src/main.js", dependencies: PH }),
    "package-lock.json": JSON.stringify({ name: "app", lockfileVersion: 3, packages: { "": { name: "app", dependencies: PH }, "node_modules/posthog-js": { version: "1.300.0" } } }),
    "src/main.js": `import posthog from "posthog-js";\nconst REPLAY_ON = process.env.NEXT_PUBLIC_REPLAY === "1";\nposthog.init("phc_k", {\n  api_host: "https://eu.i.posthog.com",\n${options}\n});\n`,
  });
  const init = runInventory({ target: root, config: defaultConfig(), experimental: false }).report.inits[0];
  if (init === undefined) throw new Error("no init");
  const setting = (c: string) => init.effective.find((s) => s.concern === c);
  return { init, setting };
}

describe("C3: an expression-valued off switch is a shown condition", () => {
  it("the recording switch: recording depends on the dashboard, as with the switch written false, and the condition is in the evidence", () => {
    const expr = inventory("  disable_session_recording: !REPLAY_ON,");
    const literal = inventory("  disable_session_recording: false,");
    expect(expr.init.enablement.replay).toBe("dashboard-dependent");
    expect(`${expr.setting("replay.enabled")?.state} ${expr.setting("replay.enabled")?.certainty}`).toBe(`${literal.setting("replay.enabled")?.state} ${literal.setting("replay.enabled")?.certainty}`);
    expect(expr.init.enablement.provenance.some((p) => p.kind === "code" && p.optionId === "disable_session_recording" && p.location.startLine === 5)).toBe(true);
  });

  it("the switch written true keeps its earlier reading (recording appears off, capped)", () => {
    const on = inventory("  disable_session_recording: true,");
    expect(on.init.enablement.replay).toBe("impossible");
  });

  it("an opt-out-by-default switch written as an expression makes the SDK conditional, never unknown", () => {
    const expr = inventory("  opt_out_capturing_by_default: !REPLAY_ON,");
    expect(expr.init.enablement.sdk).toBe("conditional");
    expect(expr.setting("consent.startup")?.state).toBe("exposed");
  });
});
