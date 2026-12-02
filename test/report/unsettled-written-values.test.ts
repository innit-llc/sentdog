// A value written for an option that the scan cannot settle (an expression read at run time) is
// neither proof that the risky value is set nor proof that it is not. Four readings follow from that,
// each for every vendor whose knowledge base has the option kind:
// - a switch one of whose values is risky, written so, gives its finding at most "unresolved" at the
//   written value, whichever value is the risky one (on for `sendDefaultPii`, off for a masking switch);
// - a finding that stands because an activating option is on by a risky default that code the scan
//   could not read may change (a spread inside the object at its key) is named as reported under
//   "could not tell";
// - a listed default's line never says the default holds as certainly as when nothing is written,
//   where a written value may leave it unset;
// - a related-only switch written so is the finding's related location, worded as one that may apply.

import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { defaultConfig } from "../../src/config/config.ts";
import { runScanChecked } from "../../src/pipeline.ts";
import { renderJson } from "../../src/report/json.ts";
import { tempDir, writeTree, type TreeSpec } from "../harness/tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function project(deps: Record<string, string>, main: string[]): TreeSpec {
  const locked: Record<string, { version: string }> = {};
  for (const [name, version] of Object.entries(deps)) locked[`node_modules/${name}`] = { version };
  return {
    "package.json": JSON.stringify({ name: "web", private: true, main: "src/main.ts", dependencies: deps }),
    "package-lock.json": JSON.stringify({ name: "web", lockfileVersion: 3, packages: { "": { name: "web", dependencies: deps }, ...locked } }),
    "src/main.ts": [...main, ""].join("\n"),
  };
}

interface Report {
  findings: { ruleId: string; certainty: string; location: { startLine: number }; relatedLocations?: { location: { startLine: number }; message: string }[] }[];
  vendors: { vendor: string; listedDefaults: string[] }[];
  couldNotTell?: { vendor: string; settings: { concern: string; ruleIds: string[]; reported?: true }[] }[];
}

function scan(spec: TreeSpec): Report {
  const root = tempDir("unsettled");
  dirs.push(root);
  writeTree(root, spec);
  const run = runScanChecked({ target: root, config: defaultConfig(), experimental: false });
  return JSON.parse(renderJson(run.report)) as Report;
}

const rows = (r: Report): string[] => r.findings.map((f) => `${f.ruleId} ${f.certainty} ${f.location.startLine}`);
const DSN = "https://0123456789abcdef0123456789abcdef@o1.ingest.de.sentry.io/1";

describe("values written for an option that the scan cannot settle", () => {
  it("masking switches read at run time (risky when off) give their findings at most unresolved at each written value, as a risky-on switch does", () => {
    const r = scan(
      project({ "@sentry/browser": "10.20.0" }, [
        `import * as Sentry from "@sentry/browser";`,
        `const flags = JSON.parse(document.body.dataset.flags ?? "{}");`,
        `Sentry.init({`,
        `  dsn: "${DSN}",`,
        `  replaysSessionSampleRate: 1,`,
        `  sendDefaultPii: flags.pii,`,
        `  integrations: [`,
        `    Sentry.replayIntegration({`,
        `      maskAllText: flags.mask,`,
        `      maskAllInputs: flags.inputs,`,
        `      blockAllMedia: flags.media,`,
        `    }),`,
        `  ],`,
        `});`,
      ]),
    );
    const found = rows(r);
    for (const row of ["ER-001 unresolved 6", "SR-001 unresolved 9", "SR-002 unresolved 10", "SR-003 unresolved 11"]) expect(found).toContain(row);
    expect(r.findings.filter((f) => f.certainty === "code")).toEqual([]);
    // Reported, so not also "neither reported nor cleared".
    const open = (r.couldNotTell ?? []).flatMap((u) => u.settings.map((s) => s.concern));
    for (const c of ["replay.text", "replay.inputs", "replay.media"]) expect(open).not.toContain(c);
  });

  it("a masking switch read from a value the scan settles is that value: no finding", () => {
    const r = scan(
      project({ "@sentry/browser": "10.20.0" }, [
        `import * as Sentry from "@sentry/browser";`,
        `const maskText = true;`,
        `Sentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 1, integrations: [Sentry.replayIntegration({ maskAllText: maskText })] });`,
      ]),
    );
    expect(rows(r).filter((x) => x.startsWith("SR-001"))).toEqual([]);
  });

  it("an activating option on by its risky default, which a spread inside the object at its key may change: the finding stays and the setting is named as reported", () => {
    const r = scan(
      project({ "@hyperdx/browser": "0.26.0" }, [
        `import HyperDX from "@hyperdx/browser";`,
        `const base = JSON.parse(document.body.dataset.inst ?? "{}");`,
        `HyperDX.init({ apiKey: "probe-key", service: "web", advancedNetworkCapture: true, instrumentations: { ...base, document: false }, disableReplay: true, disableIntercom: true });`,
      ]),
    );
    expect(rows(r).filter((x) => x.startsWith("ER-006"))).toEqual(["ER-006 unresolved 3"]);
    expect(r.couldNotTell).toEqual([{ vendor: "clickstack", location: expect.objectContaining({ file: "src/main.ts", startLine: 3 }), settings: [{ concern: "network.bodies", ruleIds: ["ER-006"], reported: true }] }]);
  });

  it("a listed default's line: never as certain as an unwritten default where a written value may leave it unset", () => {
    const braze = (value: string | null): string[] => {
      const r = scan(
        project({ "@braze/web-sdk": "6.0.0" }, [
          `import * as braze from "@braze/web-sdk";`,
          `const flag = document.body.dataset.flag === "1";`,
          `braze.initialize("probe-api-key", { baseUrl: "sdk.iad-01.braze.com"${value === null ? "" : `, devicePropertyAllowlist: ${value}`} });`,
          `braze.openSession();`,
        ]),
      );
      return r.vendors.find((v) => v.vendor === "braze")?.listedDefaults ?? [];
    };
    expect(braze(null)).toEqual(["default personal-data collection is on [SDK default]"]);
    expect(braze("flag ? undefined : []")).toEqual(["default personal-data collection is on [could not resolve]"]);
    // A list written in code is the code's choice (KbOption.listed): not listed.
    expect(braze("[]")).toEqual([]);
  });

  it("a related-only switch read at run time is the finding's related location, worded as one that may apply", () => {
    const ai = (value: string): Report["findings"] =>
      scan(
        project({ ai: "6.0.339", "@ai-sdk/openai": "3.0.10" }, [
          `import { generateText } from "ai";`,
          `import { openai } from "@ai-sdk/openai";`,
          `const flags = JSON.parse(process.env.FLAGS ?? "{}");`,
          `export async function answer(question: string) {`,
          `  const { text } = await generateText({`,
          `    model: openai("gpt-4o-mini"),`,
          `    prompt: question,`,
          `    experimental_telemetry: { isEnabled: ${value} },`,
          `  });`,
          `  return text;`,
          `}`,
        ]),
      ).findings.filter((f) => f.ruleId === "AI-001");
    const unread = ai("flags.t");
    expect(unread.map((f) => `${f.certainty} ${f.location.startLine}`)).toEqual(["unresolved 5"]);
    expect(unread[0]?.relatedLocations?.map((l) => `${l.location.startLine} ${l.message}`)).toEqual(["8 May make the default apply (telemetry.isEnabled, a value the scan could not read)"]);
    const written = ai("true");
    expect(written[0]?.relatedLocations?.map((l) => `${l.location.startLine} ${l.message}`)).toEqual(["8 Makes the default apply (telemetry.isEnabled)"]);
  });
});
