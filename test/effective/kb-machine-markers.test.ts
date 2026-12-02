// Knowledge-base machine fields read by the effective stage. `inertWhen` (an option the SDK does
// not apply while another is exposed) and `absent` rows (the option does not exist, or is ignored,
// in a range: the version-range class caps a value written there, and a call whose presence is the
// option). Synthetic trees only.

import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { defaultConfig } from "../../src/config/config.ts";
import { runInventory } from "../../src/pipeline.ts";
import type { Concern } from "../../src/types.ts";
import { tempDir, writeTree } from "../harness/tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function setting(pkg: string, version: string, main: string, shapeId: string, concern: Concern) {
  const deps = { [pkg]: version };
  const root = tempDir("kbmachine");
  dirs.push(root);
  writeTree(root, {
    "package.json": JSON.stringify({ name: "app", version: "1.0.0", main: "src/main.js", dependencies: deps }),
    "package-lock.json": JSON.stringify({ name: "app", lockfileVersion: 3, packages: { "": { name: "app", dependencies: deps }, [`node_modules/${pkg}`]: { version } } }),
    "src/main.js": main,
  });
  const init = runInventory({ target: root, config: defaultConfig(), experimental: false }).report.inits.find((i) => i.site.shapeId === shapeId);
  return init?.effective.find((e) => e.concern === concern);
}

const DSN = "https://public@o1.ingest.example.io/1";
const sentry = (integration: string, after = "", rate = 0) => `import * as Sentry from "@sentry/browser";\nconst replay = ${integration};\nSentry.init({ dsn: "${DSN}", replaysSessionSampleRate: ${rate}, integrations: [replay] });\n${after}`;
const absentNote = (s: ReturnType<typeof setting>) => (s?.provenance ?? []).some((p) => p.kind === "unresolved" && p.reason.includes("does not exist or is ignored"));

describe("inertWhen: Sentry maskAttributes while maskAllText is false (7.73.0-10.50.0)", () => {
  it("exposes replay.attributes as certainly as maskAllText inside the range", () => {
    const s = setting("@sentry/browser", "10.30.0", sentry("Sentry.replayIntegration({ maskAllText: false })", "", 0.1), "sentry-init", "replay.attributes");
    expect([s?.state, s?.certainty]).toEqual(["exposed", "code"]);
  });
  it("does nothing from 10.51.0, or while maskAllText keeps its default", () => {
    expect(setting("@sentry/browser", "10.51.0", sentry("Sentry.replayIntegration({ maskAllText: false })", "", 0.1), "sentry-init", "replay.attributes")?.state).not.toBe("exposed");
    expect(setting("@sentry/browser", "10.30.0", sentry("Sentry.replayIntegration({})", "", 0.1), "sentry-init", "replay.attributes")?.state).not.toBe("exposed");
  });
});

describe("absent rows", () => {
  const ph = (version: string) =>
    setting("posthog-js", version, `import posthog from "posthog-js";\nposthog.init("phc_abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG", { session_recording: { maskAllElementAttributes: false } });\n`, "posthog-init", "replay.attributes");
  it("a value written for an option the version does not have is kept, at most unresolved", () => {
    const s = ph("1.300.0");
    expect(absentNote(s)).toBe(true);
    expect(s?.certainty).not.toBe("code");
  });
  it("the same value on a version that has the option keeps its certainty", () => {
    expect(absentNote(ph("1.450.0"))).toBe(false);
  });
  it("a call that does nothing in the version (Sentry 7.x flush) is at most unresolved; from 8.x it is not capped", () => {
    const v7 = setting("@sentry/browser", "7.120.4", sentry("new Sentry.Replay()", "replay.flush();\n"), "sentry-init", "replay.enabled");
    const v8 = setting("@sentry/browser", "8.55.2", sentry("Sentry.replayIntegration()", "replay.flush();\n"), "sentry-init", "replay.enabled");
    expect(absentNote(v7)).toBe(true);
    expect(v7?.certainty).not.toBe("code");
    expect(absentNote(v8)).toBe(false);
    expect((v8?.provenance ?? []).some((p) => p.kind === "code" && p.optionId === "replay.flushStart")).toBe(true);
  });
});
