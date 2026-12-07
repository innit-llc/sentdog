// The files a reader of the public repository and of the npm package sees first: README.md,
// CHANGELOG.md, LICENSE and the third-party notices. What they must say is checked against the code
// they describe, so the documents cannot drift from it: the products judged (the vendors a scan of the
// rule fixtures reports with `judged: true`), the number of rules, the packages bundled (the build's
// metafile) and their licence files.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { META_PATH } from "../../scripts/build.mjs";
// @ts-expect-error -- a plain ESM development script without type declarations
import { isJudgedFile } from "../../scripts/presence-import.mjs";
import { USAGE } from "../../src/cli/args.ts";
import { EXIT_FINDINGS, EXIT_OK, EXIT_TOOL_FAILURE } from "../../src/cli/exit.ts";
import { loadKnowledgeBase } from "../../src/kb/load.ts";
import { runScan } from "../../src/pipeline.ts";
import { classifyFile } from "../../src/walk/walk.ts";
import { vendorName } from "../../src/report/labels.ts";
import { TOOL_NAME } from "../../src/name.ts";
import { RULES } from "../../src/rules/index.ts";
import { KB_GAPS, checkLayout, fixtureConfig, listFixtureTree, materialise } from "../harness/fixtures.ts";
import { FIXTURES_ROOT, PACKAGE_ROOT } from "../harness/paths.ts";
import { LICENSE_MARKS } from "../harness/public-files.ts";
import { FORBIDDEN } from "../language/text-sources.ts";

const read = (rel: string) => readFileSync(path.join(PACKAGE_ROOT, rel), "utf8");
const README = read("README.md");
const CHANGELOG = read("CHANGELOG.md");
const PACKAGE = JSON.parse(read("package.json")) as { version: string; author?: string; keywords?: string[]; engines: { node: string } };
/** The product's name as written in prose (2026-11-30): the tool name with a capital. */
const DISPLAY_NAME = `${TOOL_NAME.charAt(0).toUpperCase()}${TOOL_NAME.slice(1)}`;
const sha256 = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");

/** The README's line cap per heading ("" is the text before the first "## " heading), set before it was written. */
const README_CAPS: Record<string, number> = {
  "": 20,
  "What a scan looks like": 26,
  "What it checks": 22,
  "Use it in CI": 32,
  "When a finding is intended": 14,
  "What it does not do": 12,
  Commands: 14,
  Licence: 8,
};

/** Lines under each "## " heading (the heading line not counted). */
function sections(md: string): Map<string, string[]> {
  const out = new Map<string, string[]>([["", []]]);
  let current = "";
  for (const line of md.replace(/\n$/, "").split("\n")) {
    const h = /^## (.+)$/.exec(line);
    if (h) {
      current = h[1] as string;
      out.set(current, []);
    } else out.get(current)!.push(line);
  }
  return out;
}

/**
 * The display names of the products judged in this version, as the reports say (the `judged` field of
 * the report's vendor list): every vendor that a scan of a rule fixture lists with `judged: true`, one
 * hit fixture per rule and subject folder. A product only shown as present (`_presence`) is never one.
 */
let judgedCache: string[] | null = null;
function judgedNames(): string[] {
  if (judgedCache !== null) return judgedCache;
  const ids = new Set<string>();
  const scanned = new Set<string>();
  for (const f of checkLayout(listFixtureTree(FIXTURES_ROOT)).fixtures) {
    const folder = `${f.group}/${f.subject}`;
    if (f.group.startsWith("_") || f.name.kind !== "hit" || KB_GAPS[f.rel] !== undefined || scanned.has(folder)) continue;
    scanned.add(folder);
    const target = materialise(FIXTURES_ROOT, f);
    for (const v of runScan({ target, config: fixtureConfig(target), experimental: false }).vendors) if (v.judged) ids.add(v.vendor);
  }
  judgedCache = [...ids].map((id) => vendorName(id as never)).sort();
  return judgedCache;
}

