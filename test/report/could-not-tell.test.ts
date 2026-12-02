// A setting a rule judges that the scan could not tell from code (replay, AI telemetry, autocapture...)
// gives no finding either way. The terminal never says "No findings." beside it: it names, per init,
// the settings it could not tell (what the inventory prints as "could not tell"), and the summary
// counts them. Display only: findings and the exit code are the same.

import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { defaultConfig } from "../../src/config/config.ts";
import { runScanChecked } from "../../src/pipeline.ts";
import { renderPrettyScan } from "../../src/report/pretty.ts";
import { renderJson } from "../../src/report/json.ts";
import { renderSarif } from "../../src/report/sarif.ts";
import { renderMarkdown } from "../../src/report/markdown.ts";
import { TOOL_NAME } from "../../src/name.ts";
import { RULES } from "../../src/rules/index.ts";
import { tempDir, writeTree, type TreeSpec } from "../harness/tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function project(main: string): TreeSpec {
  const deps = { "@sentry/react": "10.20.0" };
  return {
    "package.json": JSON.stringify({ name: "web", private: true, main: "src/main.ts", dependencies: deps }),
    "package-lock.json": JSON.stringify({ name: "web", lockfileVersion: 3, packages: { "": { name: "web", dependencies: deps }, "node_modules/@sentry/react": { version: "10.20.0" } } }),
    "src/main.ts": main,
  };
}

function render(spec: TreeSpec): { text: string; findings: number; json: string; sarif: string; markdown: string } {
  const root = tempDir("couldnottell");
  dirs.push(root);
  writeTree(root, spec);
  const run = runScanChecked({ target: root, config: defaultConfig(), experimental: false });
  const text = renderPrettyScan(run.report, { color: false, elapsedMs: null }, { rules: RULES, ...(run.inits === undefined ? {} : { inits: run.inits }), ...(run.notes === undefined ? {} : { notes: run.notes }) });
  const json = renderJson(run.report);
  const sarif = renderSarif(run.report, { rules: RULES, readBytes: () => null, baseline: false });
  const markdown = renderMarkdown(run.report, { terminal: text, failing: 0, exitCode: 0 });
  return { text, findings: run.report.findings.length, json, sarif, markdown };
}

const DSN = "https://0123456789abcdef0123456789abcdef@o1.ingest.de.sentry.io/1";

