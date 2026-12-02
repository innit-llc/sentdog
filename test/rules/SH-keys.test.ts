// SH-001, SH-002, SH-003: what the fixtures' markers cannot show.
// - SH-001 and SH-002 are warnings only with a declared self-hosted distribution, notes otherwise,
//   and speak of a self-hosted install only then (a product fact is declared, not inferred).
// - SH-002 reads the key facts of deployment files; its severity is driven here with synthetic facts
//   (the pipeline's reading of those files is in SH-deploy.test.ts and the SH-002 fixtures).
// - SH-003's secret never reaches any output: every SH-003 hit fixture is scanned and its
//   JSON and terminal output searched for the secret part (Markdown and SARIF take the same findings).

import { readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config/config.ts";
import { createTargetFs } from "../../src/io/target-fs.ts";
import { loadKnowledgeBase } from "../../src/kb/load.ts";
import { looseSecretKeySource } from "../../src/kb/lookup.ts";
import { CONFIG_FILE_NAME } from "../../src/name.ts";
import { runScan } from "../../src/pipeline.ts";
import { renderJson } from "../../src/report/json.ts";
import { renderPrettyScan } from "../../src/report/pretty.ts";
import { SH_001 } from "../../src/rules/SH-001.ts";
import { SH_002 } from "../../src/rules/SH-002.ts";
import { SH_003 } from "../../src/rules/SH-003.ts";
import { PARTIAL_KEY } from "../../src/rules/core.ts";
import type { FileFacts, KeyStringFact, RuleInput, SourceLocation, ToolConfig, VendorId } from "../../src/types.ts";
import { config } from "../effective/fakes.ts";
import { checkLayout, listFixtureTree, materialise } from "../harness/fixtures.ts";
import { FIXTURES_ROOT } from "../harness/paths.ts";
import { tempDir, writeTree } from "../harness/tree.ts";

const kb = loadKnowledgeBase();
const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const TOKEN = "phc_FixtureProjectToken0123456789abcdefghijklmn";

/** Every file's text under a directory. */
function textOf(dir: string): string {
  return readdirSync(dir)
    .sort()
    .map((n) => {
      const p = path.join(dir, n);
      return statSync(p).isDirectory() ? textOf(p) : readFileSync(p, "utf8");
    })
    .join("\n");
}

function at(file: string, line: number): SourceLocation {
  return { file, startLine: line, startColumn: 5, endLine: line, endColumn: 60 };
}

function deployFacts(file: string, keys: { vendor: string; keyName: string; line: number }[]): FileFacts {
  const keyStrings: KeyStringFact[] = keys.map((k) => ({ vendor: k.vendor as VendorId, keyName: k.keyName, location: at(file, k.line), isEnvFallback: false }));
  return { file, imports: [], envReads: [], keyStrings, elements: [], snippetsInStrings: [], asts: [] };
}

function input(facts: FileFacts[], cfg: ToolConfig): RuleInput {
  return { inits: [], floor: [], facts, config: cfg, kb, callSites: () => [], initFor: () => null };
}

const SELF_HOSTED = config({ distribution: { value: "self-hosted", line: 3 } });
const SAAS = config({ distribution: { value: "saas", line: 3 } });

describe("SH-002 on deployment files (synthetic facts)", () => {
  const facts = [
    deployFacts("Dockerfile", [{ vendor: "posthog", keyName: "project token (project API key)", line: 4 }]),
    deployFacts("deploy/values.yaml", [{ vendor: "sentry", keyName: "DSN", line: 9 }]),
    deployFacts(".env.example", [{ vendor: "posthog", keyName: "personal API key", line: 2 }]),
    deployFacts("src/config.ts", [{ vendor: "posthog", keyName: "project token (project API key)", line: 1 }]),
  ];

  it("reports a public key in a deployment file, a warning with a declared self-hosted distribution", () => {
    const hits = SH_002.evaluate(input(facts, SELF_HOSTED));
    expect(hits.map((h) => `${h.ruleId} ${h.severity} ${h.certainty} ${h.location.file}:${h.location.startLine}`)).toEqual([
      "SH-002 warning code Dockerfile:4",
      "SH-002 warning code deploy/values.yaml:9",
    ]);
    expect(hits[0]?.message.inferences.map((i) => i.text).join(" ")).toContain("self-hosted install");
  });

  it("is a note, and says nothing of self-hosted installs, without that declaration", () => {
    for (const cfg of [config(), SAAS]) {
      const hits = SH_002.evaluate(input(facts, cfg));
      expect(hits.map((h) => h.severity)).toEqual(["note", "note"]);
      expect(JSON.stringify(hits.map((h) => h.message))).not.toContain("self-hosted install");
    }
  });

  it("leaves a secret key in a deployment file to SH-003, which reports it as an error", () => {
    expect(SH_003.evaluate(input(facts, config())).map((h) => `${h.ruleId} ${h.severity} ${h.location.file}:${h.location.startLine}`)).toEqual(["SH-003 error .env.example:2"]);
  });

});

describe("SH-001 severity follows the declared distribution", () => {
  function scan(declared: string | null): { severity: string; inferences: string }[] {
    const root = tempDir("sh-001");
    dirs.push(root);
    const deps = { "posthog-js": "1.300.0" };
    writeTree(root, {
      "package.json": JSON.stringify({ name: "app", version: "1.0.0", dependencies: deps }),
      "package-lock.json": JSON.stringify({ name: "app", lockfileVersion: 3, packages: { "": { name: "app", dependencies: deps }, "node_modules/posthog-js": { version: "1.300.0" } } }),
      ...(declared === null ? {} : { [CONFIG_FILE_NAME]: JSON.stringify({ declared: { distribution: declared } }) }),
      "index.html": `<script type="module">\nimport posthog from "posthog-js";\nposthog.init(import.meta.env.VITE_KEY || "${TOKEN}", { api_host: "https://eu.i.posthog.com" });\n</script>\n`,
    });
    const report = runScan({ target: root, config: loadConfig(createTargetFs(root), null), experimental: false });
    return report.findings.filter((f) => f.ruleId === "SH-001").map((f) => ({ severity: f.severity, inferences: f.message.inferences.map((i) => i.text).join(" ") }));
  }

  it("warning for self-hosted and both, note for saas and for no declaration", () => {
    expect(scan("self-hosted").map((f) => f.severity)).toEqual(["warning"]);
    expect(scan("both").map((f) => f.severity)).toEqual(["warning"]);
    expect(scan("saas").map((f) => f.severity)).toEqual(["note"]);
    expect(scan(null).map((f) => f.severity)).toEqual(["note"]);
  });

  it("says where a self-hosted install's data goes only when that distribution is declared", () => {
    expect(scan("self-hosted")[0]?.inferences).toContain("A self-hosted install that does not set VITE_KEY sends its data to the project this key belongs to");
    expect(scan(null)[0]?.inferences).toBe("");
  });
});

/** The literal prefix of every secret key's pattern, followed by the rest of the key (looseSecretKeySource). */
const SECRET_PREFIXES: RegExp[] = loadKnowledgeBase()
  .vendors.flatMap((v) => v.keys)
  .flatMap((k) => {
    const loose = looseSecretKeySource(k);
    return loose === null ? [] : [new RegExp(`${loose.prefix.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&")}([A-Za-z0-9_-]{6,})`, "g")];
  });

/**
 * A value assigned where a key with no distinctive form is carried (KbKey.envVars, KbKey.initOptions):
 * after the variable's name or the option's last name, with `=`, `:`, a space or `${NAME:-` between,
 * also after `<env read> ||`, and a quoted value with LaunchDarkly's documented SDK key prefix
 * (`sdk-`, the key argument of its server init). Read from the fixture's text, independently of the reader.
 */
const ASSIGNED_VALUE: RegExp = (() => {
  const names = loadKnowledgeBase().vendors.flatMap((v) => v.keys).flatMap((k) => [...(k.envVars ?? []).map((e) => e.name), ...(k.initOptions ?? []).flatMap((o) => o.path.slice(-1))]);
  const alt = [...new Set(names)].sort().join("|");
  return new RegExp(`(?:(?:${alt})["']?[ \\t]*(?:=|:|[ \\t])[ \\t]*(?:[^"'\\s]*[ \\t]*\\|\\|[ \\t]*)?["']?(?:\\$\\{[A-Z_]+:?-)?|["'](?=sdk-))([A-Za-z0-9_-]{8,})`, "g");
})();

describe("SH-003's secret never reaches an output", () => {
  const fixtures = checkLayout(listFixtureTree(FIXTURES_ROOT)).fixtures.filter((f) => f.group === "SH-003" && f.name.kind === "hit");

  it("has hit fixtures to check", () => {
    expect(fixtures.length).toBeGreaterThanOrEqual(8);
  });

  for (const f of fixtures) {
    it(f.rel, () => {
      const target = materialise(FIXTURES_ROOT, f);
      dirs.push(target);
      const report = runScan({ target, config: loadConfig(createTargetFs(target), null), experimental: false });
      expect(report.findings.some((x) => x.ruleId === "SH-003")).toBe(true);
      // Markdown and SARIF take the same redacted findings.
      const outputs = [renderJson(report), renderPrettyScan(report, { color: false, elapsedMs: null })].join("\n");
      // The secret parts written in the fixtures: a secret key after its prefix (any length), the last
      // part of a secret key whose prefix has several parts (`sk-…-<part>`), a URL's password, and the
      // rest after the prefix of every secret key the knowledge base has a pattern for (a new vendor's
      // fixture is checked without a line here).
      const text = textOf(target);
      const secrets = [
        ...new Set([
          ...SECRET_PREFIXES.flatMap((re) => [...text.matchAll(re)]),
          ...text.matchAll(/ph[xs]_([A-Za-z0-9]{8,})/g),
          ...text.matchAll(/(?:sk-helicone-|sk-lf-|lsv2_(?:sk|pt)_)[A-Za-z0-9_-]*[_-]([A-Za-z0-9]{6,})\b/g),
          ...text.matchAll(/:\/\/[^\s:@/"'`]+:([^\s@/"'`]+)@/g),
          ...text.matchAll(ASSIGNED_VALUE),
        ].map((m) => m[1] as string)),
      ];
      if (secrets.length === 0) {
        // Only the start of a key is written (code that builds keys): nothing secret to hide, and
        // every finding says so.
        const sh = report.findings.filter((x) => x.ruleId === "SH-003");
        expect(sh.every((x) => x.certainty === "unresolved" && x.message.inferences.some((i) => i.text === PARTIAL_KEY))).toBe(true);
      }
      for (const s of secrets) expect(outputs).not.toContain(s);
    });
  }
});
