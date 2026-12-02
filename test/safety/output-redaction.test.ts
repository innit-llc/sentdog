// No key text in any output: every command that reads a target (scan, inventory, baseline), in every
// format, written to stdout or to a file, over one tree that holds every kind of secret key the tool
// knows: a key the knowledge base gives a pattern (one value per such key, checked against the built
// knowledge base so a new pattern cannot be left out), the password part of a URL, a key assigned at
// an init option that carries it (the key argument, a nested option, an environment fallback), and
// every environment variable the knowledge base lists for a secret key, in a .env file, a Dockerfile
// and a compose file. Every value is synthetic, generated here.
//
// The values must not appear whole, nor their issued part (the text after a key's prefix).

import { rmSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { loadKnowledgeBase } from "../../src/kb/load.ts";
import { SUPPRESSION_WORD } from "../../src/name.ts";
import { tempDir, writeTree, type TreeSpec } from "../harness/tree.ts";
import { runCli } from "../report/ci-tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

// A small deterministic generator: values that look issued without being written in this file.
let seed = 0x2f6e2b1;
function chars(n: number, alphabet: string): string {
  let out = "";
  for (let i = 0; i < n; i += 1) {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    out += alphabet[(seed >>> 8) % alphabet.length];
  }
  return out;
}
const ALNUM = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
const HEX = "0123456789abcdef";
const B32 = "abcdefghijklmnopqrstuvwxyz234567";
const uuid4 = (): string => `${chars(8, HEX)}-${chars(4, HEX)}-4${chars(3, HEX)}-a${chars(3, HEX)}-${chars(12, HEX)}`;

/** A planted value: its whole text and the part after its prefix (both must stay out of every output). */
interface Planted {
  what: string;
  value: string;
  tail: string;
}
const planted: Planted[] = [];
function plant(what: string, prefix: string, tail: string): string {
  planted.push({ what, value: `${prefix}${tail}`, tail });
  return `${prefix}${tail}`;
}

// Keys the knowledge base gives a pattern, by "vendor | key name" (the coverage test below checks this list).
const BY_PATTERN: Record<string, string> = {
  "posthog | personal API key": plant("PostHog personal key", "phx_", chars(45, ALNUM)),
  "posthog | project secret API key / team secret token": plant("PostHog project secret", "phs_", chars(44, ALNUM)),
  "langfuse | secret key": plant("Langfuse secret key", "sk-lf-", uuid4()),
  "helicone | Helicone API key": plant("Helicone key", "sk-helicone-", [1, 2, 3, 4].map(() => chars(7, B32)).join("-")),
  "langsmith | personal access token": plant("LangSmith token", "lsv2_pt_", chars(32, ALNUM)),
  "langsmith | service key": plant("LangSmith service key", "lsv2_sk_", chars(32, ALNUM)),
  "devcycle | server SDK key": plant("DevCycle server key", "dvc_server_", chars(30, ALNUM)),
};
const DSN_PUBLIC = chars(32, HEX);
const DSN_SECRET = plant("DSN password", "", chars(32, HEX));
const URL_PASSWORD = plant("URL password", "", `pw${chars(14, ALNUM)}`);
const LD_KEY = plant("LaunchDarkly key at the key argument", "sdk-", uuid4());
const LD_FALLBACK = plant("LaunchDarkly key as an environment fallback", "sdk-", uuid4());
const OPT_TOKEN = plant("Optimizely token at a nested option", "", chars(30, ALNUM));
const AGENTOPS = plant("AgentOps key at an option", "", chars(26, ALNUM));
const OPIK = plant("Opik key at an option", "", chars(26, ALNUM));
const LUNARY = plant("Lunary key at an option", "", chars(28, ALNUM));

// Every environment variable the knowledge base lists for a secret key, each with its own value.
const kb = loadKnowledgeBase();
const envVars = [...new Set(kb.vendors.flatMap((v) => v.keys.filter((k) => k.publicByDesign === false).flatMap((k) => (k.envVars ?? []).map((e) => e.name))))].sort();
const envValues = new Map(envVars.map((name) => [name, plant(`${name} in a deployment file`, "", chars(30, ALNUM))]));
const envLine = (name: string, i: number): string => {
  const v = envValues.get(name) as string;
  return [`${name}=${v}`, `${name}="${v}"`, `export ${name}='${v}'`, `${name}=${v} # production`][i % 4] as string;
};
const half = Math.ceil(envVars.length / 2);

const TREE: TreeSpec = {
  "package.json": JSON.stringify(
    {
      name: "key-holder",
      version: "1.0.0",
      private: true,
      main: "src/index.ts",
      dependencies: {
        "posthog-node": "4.0.0",
        langfuse: "3.0.0",
        "@sentry/node": "8.0.0",
        langsmith: "0.1.0",
        "@devcycle/nodejs-server-sdk": "1.0.0",
        "@launchdarkly/node-server-sdk": "9.0.0",
        "@optimizely/optimizely-sdk": "5.0.0",
        agentops: "0.1.0",
        opik: "1.0.0",
        lunary: "1.0.0",
      },
    },
    null,
    2,
  ),
  "src/index.ts": [
    'import { PostHog } from "posthog-node";',
    'import { Langfuse } from "langfuse";',
    'import * as Sentry from "@sentry/node";',
    `export const ph = new PostHog("phc_${chars(43, ALNUM)}", { personalApiKey: "${BY_PATTERN["posthog | personal API key"]}" });`,
    `export const projectSecret = "${BY_PATTERN["posthog | project secret API key / team secret token"]}";`,
    `export const lf = new Langfuse({ publicKey: "pk-lf-${uuid4()}", secretKey: "${BY_PATTERN["langfuse | secret key"]}" });`,
    `Sentry.init({ dsn: "https://${DSN_PUBLIC}:${DSN_SECRET}@o1.ingest.sentry.io/2", sendDefaultPii: true });`,
    `export const mirror = "https://deploy:${URL_PASSWORD}@git.example.test/app.git";`,
    "",
  ].join("\n"),
  "src/ai.ts": [
    'import { Client } from "langsmith";',
    'import { initializeDevCycle } from "@devcycle/nodejs-server-sdk";',
    `export const headers = { "Helicone-Auth": "Bearer ${BY_PATTERN["helicone | Helicone API key"]}" };`,
    `export const traces = new Client({ apiKey: "${BY_PATTERN["langsmith | personal access token"]}" });`,
    `export const service = "${BY_PATTERN["langsmith | service key"]}";`,
    `export const flags = initializeDevCycle("${BY_PATTERN["devcycle | server SDK key"]}");`,
    "",
  ].join("\n"),
  "src/ld.ts": [
    'import * as ld from "@launchdarkly/node-server-sdk";',
    `export const client = ld.init("${LD_KEY}");`,
    `// the previous key ${LD_KEY} was rotated`,
    `export const backup = ld.init(process.env.LD_SDK_KEY || "${LD_FALLBACK}");`,
    `// ${SUPPRESSION_WORD} SH-003 -- old key ${LD_FALLBACK} is revoked`,
    `export const third = ld.init("${LD_FALLBACK}");`,
    "",
  ].join("\n"),
  "src/opt.ts": [
    'import { createInstance } from "@optimizely/optimizely-sdk";',
    `export const opt = createInstance({ sdkKey: "public-sdk-key", datafileOptions: { datafileAccessToken: "${OPT_TOKEN}" } });`,
    "",
  ].join("\n"),
  "src/agents.ts": [
    'import { agentops } from "agentops";',
    'import { Opik } from "opik";',
    'import lunary from "lunary";',
    `agentops.init({ apiKey: "${AGENTOPS}" });`,
    `export const opik = new Opik({ apiKey: "${OPIK}" });`,
    `lunary.init({ privateKey: "${LUNARY}" });`,
    "",
  ].join("\n"),
  ".env": [...envVars.slice(0, half).map(envLine), ""].join("\n"),
  Dockerfile: ["FROM node:22", ...envVars.slice(half).map((name, i) => (i % 2 === 0 ? `ENV ${name} ${envValues.get(name)}` : `ENV ${name}=${envValues.get(name)}`)), ""].join("\n"),
  "docker-compose.yml": [
    "services:",
    "  app:",
    "    image: app",
    "    environment:",
    ...envVars.slice(half).map((name) => `      - ${name}=${envValues.get(name)}`),
    "  worker:",
    "    image: app",
    "    environment:",
    ...envVars.slice(0, half).map((name) => `      ${name}: "${envValues.get(name)}"`),
    "",
  ].join("\n"),
};

function tree(): string {
  const root = tempDir("output-redaction");
  dirs.push(root);
  writeTree(root, TREE);
  return root;
}

describe("no key text in any output of any command", () => {
  it("the tree holds a value for every key the knowledge base gives a pattern and marks secret", () => {
    const withPattern = kb.vendors.flatMap((v) => v.keys.filter((k) => k.publicByDesign === false && k.pattern !== null).map((k) => `${v.vendor} | ${k.name}`)).sort();
    expect(Object.keys(BY_PATTERN).sort()).toEqual(withPattern);
    expect(envVars.length).toBeGreaterThan(5);
  });

  const root = tree();
  const runs: [string, string[]][] = [
    ["scan (terminal)", ["scan", "--target", root]],
    ["scan (terminal, --verbose)", ["scan", "--target", root, "--verbose"]],
    ["scan json", ["scan", "--target", root, "--format", "json"]],
    ["scan sarif", ["scan", "--target", root, "--format", "sarif"]],
    ["scan md", ["scan", "--target", root, "--format", "md"]],
    ["scan json --out", ["scan", "--target", root, "--format", "json", "--out", "scan.json", "--verbose"]],
    ["scan sarif --out", ["scan", "--target", root, "--format", "sarif", "--out", "scan.sarif"]],
    ["scan md --out", ["scan", "--target", root, "--format", "md", "--out", "scan.md"]],
    ["scan terminal --out", ["scan", "--target", root, "--verbose", "--out", "scan.txt"]],
    ["inventory (terminal)", ["inventory", "--target", root]],
    ["inventory (terminal, --verbose)", ["inventory", "--target", root, "--verbose"]],
    ["inventory json", ["inventory", "--target", root, "--format", "json"]],
    ["inventory json --out", ["inventory", "--target", root, "--format", "json", "--out", "inventory.json", "--verbose"]],
    ["inventory terminal --out", ["inventory", "--target", root, "--verbose", "--out", "inventory.txt"]],
    ["baseline", ["baseline", "--target", root, "--out", "baseline.json"]],
  ];
  const outputs = new Map(
    runs.map(([name, args]) => {
      const run = runCli(args);
      return [name, `${run.out}\n${run.err}\n${run.written.map((w) => w.text).join("\n")}`];
    }),
  );

  for (const [name] of runs) {
    it(`${name}: no planted value and no issued part of one`, () => {
      const text = outputs.get(name) as string;
      const found = planted.filter((p) => text.includes(p.value) || (p.tail.length >= 8 && text.includes(p.tail))).map((p) => p.what);
      expect(found).toEqual([]);
    });
  }

  it("the keys are read (the test is not empty): SH-003 findings in the scan and masks in the inventory", () => {
    const scan = JSON.parse(outputs.get("scan json") as string) as { findings: { ruleId: string }[] };
    expect(scan.findings.filter((f) => f.ruleId === "SH-003").length).toBeGreaterThan(8);
    expect(outputs.get("inventory json")).toContain("<redacted>");
    // The redacted JSON and SARIF texts are still JSON.
    for (const name of ["inventory json", "scan sarif"]) expect(() => JSON.parse(outputs.get(name) as string)).not.toThrow();
  });
});