/** The comma-separated names after `label`, up to the next full stop. */
function namesAfter(text: string, label: string): string[] {
  const start = text.indexOf(label);
  expect(start, label).toBeGreaterThanOrEqual(0);
  const rest = text.slice(start + label.length);
  const end = rest.search(/\.(?:\s|$)/);
  return rest
    .slice(0, end)
    .replace(/\s+/g, " ")
    .split(",")
    .map((s) => s.trim())
    .sort();
}

describe("README.md", () => {
  it("keeps every section within the line cap set for it, and has no other section", () => {
    const s = sections(README);
    expect([...s.keys()]).toEqual(Object.keys(README_CAPS));
    for (const [h, lines] of s) expect(lines.length, h === "" ? "the first screen" : h).toBeLessThanOrEqual(README_CAPS[h] as number);
  });

  it("says on its first screen what the tool does and how to try it", () => {
    const first = sections(README).get("")!.join("\n");
    expect(first.split("\n")[0]).toBe(`# ${DISPLAY_NAME}`);
    expect(first).toContain(`npx ${TOOL_NAME} scan`);
    expect(first).toMatch(/session-replay, analytics and\s+error-monitoring SDKs/);
  });

  // Scans one hit fixture per folder (several hundred scans): under a full parallel run it can pass 60 s.
  it("names the products judged in this version, as the fixtures do", () => {
    expect(namesAfter(README, "Judged in this version:")).toEqual(judgedNames());
  }, 300_000);

  it("names exactly the knowledge base's judged vendors (a file with a machine-matched setup)", () => {
    expect(namesAfter(README, "Judged in this version:")).toEqual(kbJudgedNames());
  });

  it("states the formats, the --fail-on levels, the exit codes and the Node.js versions the code has", () => {
    const formats = /--format ([a-z|]+)\]/.exec(USAGE)?.[1]?.split("|");
    expect(/Formats: ((?:`[a-z]+`(?: \(default\))?(?:, )?)+)\./.exec(README)?.[1]?.match(/`([a-z]+)`/g)?.map((f) => f.slice(1, -1))).toEqual(formats);
    expect(README).toContain(`--fail-on ${/--fail-on ([a-z|]+)\]/.exec(USAGE)?.[1]}`);
    expect(README).toMatch(new RegExp(`\`${EXIT_OK}\` nothing fails\\s+CI, \`${EXIT_FINDINGS}\` findings fail CI, \`${EXIT_TOOL_FAILURE}\` the tool could not run`));
    const [low22, low24] = [...PACKAGE.engines.node.matchAll(/(\d+)\.(\d+)\.0/g)].map((m) => `${m[1]}.${m[2]}`);
    expect(PACKAGE.engines.node).toBe(`^${low22}.0 || >=${low24}.0`);
    expect(README).toContain(`Needs Node.js ${low22}+ on the ${low22?.split(".")[0]} line, or ${low24}+.`);
  });

  it("names the file types the walk reads as code, and each one it names is read", () => {
    const sentence = "It reads JavaScript and TypeScript (with JSX, Vue, Svelte, Astro, and script tags in HTML and server templates)";
    expect(README.replace(/\s+/g, " ")).toContain(sentence);
    expect(CHANGELOG.replace(/\s+/g, " ")).toContain("(with JSX, Vue, Svelte, Astro, and script tags in HTML and server templates)");
    const kinds = ["a.js", "a.ts", "a.jsx", "a.tsx", "a.vue", "a.svelte", "a.astro", "a.html", "a.php", "a.erb"].map((f) => classifyFile(f as never));
    expect(kinds).toEqual(["js", "ts", "jsx", "tsx", "vue", "svelte", "astro", "html", "template", "template"]);
  });

  it("pins the package's own version in its CI example", () => {
    expect([...README.matchAll(new RegExp(`npx ${TOOL_NAME}@([0-9.]+)`, "g"))].map((m) => m[1])).toEqual([PACKAGE.version]);
  });

  it("shows the knowledge base date the scan prints in its sample header", () => {
    expect([...README.matchAll(/knowledge base checked (\d{4}-\d{2}-\d{2})/g)].map((m) => m[1])).toEqual([loadKnowledgeBase().checked]);
  });
});

