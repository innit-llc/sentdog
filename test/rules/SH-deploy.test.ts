// Deployment files (SH-002, SH-003) and secret keys of another length (SH-003): what the fixtures
// cannot show. A file named `.env` cannot be a fixture (the repository ignores it), so it is written
// here; so is a knowledge base with the issued-part field (KbIssuedPart) injected, which the bundled
// one does not have yet.

import { rmSync } from "node:fs";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config/config.ts";
import { collectDeployFacts, withoutComment } from "../../src/facts/deploy.ts";
import { createTargetFs } from "../../src/io/target-fs.ts";
import { loadKnowledgeBase } from "../../src/kb/load.ts";
import { runScan } from "../../src/pipeline.ts";
import { renderJson } from "../../src/report/json.ts";
import type { KbKey, ScanReport } from "../../src/types.ts";
import { classifyFile, isDeploymentDefaultsFile } from "../../src/walk/walk.ts";
import { syntheticKey } from "../harness/secret-values.ts";
import { tempDir, writeTree } from "../harness/tree.ts";

const kb = loadKnowledgeBase();
const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const TOKEN = "phc_DeployProjectToken0123456789abcdefghijklmno";
// A realistic key is built at run time: no file holds one (test/language/secret-values).
const PERSONAL = syntheticKey("posthog_personal_10");
const SHORT_PERSONAL = "phx_ShortPersonalKey0123";
const HEX = "0123456789abcdef0123456789abcdef";

function scan(files: Record<string, string>): ScanReport {
  const root = tempDir("sh-deploy");
  dirs.push(root);
  writeTree(root, files);
  return runScan({ target: root, config: loadConfig(createTargetFs(root), null), experimental: false });
}

function lines(report: ScanReport): string[] {
  return report.findings.map((f) => `${f.ruleId} ${f.certainty} ${f.location.file}:${f.location.startLine}`);
}

describe("which deployment files are read, and which hold defaults (C4)", () => {
  it.each([
    [".env", true],
    [".env.production", true],
    [".env.example", true],
    [".env.sample", true],
    [".env.template", true],
    ["config/env.staging.example", true],
    ["Dockerfile", true],
    ["docker-compose.yml", true],
    ["charts/app/values.yaml", true],
    [".env.development", false],
    [".env.test", false],
    [".env.local", false],
    [".env.e2e", false],
    [".env.e2e.ci", false],
    [".env.staging", false],
  ])("%s is read for key lines; deployment defaults: %s", (file, defaults) => {
    expect(classifyFile(file)).toBe("deploy");
    expect(isDeploymentDefaultsFile(file)).toBe(defaults);
  });

  it("does not take source files for deployment files", () => {
    expect(isDeploymentDefaultsFile("src/env.ts")).toBe(false);
    expect(classifyFile("src/env.example.ts")).toBe("ts");
  });
});

describe("key lines of a deployment file", () => {
  it("skips comment lines and trailing comments, and ends the text at a quote, a space or a brace", () => {
    expect(withoutComment(`# KEY=${TOKEN}`)).toBe("");
    expect(withoutComment(`KEY=value # ${TOKEN}`)).toBe("KEY=value ");
    expect(withoutComment(`KEY="a # b"`)).toBe(`KEY="a # b"`);
    const facts = collectDeployFacts(
      "docker-compose.yml",
      [`# POSTHOG_KEY: ${TOKEN}`, `      POSTHOG_KEY: \${POSTHOG_KEY:-${TOKEN}}`, `      SENTRY_DSN: "https://${HEX}@o1.ingest.example.io/2"`, `      OTHER: "x" # ${TOKEN}`].join("\n"),
      kb,
    );
    expect(facts.keyStrings.map((k) => [k.keyName, k.location.startLine, k.location.startColumn, k.isEnvFallback, k.text])).toEqual([
      ["project token (project API key)", 2, 35, true, TOKEN],
      ["DSN", 3, 20, false, `https://${HEX}@o1.ingest.example.io/2`],
    ]);
  });
});

