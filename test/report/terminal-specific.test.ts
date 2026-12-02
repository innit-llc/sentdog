// Every sentence the terminal prints is true of the scanned code and specific to the vendor. The Fix
// line names the vendor's own option and value only when the knowledge base records the change with
// evidence (else a vendor-neutral sentence); Sends lines carry the written sample rates, a partial mask
// selector, a scrubbing hook and request-data parts code turns off; Check lines say what the scan found,
// with file:line (who imports a file, the switch as written); a Check shared by several findings of one
// init is printed once, above them. Display only: findings and exit code are the same.

import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { defaultConfig } from "../../src/config/config.ts";
import { runScanChecked } from "../../src/pipeline.ts";
import { renderPrettyScan } from "../../src/report/pretty.ts";
import { remediationFor } from "../../src/report/assemble.ts";
import { loadKnowledgeBase } from "../../src/kb/load.ts";
import { RULES } from "../../src/rules/index.ts";
import { tempDir, writeTree, type TreeSpec } from "../harness/tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function project(deps: Record<string, string>, files: TreeSpec, main = "src/main.ts"): TreeSpec {
  const packages: Record<string, unknown> = { "": { name: "web", dependencies: deps } };
  for (const [n, v] of Object.entries(deps)) packages[`node_modules/${n}`] = { version: v };
  return {
    "package.json": JSON.stringify({ name: "web", private: true, main, dependencies: deps }),
    "package-lock.json": JSON.stringify({ name: "web", lockfileVersion: 3, packages }),
    ...files,
  };
}

function scan(spec: TreeSpec) {
  const root = tempDir("terminalspecific");
  dirs.push(root);
  writeTree(root, spec);
  return runScanChecked({ target: root, config: defaultConfig(), experimental: false });
}

function render(run: ReturnType<typeof scan>): string {
  return renderPrettyScan(run.report, { color: false, elapsedMs: null }, { rules: RULES, ...(run.inits === undefined ? {} : { inits: run.inits }), ...(run.notes === undefined ? {} : { notes: run.notes }) });
}

const POSTHOG = { "posthog-js": "1.420.0" };
const SENTRY = { "@sentry/react": "10.20.0" };
const DSN = "https://0123456789abcdef0123456789abcdef@o1.ingest.de.sentry.io/1";

