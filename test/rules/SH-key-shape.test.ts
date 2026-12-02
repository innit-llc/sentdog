// Key values that are not whole keys (SH-001, SH-002, SH-003), what the fixtures cannot show:
// - an obvious filler gives no key fact a finding (the placeholder rule), whichever part of the
//   value it is in, but a part of a key the vendor issues at random is never taken for one;
// - a key of which only the start is written (a template expression, an operand added with `+`, or a
//   variable in a deployment file follows it) is reported at "unresolved", saying so;
// - a secret key is at "code" only with the full shape the knowledge base verifies (decision
//   U-F-SKLF): a key whose shape is its prefix alone is "unresolved";
// - the issued part is read anywhere in the key's text, and a key whose part cannot be read at all
//   (cut before its pattern's end) is shown at "unresolved", never taken for a placeholder;
// - a DSN's password is a secret only with the shape the vendor issues it in: a real public key with
//   a filler password is the public key it holds (SH-001, SH-002), never a secret key at "code".
// The values here are made up for the test.

import { rmSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config/config.ts";
import { collectDeployFacts } from "../../src/facts/deploy.ts";
import { createTargetFs } from "../../src/io/target-fs.ts";
import { loadKnowledgeBase } from "../../src/kb/load.ts";
import { runScan } from "../../src/pipeline.ts";
import { groupValues, hasFillerPart, isFillerPart, OTHER_SHAPE_KEY, PARTIAL_KEY, UNVERIFIED_ISSUED_PART } from "../../src/rules/core.ts";
import type { ScanReport } from "../../src/types.ts";
import { syntheticKey } from "../harness/secret-values.ts";
import { tempDir, writeTree } from "../harness/tree.ts";

const kb = loadKnowledgeBase();
const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

// Realistic keys are built at run time: no file holds one (test/language/secret-values).
const LF = syntheticKey("langfuse_secret_10");
const GATEWAY = syntheticKey("helicone_10");
const TOKEN = "phc_ShapeTestProjectToken0123456789abcdefghijkl";

function scan(files: Record<string, string>): ScanReport {
  const root = tempDir("sh-key-shape");
  dirs.push(root);
  writeTree(root, files);
  return runScan({ target: root, config: loadConfig(createTargetFs(root), null), experimental: false });
}

function lines(report: ScanReport): string[] {
  return report.findings.filter((f) => f.ruleId.startsWith("SH-")).map((f) => `${f.ruleId} ${f.certainty} ${f.location.file}:${f.location.startLine}`);
}

function inferences(report: ScanReport): string[] {
  return report.findings.filter((f) => f.ruleId.startsWith("SH-")).flatMap((f) => f.message.inferences.map((i) => i.text));
}

const page = (script: string): string => `<!doctype html>\n<script type="module">\n${script}\n</script>\n`;

describe("obvious fillers", () => {
  it.each(["xxx", "XXXXXXXXXXXXXXXX", "aaaaaaa", "000000", "1234567890", "0123456789", "9876543210", "abcdefgh", "your", "Example", "placeholder", "changeme"])("%s is a filler part", (p) => {
    expect(isFillerPart(p)).toBe(true);
  });

  it.each(["xx", "aaaaa", "0000", "abcd", "1234", "1234567", "proxy", "access", "key", "test", "org", "lf", "helicone", "3f9c2a71", "q7wd2ka", "0123456789abcdef0123456789abcdef", "ShapeTestProjectToken0123456789abcdefghijkl"])(
    "%s is not a filler part (a part of a key issued at random, or a prefix)",
    (p) => {
      expect(isFillerPart(p)).toBe(false);
    },
  );

  it("reads every part of the value, split at characters other than letters and digits", () => {
    expect(hasFillerPart("sk-helicone-your-access-key")).toBe(true);
    expect(hasFillerPart("sk-helicone-aaaaaaa-bbbbbbb-ccccccc-ddddddd")).toBe(true);
    expect(hasFillerPart(LF)).toBe(false);
    expect(hasFillerPart(GATEWAY)).toBe(false);
  });

  it("gives no finding for a filler secret key or public key, in code and in a deployment file", () => {
    const report = scan({
      ".env.example": `LANGFUSE_SECRET_KEY=sk-lf-1234567890\nPOSTHOG_KEY=phc_${"x".repeat(43)}\nGATEWAY_KEY=sk-helicone-your-access-key\n`,
      "index.html": page(`export const k = "sk-lf-xxxxxxxx";\nexport const g = "sk-helicone-aaaaaaa-bbbbbbb";`),
    });
    expect(lines(report)).toEqual([]);
  });

  it("reads only the key's own text: a filler word next to a key in the same literal does not hide it", () => {
    const report = scan({ "index.html": page(`export const help = "your key: ${LF}";`) });
    expect(lines(report)).toEqual(["SH-003 code index.html:3"]);
  });

  it("does not read a URL's host: a DSN for a host named example is still a DSN", () => {
    const hex = "4f0e9b2c7a1d8e3f6b5c0a9d2e7f1b4c";
    const report = scan({ ".env.production": `SENTRY_DSN=https://${hex}:${hex}@sentry.example.io/2\n` });
    expect(lines(report)).toEqual(["SH-003 code .env.production:1"]);
  });
});

describe("a key of which only the start is written", () => {
  it("marks a template part an expression follows, and a literal an operand is added to", () => {
    const report = scan({
      "index.html": page(
        [
          "export const a = `sk-lf-org-${crypto.randomUUID()}`;",
          'export const b = "sk-lf-org-" + crypto.randomUUID();',
          'export const c = "id:" + "sk-lf-org-" + crypto.randomUUID();',
          `export const d = \`${LF} \${crypto.randomUUID()}\`;`,
          `export const e = \`\${crypto.randomUUID()}${LF}\`;`,
          `export const f = crypto.randomUUID() + "${LF}";`,
        ].join("\n"),
      ),
    });
    const sh = report.findings.filter((f) => f.ruleId === "SH-003");
    const partial = sh.filter((f) => f.message.inferences.some((i) => i.text === PARTIAL_KEY)).map((f) => f.location.startLine);
    expect(partial).toEqual([3, 4, 5]);
    // A whole key with the verified shape is a key wherever an expression stands next to it.
    expect(sh.map((f) => f.certainty)).toEqual([...Array(3).fill("unresolved"), ...Array(3).fill("code")]);
    expect(sh.find((f) => f.location.startLine === 3)?.message.facts[0]).toMatch(/^The start of a value shaped like a secret key is written at index\.html:3/);
  });

  it("marks a key in a deployment file that a variable follows", () => {
    const facts = collectDeployFacts(".env", [`A=${GATEWAY}\${SUFFIX}`, `B=${GATEWAY}$SUFFIX`, `C=\${C:-${GATEWAY}}`, `D=${GATEWAY}`].join("\n"), kb);
    expect(facts.keyStrings.map((k) => [k.location.startLine, k.continues === true])).toEqual([
      [1, true],
      [2, true],
      [3, false],
      [4, false],
    ]);
  });

  it("lowers a public key in deployment defaults to unresolved (SH-002), saying why", () => {
    const report = scan({ ".env.example": `POSTHOG_KEY=${TOKEN}\${TOKEN_SUFFIX}\nPOSTHOG_HOST=https://eu.i.posthog.com\n` });
    expect(lines(report)).toEqual(["SH-002 unresolved .env.example:1"]);
    expect(inferences(report)).toContain(PARTIAL_KEY);
  });
});

describe("SH-003 at code only with the full verified shape (U-F-SKLF)", () => {
  const PERSONAL = syntheticKey("posthog_personal_11");
  const PROXY = syntheticKey("helicone_proxy_10");

  it("reports a secret key with the issued part's verified shape at code", () => {
    const report = scan({ ".env.example": `LANGFUSE_SECRET_KEY=${LF}\nGATEWAY_KEY=${GATEWAY}\nPROXY_KEY=${PROXY}\nPOSTHOG_PERSONAL_API_KEY=${PERSONAL}\nPOSTHOG_SECRET=phs_${PERSONAL.slice(4)}\n` });
    expect(lines(report)).toEqual([1, 2, 3, 4, 5].map((n) => `SH-003 code .env.example:${n}`));
    expect(inferences(report)).toEqual([]);
  });

  it("reports a secret key whose shape the knowledge base verifies by its prefix alone at unresolved, saying why", () => {
    const report = scan({ ".env.example": `LANGSMITH_API_KEY=${syntheticKey("langsmith_personal_10")}\n` });
    expect(lines(report)).toEqual(["SH-003 unresolved .env.example:1"]);
    expect(inferences(report)).toEqual([UNVERIFIED_ISSUED_PART]);
    expect(report.findings.map((f) => f.message.facts[0]?.slice(0, 22))).toEqual(["A value shaped like a "]);
  });

  it("gives nothing for a value without the issued shape, unless the vendor also accepts keys of other shapes", () => {
    const report = scan({
      ".env.example": [
        // PostHog and Helicone accept only the keys they issue: another shape is a placeholder.
        "POSTHOG_PERSONAL_API_KEY=phx_ShapeTestShort01",
        "GATEWAY_KEY=sk-helicone-q7wd2ka-m4xt9bn",
        // A self-hosted Langfuse takes any key text from its configuration: still shown, at unresolved.
        "LANGFUSE_INIT_PROJECT_SECRET_KEY=sk-lf-ops7-k2m9q4zt",
      ].join("\n"),
    });
    expect(lines(report)).toEqual(["SH-003 unresolved .env.example:3"]);
    expect(inferences(report)).toEqual([OTHER_SHAPE_KEY]);
  });

  it("keeps a public key's own pattern as its shape (SH-002 at code)", () => {
    const report = scan({ ".env.example": `POSTHOG_KEY=${TOKEN}\n` });
    expect(lines(report)).toEqual(["SH-002 code .env.example:1"]);
  });
});

describe("the issued part is read wherever the key stands in its text", () => {
  const HEX = "4f0e9b2c7a1d8e3f6b5c0a9d2e7f1b4c";
  const DSN_PATTERN = kb.vendors.find((v) => v.vendor === "sentry")?.keys.find((k) => k.name === "DSN")?.pattern ?? "";

  it("reads the part of an anchored pattern after other text, and of every match", () => {
    expect(DSN_PATTERN.startsWith("^")).toBe(true);
    expect(groupValues(DSN_PATTERN, `--dsn https://${HEX}@o1.ingest.de.sentry.io/2`, 2)).toEqual([HEX]);
    expect(groupValues(DSN_PATTERN, `https://${HEX}@o1.ingest.de.sentry.io/2`, 2)).toEqual([HEX]);
    expect(groupValues("sk-lf-([A-Za-z0-9-]+)", `sk-lf-short then ${LF}`, 1)).toEqual(["short", LF.slice(6)]);
    expect(groupValues(DSN_PATTERN, `https://${HEX}@o1.ingest.de.sentry.io/`, 2)).toEqual([]);
  });

  it("reports a DSN after other text on a deployment line at code", () => {
    const report = scan({ Dockerfile: `FROM node:22-slim
RUN ./configure --error-dsn https://${HEX}@o1.ingest.de.sentry.io/2 && npm run build
` });
    expect(lines(report)).toEqual(["SH-002 code Dockerfile:2"]);
  });

  it("shows a DSN cut before its pattern's end at unresolved, never as a placeholder", () => {
    // The line's text ends at the first space: `https://<key>@host/` alone does not match the DSN pattern.
    const report = scan({ Dockerfile: `FROM node:22-slim
RUN ./configure --error-dsn https://${HEX}@o1.ingest.de.sentry.io/ && npm run build
` });
    expect(lines(report)).toEqual(["SH-002 unresolved Dockerfile:2"]);
    expect(inferences(report)).toEqual([UNVERIFIED_ISSUED_PART]);
  });
});

describe("a DSN's password is a secret only with the issued shape", () => {
  const HEX = "4f0e9b2c7a1d8e3f6b5c0a9d2e7f1b4c";
  const SECRET = "9c2e5a7b1d3f4e6a8b0c2d4f6a8e1b3d";

  it("reports a DSN with a password of the issued shape as a secret key at code", () => {
    const report = scan({ ".env.production": `SENTRY_DSN=https://${HEX}:${SECRET}@o1.ingest.de.sentry.io/2
` });
    expect(lines(report)).toEqual(["SH-003 code .env.production:1"]);
  });

  it.each([
    ["a filler", "xxxxxxxx"],
    ["a repeated character", "0".repeat(32)],
    ["another shape", "secret"],
  ])("reads a real public key with %s as its password as the public key it holds (SH-002), never a secret key", (_what, password) => {
    const report = scan({ ".env.production": `SENTRY_DSN=https://${HEX}:${password}@o1.ingest.de.sentry.io/2
` });
    expect(lines(report)).toEqual(["SH-002 code .env.production:1"]);
  });

  it("gives nothing for a filler public key with a filler password", () => {
    const report = scan({ ".env.production": `SENTRY_DSN=https://xxxxxxxx:xxxxxxxx@o1.ingest.de.sentry.io/2
` });
    expect(lines(report)).toEqual([]);
  });
});