describe("SH-002 and SH-003 on deployment files, end to end", () => {
  it("reports a public key in `.env` and a Dockerfile at code, not capped for reach", () => {
    const report = scan({ ".env": `NEXT_PUBLIC_POSTHOG_KEY=${TOKEN}\n`, Dockerfile: `FROM node:22\nARG POSTHOG_KEY=${TOKEN}\n` });
    expect(lines(report)).toEqual(["SH-002 code .env:1", "SH-002 code Dockerfile:2"]);
    expect(report.findings[0]?.reachability.reason).toContain("deployment file");
  });

  it("reports no SH-002 for development and test dotenv files, but a secret key there is SH-003's", () => {
    // The personal key has PostHog's verified issued shape and a DSN with a password has a verified
    // public key: both are secrets at "code" (U-F-SKLF).
    const report = scan({ ".env.development": `POSTHOG_KEY=${TOKEN}\nPOSTHOG_PERSONAL_KEY=${PERSONAL}\nSENTRY_DSN=https://${HEX}:${HEX}@o1.ingest.example.io/2\n`, ".env.test": `POSTHOG_KEY=${TOKEN}\n` });
    expect(lines(report)).toEqual(["SH-003 code .env.development:2", "SH-003 code .env.development:3"]);
    expect(renderJson(report)).not.toContain(PERSONAL.slice(4));
  });

  it("drops a placeholder DSN and reports a DSN whose public key has the verified shape at code (the knowledge base's issued part)", () => {
    const dsn = kb.vendors.find((v) => v.vendor === "sentry")?.keys.find((k) => k.name === "DSN");
    expect(dsn?.issuedPart).toMatchObject({ group: 2, pattern: "^[0-9a-f]{32}$", status: "verified-doc" });
    const report = scan({
      ".env.example": `SENTRY_DSN=https://examplePublicKey@o0.ingest.example.io/0\n`,
      ".env.production": `SENTRY_DSN=https://${HEX}@o1.ingest.example.io/2\n`,
      "docker-compose.yml": `services:\n  web:\n    environment:\n      SENTRY_DSN: https://xxx:yyy@o1.ingest.example.io/2\n`,
    });
    expect(lines(report)).toEqual(["SH-002 code .env.production:1"]);
  });

  it("applies the same placeholder rule to keys written in code (SH-001, SH-003)", () => {
    const deps = { "@sentry/browser": "11.17.0" };
    const page = (dsn: string, secret: string) =>
      `<script type="module">\nimport * as Sentry from "@sentry/browser";\nSentry.init({ dsn: process.env.SENTRY_DSN || "${dsn}" });\nexport const server = "${secret}";\n</script>\n`;
    const files = (dsn: string, secret: string): Record<string, string> => ({
      "package.json": JSON.stringify({ name: "app", version: "1.0.0", dependencies: deps }),
      "package-lock.json": JSON.stringify({ name: "app", lockfileVersion: 3, packages: { "": { name: "app", dependencies: deps }, "node_modules/@sentry/browser": { version: "11.17.0" } } }),
      "index.html": page(dsn, secret),
    });
    const placeholder = scan(files("https://yourPublicKey@o0.ingest.example.io/0", "https://xxx:yyy@o0.ingest.example.io/0"));
    expect(lines(placeholder).filter((l) => l.startsWith("SH-"))).toEqual([]);
    const issued = scan(files(`https://${HEX}@o1.ingest.example.io/2`, `https://${HEX}:${HEX}@o1.ingest.example.io/2`));
    expect(lines(issued).filter((l) => l.startsWith("SH-"))).toEqual(["SH-001 code index.html:3", "SH-003 code index.html:4"]);
  });

  describe("with the issued-part row changed", () => {
    const dsn = kb.vendors.find((v) => v.vendor === "sentry")?.keys.find((k) => k.name === "DSN") as KbKey | undefined;
    const original = dsn?.issuedPart;
    afterEach(() => {
      if (dsn !== undefined && original !== undefined) dsn.issuedPart = original;
    });

    it("reports a DSN at unresolved while the knowledge base does not verify the issued part's shape", () => {
      expect(dsn).toBeDefined();
      delete (dsn as KbKey).issuedPart;
      const report = scan({ ".env.production": `SENTRY_DSN=https://${HEX}@o1.ingest.example.io/2\n` });
      expect(lines(report)).toEqual(["SH-002 unresolved .env.production:1"]);
      expect(report.findings[0]?.message.inferences.map((i) => i.text).join(" ")).toContain("placeholder");
    });

    it("an unverified issued-part row decides nothing", () => {
      (dsn as KbKey).issuedPart = { ...(original as NonNullable<KbKey["issuedPart"]>), status: "unverified" };
      const report = scan({ ".env.example": `SENTRY_DSN=https://examplePublicKey@o0.ingest.example.io/0\n` });
      expect(lines(report)).toEqual(["SH-002 unresolved .env.example:1"]);
    });
  });
});

describe("SH-003: a secret key of another length (loose prefix match)", () => {
  // PostHog's issued shape is verified (40 to 49 letters and digits after the prefix): a shorter value
  // is not a key PostHog issues, so it is a placeholder (U-F-SKLF: the placeholder rule extended to
  // every vendor's key), in code and in a deployment file, and it is never shown either way.
  it("gives nothing for a value shorter than the verified shape, and never shows it", () => {
    const report = scan({
      "package.json": `{ "name": "app", "version": "1.0.0" }\n`,
      "index.html": `<!doctype html>\n<script type="module">\nconst adminKey = "${SHORT_PERSONAL}";\nexport default adminKey;\n</script>\n`,
      "values.yaml": `posthog:\n  personalApiKey: ${SHORT_PERSONAL}\n`,
    });
    expect(lines(report)).toEqual([]);
    expect(renderJson(report)).not.toContain(SHORT_PERSONAL.slice(4));
  });
});

describe("a dotenv file that .gitignore lists is still read", () => {
  it("reports its keys at most unresolved, saying whether it is committed is not visible", () => {
    const report = scan({ ".gitignore": ".env.production\nnode_modules/\n", ".env.production": `NEXT_PUBLIC_POSTHOG_KEY=${TOKEN}\nPOSTHOG_PERSONAL_KEY=${PERSONAL}\n` });
    expect(lines(report)).toEqual(["SH-002 unresolved .env.production:1", "SH-003 unresolved .env.production:2"]);
    expect(report.findings[0]?.reachability.reason).toBe("listed in .gitignore: whether it is committed, and so read by a build or a deployment, is not visible from the files");
    expect(renderJson(report)).not.toContain(PERSONAL.slice(4));
  });

  it("the same file not listed in .gitignore keeps its certainty", () => {
    const report = scan({ ".gitignore": "node_modules/\n", ".env.production": `NEXT_PUBLIC_POSTHOG_KEY=${TOKEN}\nPOSTHOG_PERSONAL_KEY=${PERSONAL}\n` });
    expect(lines(report)).toEqual(["SH-002 code .env.production:1", "SH-003 code .env.production:2"]);
  });

  it("only dotenv files: another ignored file, and a dotenv file in an ignored folder, are not read", () => {
    const report = scan({ ".gitignore": "secrets.txt\nlocal/\n", "secrets.txt": `POSTHOG_PERSONAL_KEY=${PERSONAL}\n`, "local/.env": `POSTHOG_PERSONAL_KEY=${PERSONAL}\n` });
    expect(lines(report)).toEqual([]);
  });
});