describe("the Fix line names the vendor's own option, from the knowledge base", () => {
  const kb = loadKnowledgeBase();
  const rule = (id: string) => RULES.find((r) => r.id === id);

  it("PostHog text masking: session_recording.maskTextSelector: '*'; Sentry: maskAllText: true", () => {
    expect(remediationFor(rule("SR-001"), kb, "posthog", "replay.text", null)).toBe("Set session_recording.maskTextSelector: '*'; unmask only the elements that are known to hold no personal data.");
    expect(remediationFor(rule("SR-001"), kb, "sentry", "replay.text", null)).toBe("Set maskAllText: true in the replay integration's options; unmask only the elements that are known to hold no personal data.");
    expect(remediationFor(rule("SR-003"), kb, "posthog", "replay.media", null)).toMatch(/^Add img, video to session_recording\.blockSelector;/);
  });

  it("a vendor with no recorded fix gets the neutral sentence, which names no option", () => {
    const text = remediationFor(rule("SR-001"), kb, "hotjar", "replay.text", null);
    expect(text).toBe(rule("SR-001")?.fix?.neutral);
    expect(text).not.toMatch(/maskAllText|maskTextSelector|blockAllMedia/);
  });

  it("an option kept at other init shapes is not named at a site where code cannot set it", () => {
    const deps = { braintrust: "3.44.0" };
    const wrapper = render(scan(project(deps, { "src/main.ts": 'import OpenAI from "openai";\nimport { initLogger, wrapOpenAI } from "braintrust";\ninitLogger({ projectName: "a" });\nexport const c = wrapOpenAI(new OpenAI());\n' })));
    expect(wrapper).toContain("AI-001");
    expect(wrapper).not.toContain("noTraceIO");
    expect(wrapper).toContain(`Fix: ${rule("AI-001")?.fix?.neutral}`);
    const traced = render(scan(project(deps, { "src/main.ts": 'import { initLogger, wrapTraced } from "braintrust";\ninitLogger({ projectName: "a" });\nexport const f = wrapTraced(async (q: string) => q, { name: "f" });\n' })));
    expect(traced).toContain("Fix: Set noTraceIO: true;");
  });

  it("a preload's Fix never asks for an option on the script line: it names the code form, else the neutral sentence", () => {
    const preload = (deps: Record<string, string>, script: string) => {
      const spec = project(deps, { "src/main.js": "export const a = 1;\n" }, "src/main.js");
      spec["package.json"] = JSON.stringify({ name: "web", private: true, main: "src/main.js", scripts: { start: script }, dependencies: deps });
      return render(scan(spec));
    };
    const pl = preload({ promptlayer: "2.0.15" }, "node -r promptlayer/register src/main.js");
    expect(pl).toContain("Fix: Set PromptLayer up in code instead of preloading it (a script line cannot hold the setting) and set captureContent: false there;");
    expect(pl).not.toContain("Fix: Set captureContent: false;");
    const weave = preload({ weave: "0.16.11" }, "node --import weave/instrument src/main.js");
    expect(weave).toContain(`Fix: ${rule("AI-001")?.fix?.neutral}`);
  });

  it("an option's Sends clause is added to the Sends line when the option exposes the concern", () => {
    const deps = { "@opentelemetry/instrumentation-openai": "0.23.0" };
    const code = (v: boolean) => `import { OpenAIInstrumentation } from "@opentelemetry/instrumentation-openai";\nexport const i = new OpenAIInstrumentation({ captureMessageContent: ${v} });\n`;
    const note = kb.vendors.find((v) => v.vendor === "otel-openai")?.options.find((o) => o.id === "otel-openai.captureMessageContent")?.sends?.clause;
    expect(note).toContain("log exporter");
    const on = render(scan(project(deps, { "src/main.ts": code(true) })));
    expect(on).toMatch(/Sends, if confirmed: prompt and response text with the telemetry .*; the instrumentation emits the text as OpenTelemetry log events, so it goes out only if the app sets up a log exporter\./);
    const off = render(scan(project(deps, { "src/main.ts": code(false) })));
    expect(off).not.toContain("AI-001");
    expect(off).not.toContain("log exporter");
  });

  it("an option's Sends sentence replaces the rule's: Portkey's gateway keeps its logs, it exports no telemetry", () => {
    const out = render(scan(project({ "portkey-ai": "3.1.0" }, { "src/main.ts": 'import Portkey from "portkey-ai";\nexport const p = new Portkey({ apiKey: process.env.PORTKEY_API_KEY, debug: true });\n' })));
    expect(out).toContain("Sends prompt and response text through the Portkey gateway, which keeps each request and response in its logs.");
    expect(out).not.toContain("telemetry Portkey exports");
  });

  it("every fix in the knowledge base names its option and carries evidence", () => {
    const fixes = kb.vendors.flatMap((v) => v.options.filter((o) => o.fix !== undefined).map((o) => ({ v: v.vendor, o })));
    expect(fixes.length).toBeGreaterThan(5);
    for (const { o } of fixes) {
      expect(o.fix?.do).toContain(o.id.split(".").pop());
      expect(o.fix?.evidence.length).toBeGreaterThan(0);
    }
  });
});

describe("Sends and Check lines say what the code writes", () => {
  const run = scan(
    project(SENTRY, {
      "src/main.ts": "import './monitoring';\n",
      "src/monitoring.ts": [
        "import * as Sentry from '@sentry/react';",
        "Sentry.init({",
        `  dsn: '${DSN}',`,
        "  sendDefaultPii: true,",
        "  replaysSessionSampleRate: 0.2,",
        "  replaysOnErrorSampleRate: 1.0,",
        "  integrations: [Sentry.replayIntegration({ maskAllText: false })],",
        "  beforeSend: (event) => event,",
        "});",
        "",
      ].join("\n"),
    }),
  );
  const out = render(run);

  it("the replay finding carries the written sample rates and the Sentry fix", () => {
    // The sample rates are said once, on the vendor heading, not on each finding.
    expect(out).toContain("(20 % of sessions and 100 % of sessions with an error)");
    expect(out).not.toContain("records 20 %");
    expect(out).toContain("Fix: Set maskAllText: true in the replay integration's options");
  });

  it("an event finding names the beforeSend hook with its line, and says the scan does not run it", () => {
    expect(out).toContain("a beforeSend hook at src/monitoring.ts:8 may remove data; the scan does not run it");
  });
});

