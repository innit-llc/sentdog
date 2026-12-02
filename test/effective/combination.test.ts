// An option's default matters only when what activates it is present, and an unknown nobody wrote
// never turns a decided concern into "could not tell". The three lines of the parent's smoke run,
// and the shapes around them (written values are never dropped, only capped).

import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { defaultConfig } from "../../src/config/config.ts";
import { runInventory } from "../../src/pipeline.ts";
import type { Concern, EffectiveSetting } from "../../src/types.ts";
import { tempDir, writeTree } from "../harness/tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function tree(deps: Record<string, string>, files: Record<string, string>): string {
  const packages: Record<string, unknown> = { "": { name: "app", dependencies: deps } };
  for (const [n, v] of Object.entries(deps)) packages[`node_modules/${n}`] = { version: v };
  const root = tempDir("combination");
  dirs.push(root);
  writeTree(root, {
    "package.json": JSON.stringify({ name: "app", version: "1.0.0", main: "src/main.js", dependencies: deps }),
    "package-lock.json": JSON.stringify({ name: "app", lockfileVersion: 3, packages }),
    ...files,
  });
  return root;
}

function settings(deps: Record<string, string>, main: string, posthogDashboard: Record<string, string> = {}): Map<Concern, EffectiveSetting> {
  const base = defaultConfig();
  const dashboard = Object.fromEntries(Object.entries(posthogDashboard).map(([k, value]) => [k, { value, line: 1 }]));
  const config = Object.keys(dashboard).length === 0 ? base : { ...base, declared: { ...base.declared, dashboard: { posthog: dashboard } } };
  const run = runInventory({ target: tree(deps, { "src/main.js": main }), config, experimental: false });
  const init = run.report.inits[0];
  if (init === undefined) throw new Error("no init found");
  return new Map(init.effective.map((s) => [s.concern, s]));
}

const SB = { "@sentry/browser": "10.30.0" };
const DSN = "https://public@o1.ingest.example.io/1";
const sentry = (integrations: string, extra = ""): string =>
  `import * as Sentry from "@sentry/browser";\nSentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 0.2, ${extra}integrations: [${integrations}] });\n`;
const brief = (s: EffectiveSetting | undefined): string => `${s?.state} ${s?.certainty}`;

describe("replay bodies and headers matter only with a non-empty networkDetailAllowUrls (15a)", () => {
  it("the default networkCaptureBodies with no allow-list: bodies are not kept (smoke line a)", () => {
    expect(brief(settings(SB, sentry("Sentry.replayIntegration({ maskAllText: false, blockAllMedia: false })")).get("replay.network.bodies"))).toBe("protected sdk-default");
  });
  it("an allow-list written in code activates the default", () => {
    const s = settings(SB, sentry('Sentry.replayIntegration({ networkDetailAllowUrls: ["/api"] })')).get("replay.network.bodies");
    expect(s?.state).toBe("exposed");
    expect(s?.exposedBy).toContain("replay.networkCaptureBodies");
  });
  it("a risky value written with no allow-list stays reported, at could-not-resolve, and says what it waits for", () => {
    const s = settings(SB, sentry('Sentry.replayIntegration({ networkRequestHeaders: ["Authorization"] })')).get("replay.network.headers");
    expect(brief(s)).toBe("exposed unresolved");
    expect(s?.provenance.some((p) => p.kind === "unresolved" && p.reason.includes("takes effect only when replay.networkDetailAllowUrls"))).toBe(true);
  });
  it("an allow-list that cannot be read: bodies are at most could-not-resolve", () => {
    const s = settings(SB, sentry("Sentry.replayIntegration({ networkDetailAllowUrls: window.ALLOW })")).get("replay.network.bodies");
    expect(s?.certainty).toBe("unresolved");
  });
  it("an init with no replay integration at all: the default body capture is not exposed either", () => {
    const s = settings(SB, `import * as Sentry from "@sentry/browser";\nSentry.init({ dsn: "${DSN}", sendDefaultPii: true });\n`).get("replay.network.bodies");
    expect(s?.state).not.toBe("exposed");
  });
});

