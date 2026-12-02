// A gate lowers certainty; it never hides. When code makes the SDK or recording appear off (an off
// switch, rates 0 with no start call found, a recording switch, an integration list without the
// recorder), every finding the gate bears on is still reported, with its severity, at most "could
// not resolve", with the gate's evidence on the finding (`gate`) and an inference that says what
// was not proven. The concern's own value stays as it is. It never fails CI. A test rule that
// reports every setting shown as sent stands in for the real rules.

import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { defaultConfig } from "../../src/config/config.ts";
import { runInventory, runScan } from "../../src/pipeline.ts";
import { loadKnowledgeBase } from "../../src/kb/load.ts";
import { exitCodeFor } from "../../src/cli/exit.ts";
import { renderJson } from "../../src/report/json.ts";
import { renderPrettyInventory, renderPrettyScan } from "../../src/report/pretty.ts";
import type { Finding, Rule, RuleHit, RuleId, ScanReport } from "../../src/types.ts";
import { tempDir, writeTree } from "../harness/tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

/** Reports every concern shown as sent, at the setting's own certainty. */
const EVERY_EXPOSED: Rule = {
  id: "SR-900" as RuleId,
  title: "Test rule: every setting shown as sent",
  concern: "replay.text",
  experimental: false,
  severity: "error",
  looksAt: "",
  why: "",
  remediation: "",
  evaluate(input) {
    const hits: RuleHit[] = [];
    for (const init of input.inits) {
      for (const s of init.effective) {
        if (s.state !== "exposed") continue;
        hits.push({ ruleId: "SR-900" as RuleId, initId: init.site.id, vendor: init.site.vendor, concern: s.concern, severity: "error", certainty: s.certainty, location: init.site.location, effective: s, message: { facts: [], inferences: [] } });
      }
    }
    return hits;
  },
};

function scanTree(deps: Record<string, string>, files: Record<string, string>): ScanReport {
  const packages: Record<string, unknown> = { "": { name: "app", dependencies: deps } };
  for (const [name, version] of Object.entries(deps)) packages[`node_modules/${name}`] = { version };
  const root = tempDir("gate-caps-");
  dirs.push(root);
  writeTree(root, {
    "package.json": JSON.stringify({ name: "app", private: true, main: "src/main.js", dependencies: deps }),
    "package-lock.json": JSON.stringify({ name: "app", lockfileVersion: 3, requires: true, packages }),
    ...files,
  });
  return runScan({ target: root, config: defaultConfig(), experimental: false }, [EVERY_EXPOSED]);
}

const scan = (version: string, main: string, more: Record<string, string> = {}) => scanTree({ "@sentry/browser": version }, { "src/main.js": main, ...more });
const head = `import * as Sentry from "@sentry/browser";\nimport { replayIntegration } from "@sentry/browser";\n`;
const DSN = "https://k@o1.ingest.example.test/1";
const HIGH = new Set(["code", "sdk-default"]);
const RATES_0 = "replaysSessionSampleRate: 0, replaysOnErrorSampleRate: 0";
const of = (r: ScanReport, concern: string): Finding | undefined => r.findings.find((f) => f.concern === concern);
const shape = (r: ScanReport) => r.findings.map((f) => `${f.ruleId} ${f.concern} ${f.location.file}:${f.location.startLine} ${f.severity} ${f.effective?.state ?? ""}`).sort();

describe("the SDK appears switched off in code", () => {
  const init = (enabled: string) => `${head}Sentry.init({\n  dsn: "${DSN}",\n  enabled: ${enabled},\n  replaysSessionSampleRate: 1,\n  integrations: [replayIntegration({ maskAllText: false })],\n});\n`;
  const off = scan("10.78.0", init("false"));
  const on = scan("10.78.0", init("true"));
  it("every finding is still reported, with the same severity and the same exposed value, at most 'could not resolve'", () => {
    expect(off.findings.length).toBeGreaterThan(0);
    expect(shape(off)).toEqual(shape(on));
    expect(of(off, "replay.text")?.effective?.state).toBe("exposed");
    for (const f of off.findings) expect([f.concern, f.certainty]).toEqual([f.concern, "unresolved"]);
    expect(of(on, "replay.text")?.certainty).toBe("code");
  });
  it("the finding carries the gate and its evidence: the switch's line", () => {
    for (const f of off.findings) {
      expect(f.gate?.state).toBe("sdk-appears-off");
      expect(f.gate?.evidence.some((p) => p.kind === "code" && p.optionId === "init.enabled" && p.location.startLine === 5)).toBe(true);
      expect(f.message.inferences.some((i) => i.certainty === "unresolved" && i.text.startsWith("The SDK appears to be switched off in code (init.enabled at src/main.js:5); not proven"))).toBe(true);
    }
    for (const f of on.findings) expect(f.gate).toBeNull();
  });
  it("never fails CI, at any --fail-on", () => {
    for (const failOn of ["error", "warning", "note"] as const) expect(exitCodeFor(off.findings, failOn, [EVERY_EXPOSED])).toBe(0);
    expect(exitCodeFor(on.findings, "error", [EVERY_EXPOSED])).toBe(1);
  });
  it("JSON carries the gate on each finding and no separate list; the terminal shows it with the finding", () => {
    const json = JSON.parse(renderJson(off)) as Record<string, unknown> & { findings: { gate: { state: string } }[] };
    expect("suppressedByGate" in json).toBe(false);
    expect(json.findings.every((f) => f.gate.state === "sdk-appears-off")).toBe(true);
    const text = renderPrettyScan(off, { color: false, elapsedMs: null });
    expect(text).not.toContain("No findings.");
    expect(text).not.toContain("Not reported because");
    expect(text).toContain("Unclear because: the SDK appears switched off in code: enabled at src/main.js:5, but code the scan cannot see can switch it on.");
    const verbose = renderPrettyScan(off, { color: false, elapsedMs: null }, { verbose: true });
    expect(verbose).toContain("The SDK appears to be switched off in code (init.enabled at src/main.js:5); not proven");
  });
});