/** The display names of the knowledge base's judged files. */
function kbJudgedNames(): string[] {
  return loadKnowledgeBase()
    .vendors.filter((v) => isJudgedFile(v))
    .map((v) => vendorName(v.vendor))
    .sort();
}

describe("CHANGELOG.md", () => {
  const first = CHANGELOG.split(/^## /m)[1] ?? "";

  it("the newest entry says what is judged, what is only present, what was added and the known limits", () => {
    for (const h of ["### Judged", "### Shown as present only", "### Added", "### Known limits"]) expect(first).toContain(h);
  });

  it("names the products judged, as the fixtures do", () => {
    const judged = first.slice(first.indexOf("### Judged"), first.indexOf("### Shown as present only"));
    expect(namesAfter(judged, "found in the lockfile:")).toEqual(judgedNames());
  });

  it("names exactly the knowledge base's judged vendors", () => {
    const judged = first.slice(first.indexOf("### Judged"), first.indexOf("### Shown as present only"));
    expect(namesAfter(judged, "found in the lockfile:")).toEqual(kbJudgedNames());
  });

  it("counts the rules the tool has", () => {
    expect(/(\d+) rules on/.exec(first)?.[1]).toBe(String(RULES.length));
  });

  it("the newest entry is the package's version, with its date", () => {
    expect(first.split("\n")[0]).toMatch(new RegExp(`^${PACKAGE.version.replace(/\./g, "\\.")} \\((?:\\d{4}-\\d{2}-\\d{2}|unreleased)\\)$`));
  });
});

describe("package.json and its lockfile", () => {
  const lock = JSON.parse(read("package-lock.json")) as { version: string; packages: Record<string, { version?: string }> };
  it("the lockfile carries the package's version", () => {
    expect(lock.version).toBe(PACKAGE.version);
    expect(lock.packages[""]?.version).toBe(PACKAGE.version);
  });
  it("names INNIT LLC as the author", () => {
    expect(PACKAGE.author).toBe("INNIT LLC");
  });
  it("has about 20 keywords, and each product keyword names a judged product", () => {
    const generic = new Set(["privacy", "session-replay", "analytics", "error-monitoring", "sdk", "configuration", "static-analysis", "linter", "ci", "sarif"]);
    const keywords = PACKAGE.keywords ?? [];
    expect(keywords.length).toBeGreaterThanOrEqual(15);
    expect(keywords.length).toBeLessThanOrEqual(25);
    expect(new Set(keywords).size).toBe(keywords.length);
    const judged = loadKnowledgeBase().vendors.filter((v) => isJudgedFile(v));
    for (const k of keywords.filter((x) => !generic.has(x))) {
      expect(
        judged.some((v) => v.vendor === k || v.vendor.startsWith(`${k}-`) || vendorName(v.vendor).toLowerCase().split(/\s+/).includes(k)),
        k,
      ).toBe(true);
    }
  });
});

describe("wording of the public documents", () => {
  for (const [name, text] of [
    ["README.md", README],
    ["CHANGELOG.md", CHANGELOG],
  ] as const) {
    it(`${name}: source-available, never "open source", and no legal-conclusion word`, () => {
      expect(text).not.toMatch(/open[\s-]source/i);
      expect(text.split("\n").filter((l) => FORBIDDEN.test(l))).toEqual([]);
    });
  }
  it("README.md calls the licence source-available", () => {
    expect(README).toContain("source-available");
  });
  /** A sentence that says what a later release will do (owner, 2026-12-02: no public file states a plan). */
  const PLAN = /\b(?:later|future|next|coming|upcoming) (?:releases?|versions?)\b|\bwill (?:be )?(?:judge|judged|read|support|supported|add|added|cover|covered|check|checked)\b|\broadmap\b|\bplanned\b|\bnot yet\b|\bfor now\b|\bgroup by group\b/i;
  for (const name of ["README.md", "CHANGELOG.md", "ARCHITECTURE.md", "action.yml"]) {
    it(`${name} states no plan for a later release`, () => {
      expect(read(name).split("\n").filter((l) => PLAN.test(l))).toEqual([]);
    });
  }
  it("README.md states the licence's Competing Use and that the product names are their owners'", () => {
    const licence = sections(README).get("Licence")!.join(" ").replace(/\s+/g, " ");
    expect(licence).toContain(
      `any purpose other than a Competing Use: making it available to others in a commercial product or service that substitutes for it, substitutes for another product or service we offer using it that exists on the date we make ${DISPLAY_NAME} available, or offers the same or substantially similar functionality (see LICENSE).`,
    );
    expect(licence).toContain(`Product names are trademarks of their owners; ${DISPLAY_NAME} is not affiliated with them.`);
  });
});

describe("LICENSE (2026-11-30: FSL-1.1-ALv2, INNIT LLC)", () => {
  const text = read("LICENSE");
  it("is the FSL-1.1-ALv2 text with INNIT LLC as the licensor", () => {
    for (const re of LICENSE_MARKS) expect(text).toMatch(re);
  });
  it("is the official template unchanged but for the notice line", () => {
    // https://fsl.software/FSL-1.1-ALv2.template.md, retrieved 2026-11-30.
    const template = text.replace(/^Copyright \d{4}(?:-\d{4})? INNIT LLC$/m, "Copyright ${year} ${licensor name}");
    expect(sha256(template)).toBe("36b6082235c0a2105174927fc57cc6ae9c41f45a08af2bdcaee18a8dace56177");
  });
  it("is named in package.json", () => {
    expect(JSON.parse(read("package.json")).license).toBe("FSL-1.1-ALv2");
  });
});

describe("THIRD-PARTY-NOTICES.txt", () => {
  const notices = read("THIRD-PARTY-NOTICES.txt");
  const blocks = notices.split(/^={20,}$/m).slice(1);

  it("lists exactly the packages the bundle carries, at the versions installed", () => {
    const meta = JSON.parse(readFileSync(META_PATH, "utf8")) as { inputs: Record<string, unknown> };
    const bundled = new Set<string>();
    for (const input of Object.keys(meta.inputs)) {
      const m = /node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(input);
      if (m) bundled.add(m[1] as string);
    }
    const listed = blocks.map((b) => /^Package: (.+)$/m.exec(b)?.[1]);
    expect(listed.sort()).toEqual([...bundled].sort());
    for (const b of blocks) {
      const name = /^Package: (.+)$/m.exec(b)![1]!;
      const pkg = JSON.parse(readFileSync(path.join(PACKAGE_ROOT, "node_modules", name, "package.json"), "utf8")) as { version: string; license: string };
      expect(/^Version: (.+)$/m.exec(b)?.[1], name).toBe(pkg.version);
      expect(/^Declared licence: (.+)$/m.exec(b)?.[1], name).toBe(pkg.license);
    }
  });

  it("carries each licence text unchanged from the package's licence file", () => {
    for (const b of blocks) {
      const name = /^Package: (.+)$/m.exec(b)![1]!;
      const file = /^Licence file in the package: (.+)$/m.exec(b)![1]!;
      const original = readFileSync(path.join(PACKAGE_ROOT, "node_modules", name, file), "utf8");
      const copied = /----- BEGIN LICENCE TEXT -----\n([\s\S]*?)\n----- END LICENCE TEXT -----/.exec(b)?.[1];
      expect(copied, name).toBe(original.replace(/\n+$/, ""));
      expect(/^Text sha256: (.+)$/m.exec(b)?.[1], name).toBe(sha256(original));
    }
  });

  it("is published with the bundle", () => {
    expect(JSON.parse(read("package.json")).files).toContain("THIRD-PARTY-NOTICES.txt");
  });

  it("the SARIF schema used by the tests carries the OASIS notice, for the exact file in the repository", () => {
    const notice = read("test/report/schema/NOTICE.txt");
    expect(notice).toContain("Copyright © OASIS Open 2023. All Rights Reserved.");
    expect(notice).toContain(sha256(readFileSync(path.join(PACKAGE_ROOT, "test/report/schema/sarif-schema-2.1.0.json"))));
  });
});
