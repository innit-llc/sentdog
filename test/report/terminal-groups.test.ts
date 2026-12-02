// The terminal report on real scans: a call tied only to
// an integration says it is not tied to an init; findings in test files are one count line in the
// default view, listed with --verbose, never in the vendor line's init list; the default view is
// display only: --verbose changes neither the findings nor the exit code.

import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { defaultConfig } from "../../src/config/config.ts";
import { runScanChecked } from "../../src/pipeline.ts";
import { renderJson } from "../../src/report/json.ts";
import { renderPrettyScan } from "../../src/report/pretty.ts";
import { exitCodeFor } from "../../src/cli/exit.ts";
import { RULES } from "../../src/rules/index.ts";
import { tempDir, writeTree, type TreeSpec } from "../harness/tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const SENTRY = { "@sentry/react": "10.20.0" };
const DSN = "https://0123456789abcdef0123456789abcdef@o1.ingest.de.sentry.io/1";

function project(files: TreeSpec): TreeSpec {
  return {
    "package.json": JSON.stringify({ name: "web", private: true, main: "src/main.tsx", dependencies: SENTRY }),
    "package-lock.json": JSON.stringify({ name: "web", lockfileVersion: 3, packages: { "": { name: "web", dependencies: SENTRY }, "node_modules/@sentry/react": { version: "10.20.0" } } }),
    ...files,
  };
}

function scan(spec: TreeSpec) {
  const root = tempDir("terminalgroups");
  dirs.push(root);
  writeTree(root, spec);
  return runScanChecked({ target: root, config: defaultConfig(), experimental: false });
}

function render(run: ReturnType<typeof scan>, verbose = false): string {
  return renderPrettyScan(run.report, { color: false, elapsedMs: null }, { rules: RULES, verbose, ...(run.inits === undefined ? {} : { inits: run.inits }) });
}

describe("a call tied only to an integration", () => {
  const run = scan(
    project({
      "src/main.tsx": ['import "./replay";', 'import { identify } from "./user";', 'identify({ id: "1", email: "a@example.test" });', ""].join("\n"),
      "src/replay.ts": ['import * as Sentry from "@sentry/react";', "export const replay = Sentry.replayIntegration({ maskAllText: false });", ""].join("\n"),
      "src/user.ts": [
        'import * as Sentry from "@sentry/react";',
        "export function identify(user: { id: string; email: string }) {",
        "  Sentry.setUser({ id: user.id, email: user.email });",
        "}",
        "",
      ].join("\n"),
    }),
  );
  const text = render(run);

  it("says the code is not tied to an init, never naming the integration as if it were the init", () => {
    const id = run.report.findings.find((f) => f.ruleId === "ID-002");
    expect(id?.certainty).toBe("unresolved");
    const block = text.slice(text.indexOf("Sentry: Direct identifiers"));
    expect(block).toContain("Unclear because: the scan could not tie this code to a Sentry setup call found in this project; that setup decides whether it is sent.");
    expect(text).not.toMatch(/whether the SDK runs: replayIntegration/);
    const verbose = render(run, true);
    const own = verbose.slice(verbose.indexOf("Sentry: Direct identifiers")).split("\n\n")[0] ?? "";
    expect(own).toContain("not linked to an init found in this project; the nearest Sentry code, replayIntegration(...) at src/replay.ts:2, is an integration, not an init");
    expect(own).not.toMatch(/Could not tell whether the SDK runs/);
  });

  it("the integration's own finding names the integration as what is not tied", () => {
    expect(text).toContain("Unclear because: the scan could not tie this replayIntegration(...) to a Sentry setup call found in this project");
  });

  it("the vendor header names the integration as what the scan found, never as an init", () => {
    const headerText = text.slice(0, text.indexOf("To check ("));
    expect(headerText).not.toMatch(/init src\/replay\.ts:2/);
    expect(headerText).toContain("no setup call found");
    expect(headerText).toContain("not tied to a setup call: replayIntegration(...) at src/replay.ts:2");
  });
});