describe("recording appears to be off in code", () => {
  const report = scan("11.17.0", `${head}Sentry.init({ dsn: "${DSN}", sendDefaultPii: true, ${RATES_0}, integrations: [replayIntegration({ maskAllText: false })] });\n`);
  it("replay findings are reported at 'could not resolve' with the gate; the others as usual", () => {
    const text = of(report, "replay.text");
    expect(text?.effective?.state).toBe("exposed");
    expect([text?.certainty, text?.gate?.state]).toEqual(["unresolved", "recording-appears-off"]);
    expect(text?.message.inferences.some((i) => i.text.startsWith("Recording appears to be off in code (") && i.text.includes("not proven"))).toBe(true);
    for (const f of report.findings.filter((x) => !x.concern.startsWith("replay."))) expect(f.gate).toBeNull();
    expect(report.findings.some((f) => !f.concern.startsWith("replay.") && HIGH.has(f.certainty))).toBe(true);
  });
  it("an integration list without the recorder: the rates' own value stays exposed, capped", () => {
    const r = scan("11.17.0", `import * as Sentry from "@sentry/browser";\nSentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 1, integrations: [Sentry.feedbackIntegration()] });\n`);
    const enabled = of(r, "replay.enabled");
    expect([enabled?.effective?.state, enabled?.certainty, enabled?.gate?.state]).toEqual(["exposed", "unresolved", "recording-appears-off"]);
  });
});

describe("the inputs where the gate concluded 'off' wrongly now leave the finding visible at 'could not resolve'", () => {
  it("NEW-1: an exported replay instance started from another file, whatever the setup file is named", () => {
    for (const setup of ["lib/monitoring", "obs", "setup", "monitoring"]) {
      const lib = `import * as Sentry from "@sentry/browser";\nexport const replay = Sentry.replayIntegration({ maskAllText: false, maskAllInputs: false });\nSentry.init({ dsn: "${DSN}", ${RATES_0}, integrations: [replay] });\n`;
      const banner = `import { replay } from "./${setup}.js";\nexport function Banner() { return { onClick: () => replay.start() }; }\n`;
      const r = scanTree({ "@sentry/browser": "11.17.0" }, { "src/main.js": `import "./banner.js";\nimport "./${setup}.js";\n`, [`src/${setup}.js`]: lib, "src/banner.js": banner });
      for (const concern of ["replay.text", "replay.inputs"]) {
        const f = of(r, concern);
        expect([setup, concern, f?.effective?.state, f?.certainty]).toEqual([setup, concern, "exposed", "unresolved"]);
      }
    }
  });
  it("NEW-2: a computed member call on the client (`posthog[m](...)`) in another file", () => {
    const main = `import posthog from "posthog-js";\nimport { call } from "./dispatch.js";\nposthog.init("phc_test", { disable_session_recording: true, session_recording: { maskAllInputs: false } });\ncall("startSessionRecording");\n`;
    const dispatch = `import posthog from "posthog-js";\nexport const call = (m, ...a) => posthog[m](...a);\n`;
    const r = scanTree({ "posthog-js": "1.454.5" }, { "src/main.js": main, "src/dispatch.js": dispatch });
    const f = of(r, "replay.inputs");
    expect([f?.effective?.state, f?.certainty]).toEqual(["exposed", "unresolved"]);
    for (const x of r.findings.filter((y) => y.concern.startsWith("replay."))) expect(HIGH.has(x.certainty)).toBe(false);
  });
});