describe("replay settings the scan could not tell from code", () => {
  it("safe values then options read at run time: no finding, and no 'No findings.' either; the settings are named", () => {
    const { text, findings } = render(
      project(
        [
          `import * as Sentry from "@sentry/react";`,
          `const overrides = JSON.parse(document.body.dataset.replay || "{}");`,
          `Sentry.init({`,
          `  dsn: "${DSN}",`,
          `  replaysSessionSampleRate: 1.0,`,
          `  integrations: [Sentry.replayIntegration({ maskAllText: true, maskAllInputs: true, blockAllMedia: true, ...overrides })],`,
          `});`,
          ``,
        ].join("\n"),
      ),
    );
    expect(findings).toBe(0);
    expect(text).not.toContain("No findings");
    expect(text).toContain(`Could not tell from code, so neither reported nor cleared (${TOOL_NAME} inventory shows why):`);
    expect(text).toMatch(/^ {2}Sentry set up at src\/main\.ts:3: replays show page text, replays show input values, replays show images and media, /m);
    expect(text).toMatch(/\d+ settings the scan could not tell from code/);
  });

  it("a spread at the root of a replay config whose written values are safe: listed under could not tell in every output, never silent (Q-U3ROOT)", () => {
    const { findings, json, sarif, markdown, text } = render(
      project(
        [
          `import * as Sentry from "@sentry/react";`,
          `const fromServer = JSON.parse(document.body.dataset.replay || "{}");`,
          `Sentry.init({`,
          `  dsn: "${DSN}",`,
          `  replaysSessionSampleRate: 0.5,`,
          `  integrations: [Sentry.replayIntegration({ maskAllText: true, blockAllMedia: true, ...fromServer })],`,
          `});`,
          ``,
        ].join("\n"),
      ),
    );
    expect(findings).toBe(0);
    // JSON: the report names the setup call and each setting with the rules that judge it.
    const report = JSON.parse(json) as { couldNotTell?: { vendor: string; location: { file: string; startLine: number }; settings: { concern: string; ruleIds: string[] }[] }[] };
    expect(report.couldNotTell?.length).toBe(1);
    const entry = report.couldNotTell?.[0];
    expect(entry?.vendor).toBe("sentry");
    expect(entry?.location.file).toBe("src/main.ts");
    expect(entry?.location.startLine).toBe(3);
    const concerns = entry?.settings.map((x) => x.concern) ?? [];
    for (const c of ["replay.text", "replay.media", "replay.network.bodies"]) expect(concerns).toContain(c);
    expect(entry?.settings.find((x) => x.concern === "replay.network.bodies")?.ruleIds).toContain("SR-005");
    // SARIF: no result, and the run's properties carry the same list.
    const log = JSON.parse(sarif) as { runs: { results: unknown[]; properties: { couldNotTell?: { vendor: string; file: string; line: number; settings: { concern: string }[] }[] } }[] };
    expect(log.runs[0]?.results).toEqual([]);
    expect(log.runs[0]?.properties.couldNotTell?.[0]).toMatchObject({ vendor: "sentry", file: "src/main.ts", line: 3 });
    expect(log.runs[0]?.properties.couldNotTell?.[0]?.settings.map((x) => x.concern)).toEqual(concerns);
    // Terminal and Markdown name it.
    for (const out of [text, markdown]) {
      expect(out).toContain("Could not tell from code, so neither reported nor cleared");
      expect(out).toMatch(/Sentry set up at src\/main\.ts:3: .*replays keep request and response bodies/);
    }
  });

  function aiProject(version: string, key: string): TreeSpec {
    const deps = { ai: version, "@ai-sdk/openai": "3.0.10" };
    return {
      "package.json": JSON.stringify({ name: "api", private: true, main: "src/main.ts", dependencies: deps }),
      "package-lock.json": JSON.stringify({ name: "api", lockfileVersion: 3, packages: { "": { name: "api", dependencies: deps }, "node_modules/ai": { version }, "node_modules/@ai-sdk/openai": { version: "3.0.10" } } }),
      "src/main.ts": [
        `import { generateText } from "ai";`,
        `import { openai } from "@ai-sdk/openai";`,
        `export async function answer(question: string, tracing: object) {`,
        `  const { text } = await generateText({`,
        `    model: openai("gpt-4o-mini"),`,
        `    prompt: question,`,
        `    ${key}: { ...tracing, functionId: "answer" },`,
        `  });`,
        `  return text;`,
        `}`,
        ``,
      ].join("\n"),
    };
  }

  it("AI telemetry spread inside the object at its key, where the defaults record content (7.x): the unresolved finding stays, and the setting is named in every output as reported (IN6's (a))", () => {
    const { findings, json, sarif, markdown, text } = render(aiProject("7.0.184", "telemetry"));
    expect(findings).toBe(1);
    const report = JSON.parse(json) as { findings: { ruleId: string; certainty: string; location: { startLine: number } }[]; couldNotTell?: unknown };
    expect(report.findings.map((f) => `${f.ruleId} ${f.certainty} ${f.location.startLine}`)).toEqual(["AI-001 unresolved 7"]);
    expect(report.couldNotTell).toEqual([{ vendor: "vercel-ai-sdk", location: expect.objectContaining({ file: "src/main.ts", startLine: 4 }), settings: [{ concern: "llm.content", ruleIds: ["AI-001"], reported: true }] }]);
    const log = JSON.parse(sarif) as { runs: { results: unknown[]; properties: { couldNotTell?: unknown } }[] };
    expect(log.runs[0]?.results.length).toBe(1);
    expect(log.runs[0]?.properties.couldNotTell).toEqual([{ vendor: "vercel-ai-sdk", file: "src/main.ts", line: 4, settings: [{ concern: "llm.content", ruleIds: ["AI-001"], reported: true }] }]);
    for (const out of [text, markdown]) {
      expect(out).not.toContain("neither reported nor cleared");
      expect(out).toContain("Could not tell from code, so reported to check because the default is risky");
      expect(out).toMatch(/Vercel AI SDK set up at src\/main\.ts:4: AI telemetry records prompts and responses/);
      expect(out).toMatch(/1 setting the scan could not tell from code/);
    }
  });

  it("AI telemetry spread inside the object at its key, where the defaults record nothing (6.x, off unless enabled): no finding, and named in every output (IN6's (a))", () => {
    const { findings, json, sarif, markdown, text } = render(aiProject("6.0.339", "experimental_telemetry"));
    expect(findings).toBe(0);
    const report = JSON.parse(json) as { couldNotTell?: unknown };
    expect(report.couldNotTell).toEqual([{ vendor: "vercel-ai-sdk", location: expect.objectContaining({ file: "src/main.ts", startLine: 4 }), settings: [{ concern: "llm.content", ruleIds: ["AI-001"] }] }]);
    const log = JSON.parse(sarif) as { runs: { results: unknown[]; properties: { couldNotTell?: unknown } }[] };
    expect(log.runs[0]?.results).toEqual([]);
    expect(log.runs[0]?.properties.couldNotTell).toEqual([{ vendor: "vercel-ai-sdk", file: "src/main.ts", line: 4, settings: [{ concern: "llm.content", ruleIds: ["AI-001"] }] }]);
    for (const out of [text, markdown]) {
      expect(out).not.toContain("No findings");
      expect(out).not.toContain("reported to check because the default is risky");
      expect(out).toContain("Could not tell from code, so neither reported nor cleared");
      expect(out).toMatch(/Vercel AI SDK set up at src\/main\.ts:4: AI telemetry records prompts and responses/);
    }
  });

  it("only settings a rule judges are listed: a concern judged at calls (identify) is never named for an init", () => {
    for (const r of RULES) if (r.judgesSetting === true) expect(r.experimental).toBe(false);
    const judged = new Set(RULES.filter((r) => r.judgesSetting === true).map((r) => r.concern));
    for (const c of ["identity.traits", "event.payload", "key.embedded", "consent.startup", "transport.region"]) expect(judged.has(c as never)).toBe(false);
  });

  it("nothing the scan could not tell: the JSON and SARIF reports carry no list (unchanged)", () => {
    const { json, sarif } = render(project(`import * as Sentry from "@sentry/react";\nSentry.init({ dsn: "${DSN}" });\n`));
    expect(JSON.parse(json)).not.toHaveProperty("couldNotTell");
    expect((JSON.parse(sarif) as { runs: { properties: object }[] }).runs[0]?.properties).not.toHaveProperty("couldNotTell");
  });

  it("with a finding: the finding is shown, and the settings it could not tell are named after it", () => {
    const { text, findings } = render(
      project(
        [
          `import * as Sentry from "@sentry/react";`,
          `const overrides = JSON.parse(document.body.dataset.replay || "{}");`,
          `Sentry.init({`,
          `  dsn: "${DSN}",`,
          `  replaysSessionSampleRate: 1.0,`,
          `  integrations: [Sentry.replayIntegration({ ...overrides, maskAllText: false })],`,
          `});`,
          ``,
        ].join("\n"),
      ),
    );
    expect(findings).toBeGreaterThan(0);
    expect(text).toContain("SR-001");
    const block = text.slice(text.indexOf("Could not tell from code"));
    expect(block).toMatch(/^Could not tell from code, so neither reported nor cleared/);
    // Page text has its finding: it is not among the settings the scan could not tell.
    expect(block.split("\n")[1]).not.toContain("replays show page text");
    expect(block.split("\n")[1]).toContain("replays show input values");
  });

  it("a setting with no verified default for the version is one the scan could not tell, as the inventory says", () => {
    const { text, findings } = render(
      project(
        [
          `import * as Sentry from "@sentry/react";`,
          `Sentry.init({`,
          `  dsn: "${DSN}",`,
          `  replaysSessionSampleRate: 1.0,`,
          `  integrations: [Sentry.replayIntegration({ maskAllText: true, maskAllInputs: true, blockAllMedia: true })],`,
          `});`,
          ``,
        ].join("\n"),
      ),
    );
    expect(findings).toBe(0);
    expect(text).not.toContain("No findings");
    expect(text).toContain("  Sentry set up at src/main.ts:2: replays show element attributes, replays unmask large page areas\n");
  });

  it("with the replay package's version known, the verified attribute and unmask defaults decide: neither is named", () => {
    const spec = project(
      [
        `import * as Sentry from "@sentry/react";`,
        `Sentry.init({`,
        `  dsn: "${DSN}",`,
        `  replaysSessionSampleRate: 1.0,`,
        `  integrations: [Sentry.replayIntegration({ maskAllText: true, maskAllInputs: true, blockAllMedia: true })],`,
        `});`,
        ``,
      ].join("\n"),
    );
    const locked = { "@sentry/react": "10.20.0", "@sentry/browser": "10.20.0", "@sentry-internal/replay": "10.20.0", "@sentry/core": "10.20.0" };
    spec["package-lock.json"] = JSON.stringify({
      name: "web",
      lockfileVersion: 3,
      packages: { "": { name: "web", dependencies: { "@sentry/react": "10.20.0" } }, ...Object.fromEntries(Object.entries(locked).map(([n, v]) => [`node_modules/${n}`, { version: v }])) },
    });
    const { text, findings } = render(spec);
    expect(findings).toBe(0);
    expect(text).not.toContain("element attributes");
    expect(text).not.toContain("unmask large page areas");
  });

  it("a mask attribute list that leaves out a default attribute is open where the default list is not", () => {
    const spec = project(
      [
        `import * as Sentry from "@sentry/react";`,
        `Sentry.init({`,
        `  dsn: "${DSN}",`,
        `  replaysSessionSampleRate: 1.0,`,
        `  integrations: [Sentry.replayIntegration({ maskAllText: true, maskAllInputs: true, blockAllMedia: true, maskAttributes: ["placeholder"] })],`,
        `});`,
        ``,
      ].join("\n"),
    );
    const locked = { "@sentry/react": "10.20.0", "@sentry/browser": "10.20.0", "@sentry-internal/replay": "10.20.0", "@sentry/core": "10.20.0" };
    spec["package-lock.json"] = JSON.stringify({
      name: "web",
      lockfileVersion: 3,
      packages: { "": { name: "web", dependencies: { "@sentry/react": "10.20.0" } }, ...Object.fromEntries(Object.entries(locked).map(([n, v]) => [`node_modules/${n}`, { version: v }])) },
    });
    const run = runScanChecked({ target: (() => { const r = tempDir("couldnottell"); dirs.push(r); writeTree(r, spec); return r; })(), config: defaultConfig(), experimental: false });
    const attrs = run.inits?.flatMap((i) => i.effective.filter((e) => e.concern === "replay.attributes")) ?? [];
    expect(attrs.map((e) => `${e.state} ${e.certainty}`)).toEqual(["exposed code"]);
  });

  it("recording that appears off, and nothing else open: 'No findings.' as before", () => {
    const deps = { "mixpanel-browser": "2.86.0" };
    const { text, findings } = render({
      "package.json": JSON.stringify({ name: "web", private: true, main: "src/main.ts", dependencies: deps }),
      "package-lock.json": JSON.stringify({ name: "web", lockfileVersion: 3, packages: { "": { name: "web", dependencies: deps }, "node_modules/mixpanel-browser": { version: "2.86.0" } } }),
      "src/main.ts": `import mixpanel from "mixpanel-browser";\nmixpanel.init("0123456789abcdef0123456789abcdef", { track_pageview: false, ip: false, record_console: false });\n`,
    });
    expect(findings).toBe(0);
    expect(text).toContain("\nNo findings.\n");
    expect(text).not.toContain("Could not tell from code");
  });
});
