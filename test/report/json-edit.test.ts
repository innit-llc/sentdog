// JSON gains a machine-applicable fix (Finding.edit: the written value's
// place, its exact text, the replacement) where the knowledge base's fix gives one value for the option
// written there, as a literal directly after its own key; none where it does not (a list to extend, a
// value read through a name, a rule without a per-vendor fix). Every finding has the field (null when
// there is no edit), and the output is deterministic. Also: every rule has a title for findings not
// proven from code that does not assert the outcome.

import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { defaultConfig } from "../../src/config/config.ts";
import { runScan } from "../../src/pipeline.ts";
import { renderJson } from "../../src/report/json.ts";
import { RULES } from "../../src/rules/index.ts";
import { tempDir, writeTree, type TreeSpec } from "../harness/tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function project(deps: Record<string, string>, main: string): TreeSpec {
  const packages: Record<string, unknown> = { "": { name: "web", dependencies: deps } };
  for (const [n, v] of Object.entries(deps)) packages[`node_modules/${n}`] = { version: v };
  return {
    "package.json": JSON.stringify({ name: "web", private: true, main: "src/main.ts", dependencies: deps }),
    "package-lock.json": JSON.stringify({ name: "web", lockfileVersion: 3, packages }),
    "src/main.ts": main,
  };
}

function scan(spec: TreeSpec) {
  const root = tempDir("jsonedit");
  dirs.push(root);
  writeTree(root, spec);
  return runScan({ target: root, config: defaultConfig(), experimental: false });
}

const DSN = "https://public@o1.ingest.example.io/1";

describe("Finding.edit", () => {
  const sentry = scan(
    project(
      { "@sentry/browser": "10.30.0" },
      [
        'import * as Sentry from "@sentry/browser";',
        "const media = false;",
        `Sentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 0.2, integrations: [Sentry.replayIntegration({ maskAllText: false, blockAllMedia: media })] });`,
        "Sentry.setUser({ email: 'a@example.com' });",
        "",
      ].join("\n"),
    ),
  );

  it("replaces a literal written after its own key with the knowledge base's value", () => {
    const f = sentry.findings.find((x) => x.ruleId === "SR-001");
    expect(f?.edit).toEqual({ location: { file: "src/main.ts", startLine: 3, startColumn: 147, endLine: 3, endColumn: 152 }, written: "false", replacement: "true" });
    // The same edit covers SR-030 there (maskAllText also decides attributes in this version).
    expect(sentry.findings.find((x) => x.ruleId === "SR-030")?.edit).toEqual(f?.edit);
  });

  it("gives none for a value read through a name, or a rule with no per-vendor fix", () => {
    const media = sentry.findings.find((x) => x.ruleId === "SR-003");
    expect(media).toBeDefined();
    expect(media?.edit).toBeNull();
    for (const x of sentry.findings.filter((y) => y.ruleId === "ID-002")) expect(x.edit).toBeNull();
    for (const x of sentry.findings) expect(x).toHaveProperty("edit");
  });

  it("PostHog: a selector string is replaced by '*'; a fix that adds to a list has no edit", () => {
    const run = scan(
      project(
        { "posthog-js": "1.420.0" },
        [
          'import posthog from "posthog-js";',
          'posthog.init("phc_fixtureKey0123456789abcdefghijklmnopqrstuv", { api_host: "https://eu.i.posthog.com", session_recording: { maskTextSelector: ".secret", blockSelector: ".photo" } });',
          "",
        ].join("\n"),
      ),
    );
    const text = run.findings.find((x) => x.ruleId === "SR-001");
    expect(text?.edit?.written).toBe('".secret"');
    expect(text?.edit?.replacement).toBe("'*'");
    const media = run.findings.find((x) => x.ruleId === "SR-003");
    expect(media).toBeDefined();
    expect(media?.edit).toBeNull();
  });

  it("is deterministic", () => {
    const spec = project({ "@sentry/browser": "10.30.0" }, ['import * as Sentry from "@sentry/browser";', `Sentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 0.2, integrations: [Sentry.replayIntegration({ maskAllText: false })] });`, ""].join("\n"));
    expect(renderJson(scan(spec))).toBe(renderJson(scan(spec)));
  });
});

describe("checkTitle", () => {
  it("every rule has one that says 'may' and differs from its title", () => {
    for (const r of RULES) {
      expect(r.checkTitle, r.id).toMatch(/\bmay\b/);
      expect(r.checkTitle, r.id).not.toBe(r.title);
    }
  });
});
