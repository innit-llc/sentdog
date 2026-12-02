// Inline suppression comments. The word comes from the name constant; a real comment (never a string or text)
// after code on the finding's line, or alone on the line before it, with a reason, suppresses the findings of
// the rules it names; one without a reason, without a rule id or naming no rule of the tool suppresses nothing
// and is listed; a suppressed finding never counts for --fail-on, is counted in the summary, and is listed with
// its reason under --verbose and in JSON. Fixtures for each comment form are under
// test/fixtures/SR-001/sentry/*suppress* and test/fixtures/SR-032/posthog/*suppress*.

import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { main, type CliIo } from "../../src/cli/main.ts";
import { SUPPRESSION_WORD } from "../../src/name.ts";
import { parseSuppressions, suppressionComment, suppressionText } from "../../src/report/suppress.ts";
import { commentFormAbove } from "../../src/report/comments.ts";
import { parseBlock } from "../../src/parse/parse.ts";
import { wholeFileBlock } from "../../src/extract/extract.ts";
import { RULES } from "../../src/rules/index.ts";
import { tempDir, writeTree, type TreeSpec } from "../harness/tree.ts";

const W = SUPPRESSION_WORD;
const KNOWN = new Set(RULES.map((r) => r.id));
const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const ids = (c: { line: number; ruleIds: readonly string[]; reason: string | null; problem: string | null; covers: number | null }) => [c.line, c.ruleIds, c.reason, c.problem, c.covers];

describe("parseSuppressions", () => {
  it("reads every comment form, a list of rule ids, the reason, and the line each covers", () => {
    const js = [
      `a(); // ${W} SR-001 -- public pages only`,
      `/* ${W} SR-001, SR-030 -- docs site */`,
      "",
      "b();",
      "const card = (",
      "  <section>",
      `    {/* ${W} SR-032 -- own name only */}`,
      "    <p className=\"ph-sensitive\">{name}</p>",
      "  </section>",
      ");",
    ].join("\n");
    expect(parseSuppressions("src/a.jsx", js, KNOWN).map(ids)).toEqual([
      [1, ["SR-001"], "public pages only", null, 1],
      [2, ["SR-001", "SR-030"], "docs site", null, 4],
      [7, ["SR-032"], "own name only", null, 8],
    ]);
    const html = [`<!-- ${W} SR-004 -- marketing page -->`, "<div>x</div>", `<p>x</p> <!-- ${W} SR-032 -- own name -->`].join("\n");
    expect(parseSuppressions("index.html", html, KNOWN).map(ids)).toEqual([
      [1, ["SR-004"], "marketing page", null, 2],
      [3, ["SR-032"], "own name", null, 3],
    ]);
  });

  it("a comment after code covers its own line only; one alone on its line covers the next line that is not blank (S1)", () => {
    const text = [
      `Sentry.init({ dsn: a, integrations: [r({ maskAllText: false })] }); // ${W} SR-001, SR-030 -- docs site only`,
      "Sentry.init({ dsn: b, integrations: [r({ maskAllText: false })] });",
      `/* ${W} SR-001 -- before code */ x({ maskAllText: false });`,
      `// ${W} SR-001 -- alone at the end`,
      "",
    ].join("\n");
    expect(parseSuppressions("src/a.ts", text, KNOWN).map((c) => [c.line, c.covers])).toEqual([[1, 1], [3, 3], [4, null]]);
  });

  it("a comment without a reason, with only the placeholder, without a rule id, or naming no rule of the tool is listed with what is wrong (S4)", () => {
    const text = [`// ${W} SR-001`, `// ${W} SR-001 --   `, `// ${W} -- why`, `// ${W} SR-099 -- why`, `// ${W} sr-001 -- why`, `// ${W} SR-001 -- <reason>`].join("\n");
    const problems = parseSuppressions("src/a.ts", text, KNOWN).map((c) => c.problem);
    expect(problems[0]).toMatch(/^no reason after "--"/);
    expect(problems[1]).toMatch(/^no reason after "--"/);
    expect(problems[2]).toMatch(/^no rule id after /);
    expect(problems[3]).toBe("names no rule of this tool: SR-099");
    expect(problems[4]).toBe("names no rule of this tool: sr-001");
    expect(problems[5]).toBe('the reason is the placeholder <reason>; write why the finding is intended after "--"');
  });

  it("the word in a string, a template literal, JSX text, an attribute or HTML text is not a comment (S2)", () => {
    const js = [
      `const s = "// ${W} SR-001 -- in a string";`,
      `const t = \`/* ${W} SR-001 -- in a template */\`;`,
      `const u = <h2>// ${W} SR-032 -- in JSX text</h2>;`,
      `const v = <p title="// ${W} SR-032 -- in an attribute" />;`,
    ].join("\n");
    expect(parseSuppressions("src/a.tsx", js, KNOWN)).toEqual([]);
    expect(parseSuppressions("index.html", `<p>// ${W} SR-032 -- in HTML text</p>\n<p class="ph-sensitive">x</p>`, KNOWN)).toEqual([]);
    expect(parseSuppressions("index.html", `<script>\n  const s = "// ${W} SR-001 -- in a string";\n</script>`, KNOWN)).toEqual([]);
  });

  it("# counts only in deployment files, and there nothing else does", () => {
    const text = [`# ${W} SH-002 -- install sets its own key`, `// ${W} SH-002 -- not a comment here`, `KEY=x # ${W} SH-003 -- local only`].join("\n");
    expect(parseSuppressions(".env", text, KNOWN).map((c) => [c.line, c.ruleIds, c.covers])).toEqual([
      [1, ["SH-002"], 2],
      [3, ["SH-003"], 3],
    ]);
    expect(parseSuppressions("src/a.ts", `# ${W} SH-002 -- not a comment in code`, KNOWN)).toEqual([]);
    expect(parseSuppressions("Dockerfile", `ENV KEY=x # ${W} SH-002 -- not a comment in a Dockerfile`, KNOWN)).toEqual([]);
  });
});