describe("findings in test files", () => {
  const run = scan(
    project({
      "src/main.tsx": ['import "./monitoring";', ""].join("\n"),
      "src/monitoring.ts": ['import * as Sentry from "@sentry/react";', `Sentry.init({ dsn: "${DSN}", integrations: [Sentry.replayIntegration({ maskAllText: false })], replaysSessionSampleRate: 0.1 });`, ""].join("\n"),
      "src/__tests__/monitoring.test.ts": [
        'import * as Sentry from "@sentry/react";',
        `Sentry.init({ dsn: "${DSN}", integrations: [Sentry.replayIntegration({ maskAllText: false, maskAllInputs: false })], replaysSessionSampleRate: 1 });`,
        "",
      ].join("\n"),
    }),
  );

  it("are one count line, listed with --verbose; the vendor line counts their inits and lists only the shipped one", () => {
    const tests = run.report.findings.filter((f) => f.location.file.includes("__tests__"));
    expect(tests.length).toBeGreaterThan(0);
    const text = render(run);
    expect(text).toContain("set up at src/monitoring.ts:2 (+1 in test files)");
    expect(text).not.toContain("src/__tests__/monitoring.test.ts:");
    const ids = [...new Set(tests.map((f) => f.ruleId))].sort().join(", ");
    expect(text).toContain(`Test, story and mock files: ${tests.length} findings (${ids}) in 1 file, not counted, never fail CI  (list: --verbose)`);
    expect(render(run, true)).toContain("src/__tests__/monitoring.test.ts:2");
  });

  it("R5: --verbose is display only; JSON and the exit code do not depend on it", () => {
    const json = renderJson(run.report);
    render(run, true);
    expect(renderJson(run.report)).toBe(json);
    expect(exitCodeFor(run.report.findings, "error", RULES)).toBe(1);
    const lines = render(run).trimEnd().split("\n");
    expect(lines[1]).toMatch(/^\d+ findings? fails? CI \(.*\) · .*exit 1$/);
    expect(lines.lastIndexOf(lines[1] as string)).toBeGreaterThan(1);
  });
});

describe("rule text for the terminal", () => {
  it("every rule says what is sent and to whom, starting with its verb", () => {
    for (const r of RULES) {
      expect(r.sends, r.id).toMatch(/^[A-Z][a-z]+s /);
      expect(r.sends, r.id).toContain("{vendor}");
    }
  });
});

describe("a call untied by a second setup elsewhere", () => {
  const PH = { "posthog-js": "1.450.0", "posthog-node": "5.28.11" };
  const run = scan({
    "package.json": JSON.stringify({ name: "web", private: true, main: "src/main.tsx", dependencies: PH }),
    "package-lock.json": JSON.stringify({
      name: "web",
      lockfileVersion: 3,
      packages: { "": { name: "web", dependencies: PH }, "node_modules/posthog-js": { version: "1.450.0" }, "node_modules/posthog-node": { version: "5.28.11" } },
    }),
    "src/main.tsx": [
      'import { defineLoader } from "router-kit";',
      'import { identifyAccount } from "./account";',
      'import { recordSignup } from "./a-server";',
      'import { startEmbed } from "./embed";',
      "export const onSignup = defineLoader(recordSignup);",
      "export const onEmbed = defineLoader(startEmbed);",
      'identifyAccount({ id: "1", email: "a@example.test" });',
      "",
    ].join("\n"),
    "src/account.ts": [
      'import posthog from "posthog-js";',
      'posthog.init(import.meta.env.VITE_POSTHOG_KEY, { api_host: "https://eu.i.posthog.com" });',
      "export function identifyAccount(account: { id: string; email: string }) {",
      "  posthog.identify(account.id, { email: account.email });",
      "}",
      "",
    ].join("\n"),
    "src/a-server.ts": [
      'import { PostHog } from "posthog-node";',
      "export async function recordSignup(id: string) {",
      '  const client = new PostHog(process.env.POSTHOG_KEY ?? "");',
      '  client.capture({ distinctId: id, event: "signed up" });',
      "}",
      "",
    ].join("\n"),
    "src/embed.ts": ['import posthog from "posthog-js";', "export function startEmbed() {", '  posthog.init(import.meta.env.VITE_EMBED_KEY, { api_host: "https://us.i.posthog.com" });', "}", ""].join("\n"),
  });
  const text = render(run);

  it("names the setup of the call's own package, never an instance another package builds", () => {
    const id = run.report.findings.find((f) => f.ruleId === "ID-002");
    expect(id?.certainty).toBe("unresolved");
    expect(text).toContain("(it found one in the same file, at src/account.ts:2, and another at src/embed.ts:3 that may also run with this code)");
    expect(text).not.toContain("another at src/a-server.ts");
  });
});
