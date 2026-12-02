// ER-002's message names only the parts of a failed request the SDK attaches (AJ1 D1): each group of
// the knowledge base's `headersWhen` row says what it attaches (KbWhenRow.parts), and only the groups
// that hold are named. `httpHeaders: { request: false, response: false }` attaches no headers; in
// the versions that read `httpHeaders` only through `.request` and `.response`, `httpHeaders: false`
// leaves both on.

import { rmSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config/config.ts";
import { createTargetFs } from "../../src/io/target-fs.ts";
import { runScan } from "../../src/pipeline.ts";
import type { Finding } from "../../src/types.ts";
import { tempDir, writeTree } from "../harness/tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function er002(version: string, options: string): Finding[] {
  const root = tempDir("er-002-parts");
  dirs.push(root);
  const deps = { "@sentry/browser": version };
  writeTree(root, {
    "package.json": JSON.stringify({ name: "app", version: "1.0.0", main: "src/main.js", dependencies: deps }),
    "package-lock.json": JSON.stringify({ name: "app", lockfileVersion: 3, packages: { "": { name: "app", dependencies: deps }, "node_modules/@sentry/browser": { version } } }),
    "src/main.js": [
      'import * as Sentry from "@sentry/browser";',
      "const settings = globalThis.settings;",
      `Sentry.init({ dsn: "https://public@o1.ingest.example.io/1", ${options}, integrations: [Sentry.httpClientIntegration()] });`,
      "",
    ].join("\n"),
  });
  const report = runScan({ target: root, config: loadConfig(createTargetFs(root), null), experimental: false });
  return report.findings.filter((f) => f.ruleId === "ER-002");
}

/** The ER-002 inference that names what the integration attaches. */
function said(fs: Finding[]): string[] {
  return fs.flatMap((f) => f.message.inferences.map((i) => i.text).filter((t) => t.includes("httpClientIntegration attaches") || t.startsWith("Whether httpClientIntegration")));
}

describe("ER-002 names only the parts whose group holds", () => {
  it("cookies off, both header lists set: request and response headers, not cookies (a warning: sensitive names replaced)", () => {
    const f = er002("11.17.0", 'dataCollection: { cookies: false, httpHeaders: { request: { deny: ["authorization"] }, response: { deny: ["set-cookie"] } } }');
    expect(f.map((x) => `${x.severity} ${x.certainty}`)).toEqual(["warning code"]);
    expect(said(f)).toEqual(["With version 11.17.0, httpClientIntegration attaches request headers and response headers; the SDK replaces values whose names look sensitive with a placeholder (knowledge base, >=11.0.0 <=11.17.0)"]);
  });

  it("httpHeaders { request: false, response: false } and cookies off: nothing attached (a note)", () => {
    const f = er002("11.17.0", "dataCollection: { cookies: false, httpHeaders: { request: false, response: false } }");
    expect(f.map((x) => `${x.severity} ${x.certainty}`)).toEqual(["note code"]);
    expect(said(f)).toEqual(["With version 11.17.0, httpClientIntegration attaches no request headers, response headers or cookies; error events carry the URL, method and status"]);
  });

  it("httpHeaders false: cookies only; one side off: the other side's headers", () => {
    expect(said(er002("11.17.0", "dataCollection: { httpHeaders: false }"))).toEqual([expect.stringMatching(/^With version 11\.17\.0, httpClientIntegration attaches cookies; the SDK replaces/)]);
    expect(said(er002("11.17.0", "dataCollection: { cookies: false, httpHeaders: { request: false } }"))).toEqual([expect.stringMatching(/^With version 11\.17\.0, httpClientIntegration attaches response headers; the SDK replaces/)]);
  });

  it("what the code leaves open is said as open, beside what is attached for certain", () => {
    expect(said(er002("11.17.0", "dataCollection: { cookies: settings.cookies, httpHeaders: false }"))).toEqual(["Whether httpClientIntegration attaches cookies could not be told from the code (knowledge base, >=11.0.0 <=11.17.0)"]);
    expect(said(er002("11.17.0", "dataCollection: { cookies: settings.cookies }"))).toEqual([
      "With version 11.17.0, httpClientIntegration attaches request headers and response headers; whether it also attaches cookies could not be told from the code; the SDK replaces values whose names look sensitive with a placeholder (knowledge base, >=11.0.0 <=11.17.0)",
    ]);
  });

  it("before 10.75.0 httpHeaders: false leaves both header sides on; from 10.75.0 it turns both off", () => {
    expect(said(er002("10.60.0", "dataCollection: { cookies: false, httpHeaders: false }"))).toEqual([expect.stringMatching(/^With version 10\.60\.0, httpClientIntegration attaches request headers and response headers; .*\(knowledge base, >=10\.56\.0 <10\.75\.0\)$/)]);
    expect(said(er002("10.78.0", "dataCollection: { cookies: false, httpHeaders: false }"))).toEqual([expect.stringMatching(/^With version 10\.78\.0, httpClientIntegration attaches no request headers, response headers or cookies/)]);
  });

  it("before 10.56.0 sendDefaultPii attaches all three, copied as they are (an error)", () => {
    const f = er002("10.30.0", "sendDefaultPii: true");
    expect(f.map((x) => x.severity)).toEqual(["error"]);
    expect(said(f)).toEqual(["With version 10.30.0, httpClientIntegration attaches request headers, response headers and cookies, copied as they are (knowledge base, >=7.120.4 <10.56.0)"]);
  });
});