describe("the comment printed above a finding (S3)", () => {
  const tsx = [
    'import { PostHogProvider } from "posthog-js/react";',
    "export function App({ name }) {",
    "  return (",
    "    <PostHogProvider",
    '      apiKey="phc_x"',
    "    >",
    '      <p className="ph-sensitive">{name}</p>',
    "      text {name}",
    "    </PostHogProvider>",
    "  );",
    "}",
  ].join("\n");
  it("{/* */} only in the children of a JSX element; // before the root of return (and between attributes", () => {
    expect(commentFormAbove("src/App.tsx", tsx, 4)).toBe("line");
    expect(commentFormAbove("src/App.tsx", tsx, 5)).toBe("line");
    expect(commentFormAbove("src/App.tsx", tsx, 7)).toBe("jsx");
    expect(commentFormAbove("src/App.tsx", tsx, 8)).toBe("jsx");
    expect(commentFormAbove("src/App.tsx", tsx, 2)).toBe("line");
    // A line that starts with a closing tag is inside that element's children.
    expect(commentFormAbove("src/App.tsx", tsx, 9)).toBe("jsx");
    const closing = ["const card = (", "  <section>", "    <h2>", "      title", '    </h2><p className="ph-sensitive">{name}</p>', "  </section>", ");"].join("\n");
    expect(commentFormAbove("src/a.jsx", closing, 5)).toBe("jsx");
  });

  it("<!-- --> in markup, // in its scripts, none inside a start tag, # in deployment files, none in package.json", () => {
    const html = ["<div", '  class="ph-sensitive">x</div>', "<script>", "  init({ a: 1 });", "</script>", "<p>y</p>"].join("\n");
    expect(commentFormAbove("index.html", html, 1)).toBe("html");
    expect(commentFormAbove("index.html", html, 2)).toBe(null);
    expect(commentFormAbove("index.html", html, 4)).toBe("line");
    expect(commentFormAbove("index.html", html, 6)).toBe("html");
    expect(commentFormAbove(".env.production", "KEY=x", 1)).toBe("hash");
    expect(commentFormAbove("package.json", "{}", 1)).toBe(null);
  });

  it("each printed form, written above its line, parses and suppresses", () => {
    for (const [line, rule] of [[4, "SR-001"], [7, "SR-032"]] as const) {
      const lines = tsx.split("\n");
      const form = commentFormAbove("src/App.tsx", tsx, line);
      lines.splice(line - 1, 0, suppressionText(form ?? "line", [rule]).replace("<reason>", "checked by a test"));
      const text = lines.join("\n");
      expect(parseBlock(wholeFileBlock("src/App.tsx", "tsx", text)).ok, String(line)).toBe(true);
      expect(parseSuppressions("src/App.tsx", text, KNOWN).map((c) => [c.covers, c.problem])).toEqual([[line + 1, null]]);
    }
  });

  it("without the file, the line's text alone never gives {/* */}", () => {
    expect(suppressionComment("src/a.ts", "maskAllText: false,", ["SR-001"])).toBe(`// ${W} SR-001 -- <reason>`);
    expect(suppressionComment("src/a.tsx", '<p className="ph-sensitive">{name}</p>', ["SR-032"])).toBe(`// ${W} SR-032 -- <reason>`);
    expect(suppressionComment("index.html", '<div class="ph-sensitive">x</div>', ["SR-032"])).toBe(`<!-- ${W} SR-032 -- <reason> -->`);
    expect(suppressionComment("index.html", "maskAllText: false,", ["SR-001", "SR-030"])).toBe(`// ${W} SR-001, SR-030 -- <reason>`);
  });
});