describe("a file no recognised entry loads: the Check names who imports it", () => {
  const run = scan(
    project(
      POSTHOG,
      {
        "src/main.ts": "export const x = 1;\n",
        "src/boot.ts": "import './analytics';\n",
        "src/analytics.ts": [
          "import posthog from 'posthog-js';",
          "posthog.init('phc_0123456789abcdefghijklmnopqrstuvwxyzABCDEFG', {",
          "  session_recording: { maskAllInputs: false, maskTextSelector: '.secret' },",
          "});",
          "",
        ].join("\n"),
      },
      "src/main.ts",
    ),
  );
  const out = render(run);

  it("names the importing line and does not claim the file is imported by nothing", () => {
    expect(out).toContain("src/analytics.ts is imported at src/boot.ts:1, but no entry point the scan recognises loads that file, so the scan cannot tell whether this code runs.");
    expect(out).not.toContain("not imported from any entry point");
  });

  it("an Unclear because line shared by the init's findings is printed once, above them", () => {
    const checks = out.split("\n").filter((l) => l.includes("Unclear because: src/analytics.ts is imported at"));
    expect(checks).toHaveLength(1);
    expect(out).toMatch(/PostHog set up at src\/analytics\.ts:2 · \d+ findings/);
  });

  it("a partial selector is named as partial", () => {
    expect(out).toContain("masks only '.secret'; other text is recorded");
  });
});

describe("recording switched off in code: the condition, never the leak as a fact", () => {
  const run = scan(
    project(POSTHOG, {
      "src/main.ts": [
        "import posthog from 'posthog-js';",
        "posthog.init('phc_0123456789abcdefghijklmnopqrstuvwxyzABCDEFG', {",
        "  disable_session_recording: true,",
        "  session_recording: { maskAllInputs: false },",
        "});",
        "",
      ].join("\n"),
    }),
  );
  const out = render(run);

  it("quotes the switch as written, with its line, and words the Sends line as a condition", () => {
    expect(out).toContain("disable_session_recording: true (src/main.ts:3)");
    expect(out).toContain("Sends, if recording is turned on:");
  });
});

describe("release wording: rates in the knowledge base's unit, levels are not selectors, request data per request", () => {
  const run = scan(
    project({ "@datadog/browser-rum": "7.19.0" }, {
      "src/main.ts": [
        "import { datadogRum } from '@datadog/browser-rum';",
        "datadogRum.init({ applicationId: 'app-0001', clientToken: 'pub0123456789abcdef0123456789abcdef', sessionSampleRate: 50, sessionReplaySampleRate: 20, defaultPrivacyLevel: 'allow' });",
        "",
      ].join("\n"),
    }),
  );
  const out = render(run);

  it("a rate typed as a percentage (0-100) is not multiplied again, and is a share of tracked sessions", () => {
    expect(out).toContain("replay: on (20 % of tracked sessions)");
    expect(out).not.toContain("2000 %");
  });

  it("a privacy level is not a selector: no \"masks only '<level>'\"", () => {
    expect(out).toContain("SR-001");
    expect(out).not.toContain("masks only");
  });

  it("default personal-data collection: cookies and headers go with the requests the SDK reports on, never with every event", () => {
    const sentry = render(
      scan(
        project(SENTRY, {
          "src/main.ts": ["import * as Sentry from '@sentry/react';", `Sentry.init({ dsn: "${DSN}", sendDefaultPii: true });`, ""].join("\n"),
        }),
      ),
    );
    expect(sentry).toContain("Sends user details and IP addresses with its events, and the cookies and headers of the requests it reports on, to Sentry.");
    expect(sentry).not.toContain("with every event");
  });
});
