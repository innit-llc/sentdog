// A suppression comment's reason is text from the scanned code, so every output format prints it
// through the same redaction as quoted evidence (Markdown, the terminal with --verbose, JSON and
// SARIF). The problem printed for an ignored comment, which may quote a placeholder reason, is
// redacted too.

import { rmSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { SUPPRESSION_WORD } from "../../src/name.ts";
import { tempDir, writeTree, type TreeSpec } from "../harness/tree.ts";
import { CI_TREE, runCli } from "./ci-tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

// Written from scratch: a personal key of the shape the knowledge base marks secret, and a URL with a password.
const KEY = `phx_${"Ab3".repeat(16)}`;
const URL_SECRET = "pa55word-in-url";
const PLACEHOLDER_KEY = `phs_${"Zy9".repeat(16)}`;

function tree(): string {
  const index = (CI_TREE["src/index.ts"] as string)
    .replace("product photos only, no customer media", `product photos only; staging key ${KEY} at https://ops:${URL_SECRET}@staging.example.test/`)
    .replace('  dsn: "https://public@o1.ingest.de.sentry.io/1",', `  // ${SUPPRESSION_WORD} SR-001 -- <${PLACEHOLDER_KEY}>\n  dsn: "https://public@o1.ingest.de.sentry.io/1",`);
  const spec: TreeSpec = { ...CI_TREE, "src/index.ts": index };
  const root = tempDir("reason-redaction");
  dirs.push(root);
  writeTree(root, spec);
  return root;
}

const SECRETS = [KEY, URL_SECRET, PLACEHOLDER_KEY];

describe("suppression reasons are redacted in every output format", () => {
  const root = tree();
  const outputs: [string, string[]][] = [
    ["markdown", ["scan", "--target", root, "--format", "md"]],
    ["terminal --verbose", ["scan", "--target", root, "--verbose"]],
    ["json", ["scan", "--target", root, "--format", "json"]],
    ["sarif", ["scan", "--target", root, "--format", "sarif"]],
  ];

  for (const [name, args] of outputs) {
    it(`${name}: the reason is printed, its key and the URL's password are not`, () => {
      const run = runCli(args);
      const text = `${run.out}${run.err}`;
      expect(text).toContain("product photos only; staging key phx_<redacted>");
      expect(text).toContain("https://ops:<redacted>@staging.example.test/");
      for (const s of SECRETS) expect(text, `${name} prints ${s.slice(0, 6)}`).not.toContain(s);
    });
  }

  it("the problem of an ignored comment that quotes a placeholder reason is redacted (terminal and JSON)", () => {
    const json = JSON.parse(runCli(["scan", "--target", root, "--format", "json"]).out) as { suppressed: { count: number; invalid: { reason: string }[] } };
    expect(json.suppressed.count).toBe(1);
    expect(json.suppressed.invalid.map((i) => i.reason)).toEqual(["the reason is the placeholder <phs_<redacted>>; write why the finding is intended after \"--\""]);
    expect(runCli(["scan", "--target", root]).out).toContain("<phs_<redacted>>");
  });
});