const DSN = "https://public@o1.ingest.example.io/1";

function project(line: string): TreeSpec {
  return {
    "package.json": JSON.stringify({ name: "web", private: true, main: "src/main.ts", dependencies: { "@sentry/browser": "10.30.0" } }),
    "package-lock.json": JSON.stringify({ name: "web", lockfileVersion: 3, packages: { "": { name: "web", dependencies: { "@sentry/browser": "10.30.0" } }, "node_modules/@sentry/browser": { version: "10.30.0" } } }),
    "src/main.ts": [
      'import * as Sentry from "@sentry/browser";',
      "Sentry.init({",
      `  dsn: "${DSN}",`,
      "  replaysSessionSampleRate: 0.2,",
      line,
      "  integrations: [Sentry.replayIntegration({ maskAllText: false })],",
      "});",
      "",
    ].join("\n"),
  };
}

function run(spec: TreeSpec, args: string[] = []): { code: number; out: string; json: Record<string, unknown> } {
  const root = tempDir("suppress");
  dirs.push(root);
  writeTree(root, spec);
  let out = "";
  let written = "";
  const io: CliIo = {
    stdout: (t) => (out += t),
    stderr: () => {},
    cwd: root,
    env: { NO_COLOR: "1" },
    stdoutIsTTY: false,
    stderrIsTTY: false,
    writeFile: (_p, t) => (written = t),
    now: () => 0,
  };
  const code = main(["scan", "--target", root, "--format", "json", "--out", "r.json", ...args], io);
  return { code, out, json: JSON.parse(written) as Record<string, unknown> };
}