describe("positive evidence from a test-like file never counts", () => {
  it("a start call only in a test, spec or story file does not make the shipped init record", () => {
    const main = `${head}Sentry.init({ dsn: "${DSN}", ${RATES_0}, integrations: [replayIntegration({ maskAllText: false })] });\n`;
    const test = `import * as Sentry from "@sentry/browser";\nSentry.getReplay()?.start();\n`;
    for (const file of ["src/__tests__/replay.test.js", "src/replay.spec.js", "stories/replay.stories.js"]) {
      const f = of(scan("11.17.0", main, { [file]: test }), "replay.text");
      expect([file, f?.effective?.state, f?.certainty]).toEqual([file, "exposed", "unresolved"]);
      expect(JSON.stringify(f?.effective?.provenance ?? [])).not.toContain(file);
    }
  });
  it("an integration added in a test file gives the shipped init nothing at a high certainty", () => {
    const main = `import * as Sentry from "@sentry/browser";\nSentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 1, integrations: [] });\n`;
    const test = `import * as Sentry from "@sentry/browser";\nimport { replayIntegration } from "@sentry/browser";\nSentry.addIntegration(replayIntegration({ maskAllText: false }));\n`;
    const r = scan("11.17.0", main, { "src/__tests__/replay.test.js": test });
    for (const f of r.findings.filter((x) => x.concern.startsWith("replay."))) expect([f.location.file, f.concern, HIGH.has(f.certainty)]).toEqual([f.location.file, f.concern, false]);
  });
  it("the same start call in a shipped file does make it record (the gate says on, with positive evidence)", () => {
    const main = `${head}Sentry.init({ dsn: "${DSN}", ${RATES_0}, integrations: [replayIntegration({ maskAllText: false })] });\n`;
    const late = `import * as Sentry from "@sentry/browser";\nSentry.getReplay()?.start();\n`;
    // The entry imports the init's file first, so the start runs after the init.
    const pkg = JSON.stringify({ name: "app", private: true, main: "src/index.js", dependencies: { "@sentry/browser": "11.17.0" } });
    const f = of(scan("11.17.0", main, { "package.json": pkg, "src/index.js": `import "./main.js";\nimport "./late.js";\n`, "src/late.js": late }), "replay.text");
    expect([f?.effective?.state, f?.certainty, f?.gate]).toEqual(["exposed", "code", null]);
  });
});

describe("no gate: findings as usual", () => {
  it("an SDK that runs and records: replay findings at code, no gate", () => {
    const f = of(scan("11.17.0", `${head}Sentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 1, integrations: [replayIntegration({ maskAllText: false })] });\n`), "replay.text");
    expect([f?.certainty, f?.gate]).toEqual(["code", null]);
  });
});

describe("an unknown names what it rests on, in words a reader can act on", () => {
  const main = `import * as Sentry from "@sentry/browser";\nSentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 1, integrations: [Sentry.browserTracingIntegration()] });\n`;
  const root = () => {
    const r = tempDir("gate-caps-inv-");
    dirs.push(r);
    writeTree(r, {
      "package.json": JSON.stringify({ name: "app", private: true, main: "src/main.js", dependencies: { "@sentry/browser": "11.17.0" } }),
      "package-lock.json": JSON.stringify({ name: "app", lockfileVersion: 3, requires: true, packages: { "": { name: "app" }, "node_modules/@sentry/browser": { version: "11.17.0" } } }),
      "src/main.js": main,
    });
    return r;
  };
  it("(a) the finding and the inventory name the integration the knowledge base does not name", () => {
    const report = scan("11.17.0", main);
    const f = of(report, "replay.enabled");
    expect(f?.certainty).toBe("unresolved");
    expect(f?.message.inferences.some((i) => i.text.startsWith("Could not tell whether recording happens: @sentry/browser.browserTracingIntegration(...) at src/main.js:2 (an integration the knowledge base does not name"))).toBe(true);
    const inv = renderPrettyInventory(runInventory({ target: root(), config: defaultConfig(), experimental: false }).report, { color: false, elapsedMs: null });
    expect(inv).toContain("why: @sentry/browser.browserTracingIntegration(...) at src/main.js:2 (an integration the knowledge base does not name: it may record)");
  });
  it("(a) no internal shape or switch id, and an untied element is not called an expression", () => {
    const inv = renderPrettyInventory(runInventory({ target: root(), config: defaultConfig(), experimental: false }).report, { color: false, elapsedMs: null });
    const ids = loadKnowledgeBase().vendors.flatMap((x) => [...x.initShapes.map((s) => s.id), ...(x.sdkGates ?? []).map((g) => g.id)]);
    for (const id of ids) expect([id, inv.includes(id)]).toEqual([id, false]);
    expect(inv).toContain("replayIntegration(...): may be built where its config cannot be read");
    expect(inv).toContain("(code the scan could not tie to this init may set it)");
    expect(inv).not.toContain("expression could not be resolved");
  });
  it("(b) an absent start reads as an absence, not as a start written on the init's line", () => {
    const report = scan("11.17.0", `${head}Sentry.init({ dsn: "${DSN}", ${RATES_0}, integrations: [replayIntegration({ maskAllText: false })] });\n`);
    const f = of(report, "replay.text");
    expect(f?.message.inferences.some((i) => i.text.includes("no call found for replay.manualStart"))).toBe(true);
    expect(f?.message.inferences.some((i) => /replay\.manualStart at src\/main\.js/.test(i.text))).toBe(false);
  });
});