describe("an integration's default matters only when the integration is added (15b)", () => {
  it("no httpClientIntegration or requestDataIntegration: request data is not shown as sent by default (smoke line b)", () => {
    const s = settings(SB, sentry("Sentry.replayIntegration()")).get("event.payload");
    expect(s?.state).not.toBe("exposed");
    expect(s?.state).not.toBe("unknown");
  });
  it("httpClientIntegration added in code: exposed, set in code", () => {
    expect(brief(settings(SB, sentry("Sentry.httpClientIntegration()")).get("event.payload"))).toBe("exposed code");
  });
  it("an integration list that cannot be read keeps it open", () => {
    expect(settings(SB, sentry("...window.extraIntegrations")).get("event.payload")?.state).toBe("unknown");
  });
  it("a canvas recorder that is not added: canvas is not recorded; added: it is", () => {
    expect(settings(SB, sentry("Sentry.replayIntegration()")).get("replay.canvas")?.state).toBe("protected");
    expect(settings(SB, sentry("Sentry.replayIntegration(), Sentry.replayCanvasIntegration()")).get("replay.canvas")?.state).toBe("exposed");
  });
});

describe("an option nobody wrote with no verified default does not decide (15c)", () => {
  it("PostHog page text: the verified risky default stands until the dashboard changes it, exposed at dashboard, not 'could not tell' (smoke line c)", () => {
    const s = settings({ "posthog-js": "1.300.0" }, 'import posthog from "posthog-js";\nposthog.init("phc_k", { api_host: "https://eu.i.posthog.com" });\n').get("replay.text");
    expect(s?.state).toBe("exposed");
    expect(s?.certainty).toBe("dashboard");
    // It is still named, so a reader sees what was not checked.
    expect(s?.provenance.some((p) => p.kind === "unresolved" && p.text === "replay.captureJsonLd")).toBe(true);
  });
  it("PostHog canvas recording: no verified default says risky, so it stays 'depends on dashboard' with no finding", () => {
    const s = settings({ "posthog-js": "1.300.0" }, 'import posthog from "posthog-js";\nposthog.init("phc_k", { api_host: "https://eu.i.posthog.com" });\n').get("replay.canvas");
    expect(s?.state).toBe("dashboard-dependent");
  });
  it("a dashboard value declared safe keeps an unwritten risky default protected", () => {
    const s = settings({ "posthog-js": "1.300.0" }, 'import posthog from "posthog-js";\nposthog.init("phc_k", { api_host: "https://eu.i.posthog.com" });\n', { "replay.maskTextSelector": "*" }).get("replay.text");
    expect(s?.state).not.toBe("exposed");
  });
  it("Sentry 10.30 default personal-data collection: decided by sendDefaultPii, not left open by dataCollection (absent before 10.54)", () => {
    expect(settings(SB, sentry("Sentry.replayIntegration()")).get("pii.defaults")?.state).toBe("protected");
  });
  it("an option no value of which is risky (a mask list) never makes a concern 'could not tell'", () => {
    expect(brief(settings(SB, sentry("Sentry.replayIntegration()")).get("replay.inputs"))).toBe("protected sdk-default");
  });
});

describe("an integration list with an element the knowledge base does not name", () => {
  it("names the element and where it comes from, never 'could not be read element by element'", () => {
    const s = settings(SB, 'import * as Sentry from "@sentry/browser";\nconst extra = { name: "Extra" };\nSentry.init({ dsn: "https://k@o1.ingest.us.sentry.io/1", integrations: [extra] });\n').get("replay.canvas");
    expect(s?.state).toBe("unknown");
    const reasons = (s?.provenance ?? []).flatMap((p) => (p.kind === "unresolved" ? [p.reason] : []));
    expect(reasons.join("\n")).toContain("the integration list holds an element the knowledge base does not name ({...} from src/main.js:2)");
    expect(reasons.join("\n")).not.toContain("element by element");
  });

  it("a list that is not a literal list says so", () => {
    const s = settings(SB, 'import * as Sentry from "@sentry/browser";\nSentry.init({ dsn: "https://k@o1.ingest.us.sentry.io/1", integrations: (d) => d });\n').get("replay.canvas");
    const reasons = (s?.provenance ?? []).flatMap((p) => (p.kind === "unresolved" ? [p.reason] : []));
    expect(reasons.join("\n")).toContain("the integration list is not a literal list");
    expect(reasons.join("\n")).not.toContain("element by element");
  });
});