describe("a suppressed finding set in code with --fail-on", () => {
  it("without the comment the high finding fails CI (the control)", () => {
    const r = run(project(""));
    expect(r.code).toBe(1);
  });

  it("with the comment: exit 0 at --fail-on high and low, counted in the verdict, listed with its reason in JSON and --verbose", () => {
    for (const level of ["high", "low"]) {
      const r = run(project(`  // ${W} SR-001, SR-030 -- recorded pages show public documentation only`), ["--fail-on", level]);
      expect(r.code, level).toBe(0);
      const findings = r.json["findings"] as { ruleId: string; status: string; suppression: { reason: string; location: { startLine: number } } | null }[];
      const sr = findings.filter((f) => f.ruleId === "SR-001" || f.ruleId === "SR-030");
      expect(sr.map((f) => [f.ruleId, f.status, f.suppression?.reason, f.suppression?.location.startLine])).toEqual([
        ["SR-001", "suppressed", "recorded pages show public documentation only", 5],
        ["SR-030", "suppressed", "recorded pages show public documentation only", 5],
      ]);
      expect(r.json["suppressed"]).toEqual({ count: 2, invalid: [] });
      const lines = r.out.split("\n");
      expect(lines[1]).toMatch(/^Nothing fails CI · .*2 suppressed · exit 0$/);
      expect(lines.lastIndexOf(lines[1] as string)).toBeGreaterThan(1);
      expect(r.out).toContain("Suppressed by a comment: 2 findings (SR-001 high, SR-030 low), not counted for CI  (list: --verbose)");
      expect(r.out).not.toContain("Session replay records page text unmasked  set in code");
    }
    const verbose = run(project(`  // ${W} SR-001 -- public pages only`), ["--verbose"]);
    expect(verbose.out).toMatch(/src\/main\.ts:6 {2}SR-001 high Sentry: Session replay records page text unmasked · set in code · reason: public pages only \(src\/main\.ts:5\)/);
  });

  it("a comment without a reason suppresses nothing, fails CI as before, and is listed as ignored", () => {
    const r = run(project(`  // ${W} SR-001`));
    expect(r.code).toBe(1);
    const invalid = (r.json["suppressed"] as { invalid: { location: { startLine: number }; reason: string }[] }).invalid;
    expect(invalid.map((i) => [i.location.startLine, i.reason])).toEqual([[5, `no reason after "--" (write ${W} SR-001 -- <reason>)`]]);
    expect(r.out).toContain(`Suppression comment ignored at src/main.ts:5: no reason after "--"`);
  });

  it("a comment two lines above the finding does not apply", () => {
    const spec = project("");
    spec["src/main.ts"] = (spec["src/main.ts"] as string).replace("  replaysSessionSampleRate: 0.2,", `  // ${W} SR-001 -- public pages only\n  replaysSessionSampleRate: 0.2,`);
    expect(run(spec).code).toBe(1);
  });

  it("two setups on consecutive lines: a comment after the first covers only the first (S1)", () => {
    const spec = project("");
    spec["src/main.ts"] = [
      'import * as Sentry from "@sentry/browser";',
      `Sentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 0.2, integrations: [Sentry.replayIntegration({ maskAllText: false })] }); // ${W} SR-001, SR-030 -- the docs site shows public text only`,
      `Sentry.init({ dsn: "https://public@o2.ingest.example.io/2", replaysSessionSampleRate: 0.2, integrations: [Sentry.replayIntegration({ maskAllText: false })] });`,
      "",
    ].join("\n");
    const r = run(spec);
    expect(r.code).toBe(1);
    const findings = r.json["findings"] as { ruleId: string; status: string; location: { startLine: number } }[];
    expect(findings.filter((f) => f.ruleId === "SR-001").map((f) => [f.location.startLine, f.status])).toEqual([
      [2, "suppressed"],
      [3, "new"],
    ]);
  });

  it("the Fix of a finding left on a suppressed line keeps the accepted option (S5)", () => {
    const r = run(project(`  // ${W} SR-001 -- public pages only`), ["--fail-on", "low"]);
    const findings = r.json["findings"] as { ruleId: string; remediation: string; edit: unknown }[];
    const sr030 = findings.find((f) => f.ruleId === "SR-030");
    expect(sr030?.remediation).toBe("Mask the element attributes that can hold personal data (titles, placeholders, data attributes) in the replay settings. Setting maskAllText: true would also do it, but the comment at src/main.ts:5 accepts maskAllText as written for SR-001.");
    expect(sr030?.edit).toBe(null);
  });

  it("every finding says how to accept it as intended, with the exact comment", () => {
    const r = run(project(""));
    expect(r.out).toContain(`If this is intended: add // ${W} SR-001, SR-030 -- <reason> on the line above`);
  });
});
