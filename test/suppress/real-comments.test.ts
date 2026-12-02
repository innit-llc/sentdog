// Only a real comment counts. The word inside an Astro text expression's string or template
// literal, after an escaped quote in a quoted dotenv or YAML value, on a line inside a YAML block
// scalar, a multi-line quoted value or a Dockerfile heredoc is text, not a comment, and suppresses
// nothing. A line that holds only comments stands alone. A finding whose line starts inside text
// the file keeps is not told to insert a comment there.

import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { main, type CliIo } from "../../src/cli/main.ts";
import { CONFIG_FILE_NAME, SUPPRESSION_WORD } from "../../src/name.ts";
import { parseSuppressions } from "../../src/report/suppress.ts";
import { insideAt, literalSpans } from "../../src/report/comments.ts";
import { extractMarkup, markupComments } from "../../src/extract/extract.ts";
import { RULES } from "../../src/rules/index.ts";
import { syntheticKey } from "../harness/secret-values.ts";
import { tempDir, writeTree, type TreeSpec } from "../harness/tree.ts";

const W = SUPPRESSION_WORD;
// A realistic key is built at run time: no file holds one (test/language/secret-values).
const PERSONAL = syntheticKey("posthog_personal");
const KNOWN = new Set(RULES.map((r) => r.id));
const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
const covers = (file: string, text: string) => parseSuppressions(file, text, KNOWN).map((c) => [c.line, c.ruleIds, c.covers]);

describe("Astro text expressions: a literal or a script comment is not an HTML comment", () => {
  it("a string or template literal in {} holds no comment; one in markup still counts", () => {
    const fm = "---\n---\n";
    expect(covers("src/a.astro", `${fm}<body>\n{"<!-- ${W} SR-001 -- r -->"}<p>x</p>\n</body>`)).toEqual([]);
    expect(covers("src/a.astro", `${fm}<body>\n{'<!-- ${W} SR-001 -- r -->'}<p>x</p>\n</body>`)).toEqual([]);
    expect(covers("src/a.astro", `${fm}<body>\n{\`\n<!-- ${W} SR-001 -- r -->\n\`}<p>x</p>\n</body>`)).toEqual([]);
    expect(covers("src/a.astro", `${fm}<body>\n{/* <!-- ${W} SR-001 -- r --> */}<p>x</p>\n</body>`)).toEqual([]);
    expect(covers("src/a.astro", `${fm}<body>\n<!-- ${W} SR-032 -- r -->\n<p>x</p>\n</body>`)).toEqual([[4, ["SR-032"], 5]]);
    // Inside an element written in an expression, the text is markup again: a comment there counts.
    expect(covers("src/a.astro", `${fm}{show && <div>\n<!-- ${W} SR-032 -- r -->\n<p>Don't</p></div>}`)).toEqual([[4, ["SR-032"], 5]]);
  });

  it("markup after an expression is still read: elements, scripts and their contexts are unchanged", () => {
    const text = [
      "---",
      "---",
      `{show && <p>Don't stop</p>}`,
      `{items.map((i) => <li class={i}>{i.name ?? "it's"}</li>)}`,
      `{a.replace(/'/g, "")}`,
      '<div class="ph-sensitive">x</div>',
      "<script>console.log(1)</script>",
    ].join("\n");
    const r = extractMarkup("src/a.astro", "astro", text);
    expect(r.elements.map((e) => [e.tag, e.location.startLine])).toEqual([
      ["p", 3],
      ["li", 4],
      ["div", 6],
      ["script", 7],
    ]);
    // An Astro <script> is the component's own; no expression is open around it.
    expect(r.scripts.map((s) => [s.code, (s.enclosing ?? []).map((e) => e.kind)])).toEqual([["console.log(1)", ["component-instance"]]]);
    expect(markupComments("src/a.astro", "astro", `---\n---\n{"<script>x()</script>"}`).scripts).toEqual([]);
  });
});

describe("dotenv and YAML: quoted values and block scalars", () => {
  it("an escaped quote does not end a double-quoted value", () => {
    expect(covers(".env.development", `KEY="phx_x\\" # ${W} SH-003 -- r"`)).toEqual([]);
    expect(covers("docker-compose.yml", `services:\n  web:\n    environment:\n      KEY: "phc_x\\" # ${W} SH-002 -- r"`)).toEqual([]);
    expect(covers(".env", `KEY="phc_x\\"" # ${W} SH-002 -- r`)).toEqual([[1, ["SH-002"], 1]]);
    expect(covers("compose.yaml", `x:\n  KEY: 'phc_x''' # ${W} SH-002 -- r`)).toEqual([[2, ["SH-002"], 2]]);
  });

  it("a # line inside a YAML block scalar is its content; the comment on the header and after the block count", () => {
    const yaml = [
      "services:",
      "  web:",
      "    environment:",
      `      NOTE: | # ${W} SH-002 -- on the header line`,
      `        # ${W} SH-003 -- content of NOTE`,
      "",
      `        # ${W} SH-003 -- still content`,
      `    # ${W} SH-002 -- after the block`,
      "      KEY: phc_x",
      "      TEXT: >-",
      "        folded",
      `      # ${W} SH-002 -- after the second block`,
      "      OTHER: phc_y",
    ].join("\n");
    expect(covers("docker-compose.yml", yaml)).toEqual([
      [4, ["SH-002"], 4],
      [8, ["SH-002"], 9],
      [12, ["SH-002"], 13],
    ]);
  });

  it("a quote opens a YAML scalar only where one starts; a multi-line quoted value holds no comment", () => {
    expect(covers("values.yaml", `msg: it's here # ${W} SH-002 -- r`)).toEqual([[1, ["SH-002"], 1]]);
    expect(covers("values.yaml", `msg: "first\n  # ${W} SH-002 -- r\n  last"\nKEY: phc_x`)).toEqual([]);
    expect(covers(".env.production", `NOTE="first\n# ${W} SH-002 -- r\nsecond"\nKEY=phc_x`)).toEqual([]);
    expect(covers(".env.production", `NOTE=it's # ${W} SH-002 -- r`)).toEqual([[1, ["SH-002"], 1]]);
  });

  it("a # line in a Dockerfile heredoc is its body, not a comment", () => {
    expect(covers("Dockerfile", `FROM node:22\nRUN <<EOF\n# ${W} SH-002 -- r\necho phc_x\nEOF\n# ${W} SH-002 -- r2\nENV KEY=phc_x`)).toEqual([[6, ["SH-002"], 7]]);
  });
});

describe("a line that holds only comments stands alone (record 3)", () => {
  it("covers the next line, not its own", () => {
    expect(covers("src/a.js", `/* note */ // ${W} SR-001 -- r\nSentry.init({});`)).toEqual([[1, ["SR-001"], 2]]);
    expect(covers("index.html", `<!-- a --> <!-- ${W} SR-032 -- r -->\n<p>x</p>`)).toEqual([[1, ["SR-032"], 2]]);
    expect(covers("src/a.js", `x(); /* note */ // ${W} SR-001 -- r\ny();`)).toEqual([[1, ["SR-001"], 1]]);
  });
});

describe("the text a line starts inside of (item 1)", () => {
  const at = (file: string, text: string, line: number) => {
    const s = insideAt(literalSpans(file, text), line);
    return s === null ? null : [s.what, s.start.line];
  };
  it("template literals, strings, block and HTML comments, raw text, Vue and Svelte expressions", () => {
    expect(at("src/a.js", "const b = `\nhello\n`; Sentry.init({});", 3)).toEqual(["a template literal", 1]);
    expect(at("src/a.js", "const b = `${\nx}`;\nSentry.init({});", 2)).toEqual(null);
    expect(at("src/a.js", "/* a\n */ Sentry.init({});", 2)).toEqual(["a block comment", 1]);
    expect(at("src/a.js", "const s = 'a\\\nb'; Sentry.init({});", 2)).toEqual(["a string", 1]);
    expect(at("index.html", "<!-- a\n--><div class=\"ph-sensitive\">x</div>", 2)).toEqual(["an HTML comment", 1]);
    expect(at("index.html", "<textarea>\n</textarea><div class=\"ph-sensitive\">x</div>", 2)).toEqual(["the text of a <textarea>", 1]);
    expect(at("index.html", "<script>\nconst b = `\n`; init();\n</script>", 3)).toEqual(["a template literal", 2]);
    expect(at("src/C.vue", "<template>\n  {{ a +\n b }}<p class=\"ph-sensitive\">x</p>\n</template>", 3)).toEqual(["a {{ }} expression", 2]);
    expect(at("src/C.svelte", "{a +\n b}<p class=\"ph-sensitive\">x</p>", 2)).toEqual(["a { } expression", 1]);
    expect(at("src/a.astro", "---\n---\n{`\nx\n`}<p class=\"ph-sensitive\">x</p>", 5)).toEqual(["a template literal", 3]);
    expect(at("index.html", "<div>\n<p class=\"ph-sensitive\">x</p>\n</div>", 2)).toEqual(null);
  });
  it("YAML block scalars, quoted values over lines, Dockerfile heredocs", () => {
    expect(at("docker-compose.yml", "x:\n  NOTE: |\n    KEY=phc_x\n  KEY: phc_y", 3)).toEqual(["a YAML block scalar", 2]);
    expect(at("docker-compose.yml", "x:\n  NOTE: |\n    a\n  KEY: phc_y", 4)).toEqual(null);
    expect(at(".env.production", 'NOTE="a\nKEY=phc_x"\nB=1', 2)).toEqual(["a quoted value", 1]);
    expect(at("Dockerfile", "RUN <<EOF\necho phc_x\nEOF\nENV K=phc_y", 2)).toEqual(["a heredoc", 1]);
    expect(at("Dockerfile", "RUN <<EOF\necho phc_x\nEOF\nENV K=phc_y", 4)).toEqual(null);
  });
});

describe("the printed hint for a finding whose line starts inside a template literal (item 1)", () => {
  const DSN = "https://public@o1.ingest.example.io/1";
  const spec: TreeSpec = {
    "package.json": JSON.stringify({ name: "web", private: true, main: "src/main.ts", dependencies: { "@sentry/browser": "10.30.0" } }),
    "package-lock.json": JSON.stringify({ name: "web", lockfileVersion: 3, packages: { "": { name: "web", dependencies: { "@sentry/browser": "10.30.0" } }, "node_modules/@sentry/browser": { version: "10.30.0" } } }),
    "src/main.ts": [
      'import * as Sentry from "@sentry/browser";',
      "const banner = `",
      "hello",
      `\`; Sentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 0.2, integrations: [Sentry.replayIntegration({ maskAllText: false })] });`,
      "",
    ].join("\n"),
  };
  it("names the config file's rules setting instead of a comment that would change the template", () => {
    const root = tempDir("suppress-inside");
    dirs.push(root);
    writeTree(root, spec);
    let out = "";
    const io: CliIo = { stdout: (t) => (out += t), stderr: () => {}, cwd: root, env: { NO_COLOR: "1" }, stdoutIsTTY: false, stderrIsTTY: false, writeFile: () => {}, now: () => 0 };
    expect(main(["scan", "--target", root], io)).toBe(1);
    expect(out).toContain(
      `If this is intended: a comment cannot go above this line: it starts inside a template literal that begins at line 2, and a line added there would change that text; to turn SR-001 and SR-030 off for the whole project instead, set "rules": { "SR-001": "off", "SR-030": "off" } in ${CONFIG_FILE_NAME}`,
    );
    expect(out).not.toContain(`add // ${W}`);
  });
});

// The trees of the round-4 re-check, as written: each suppressed a finding before this round.
const RECHECK_TREES: Record<string, TreeSpec> = {
  "samestring": {
    "package.json": `{
  "name": "site",
  "private": true,
  "dependencies": { "astro": "5.0.0", "@sentry/browser": "8.40.0" }
}
`,
    "src/pages/index.astro": `---
---
<html><body>
{"<!-- ${W} SR-001 -- r1 -->"}<script>import * as Sentry from "@sentry/browser"; Sentry.init({ dsn: "https://public@o1.ingest.example.io/1", replaysSessionSampleRate: 0.2, integrations: [Sentry.replayIntegration({ maskAllText: false })] });</script>
</body></html>
`,
  },
  "template-alone": {
    "package.json": `{
  "name": "site",
  "private": true,
  "dependencies": { "astro": "5.0.0", "@sentry/browser": "8.40.0" }
}
`,
    "src/pages/index.astro": `---
---
<html><body>
{\`
<!-- ${W} SR-001 -- r1 -->
\`}<script>import * as Sentry from "@sentry/browser"; Sentry.init({ dsn: "https://public@o1.ingest.example.io/1", replaysSessionSampleRate: 0.2, integrations: [Sentry.replayIntegration({ maskAllText: false })] });</script>
</body></html>
`,
  },
  "esc": {
    ".env.development": `POSTHOG_PERSONAL_API_KEY="${PERSONAL}\\" # ${W} SH-003 -- r1"
`,
  },
  "yaml": {
    "docker-compose.yml": `services:
  web:
    build: .
    environment:
      NOTE: |
        # ${W} SH-003 -- r1
      POSTHOG_PERSONAL_API_KEY: ${PERSONAL}
`,
  },
  "s2-env-escaped-quote": {
    ".env.production": `POSTHOG_KEY="phc_FixtureDeployToken0123456789abcdefghijklmno\\" # ${W} SH-002 -- r1"
`,
  },
  "s2-yaml-block-scalar": {
    "docker-compose.yml": `services:
  web:
    build: .
    labels:
      note: |
        # ${W} SH-002 -- r1
    environment:
      POSTHOG_KEY: phc_FixtureDeployToken0123456789abcdefghijklmno
`,
  },
  "s2-yaml-block-scalar-adjacent": {
    "docker-compose.yml": `services:
  web:
    build: .
    environment:
      NOTE: |
        # ${W} SH-002 -- r1
      POSTHOG_KEY: phc_FixtureDeployToken0123456789abcdefghijklmno
`,
  },
  "s2-yaml-double-quoted-escape": {
    "docker-compose.yml": `services:
  web:
    environment:
      POSTHOG_KEY: "phc_FixtureDeployToken0123456789abcdefghijklmno\\" # ${W} SH-002 -- r1"
`,
  },
  "s2-astro-expr-string": {
    "Card.astro": `---
import posthog from "posthog-js";
posthog.init("phc_fixtureKey0123456789abcdefghijklmnopqrstuv", { api_host: "https://eu.i.posthog.com" });
---
<section>
  {"<!-- ${W} SR-032 -- r1 -->"}<p class="ph-sensitive">{a}</p>
</section>
`,
    "_config.json": `{
  "declared": {
    "dashboard": {
      "posthog": {
        "replay.blockSelector": "img, video",
        "replay.maskAllElementAttributes": "true"
      }
    }
  }
}
`,
    "package-lock.json": `{
  "name": "fixture-app",
  "version": "1.0.0",
  "lockfileVersion": 3,
  "requires": true,
  "packages": {
    "": {
      "name": "fixture-app",
      "version": "1.0.0",
      "dependencies": {
        "posthog-js": "1.300.0"
      }
    },
    "node_modules/posthog-js": {
      "version": "1.300.0"
    }
  }
}
`,
    "package.json": `{
  "name": "fixture-app",
  "version": "1.0.0",
  "private": true,
  "dependencies": {
    "posthog-js": "1.300.0"
  }
}
`,
  },
  "s2-astro-expr-template": {
    "Card.astro": `---
import posthog from "posthog-js";
posthog.init("phc_fixtureKey0123456789abcdefghijklmnopqrstuv", { api_host: "https://eu.i.posthog.com" });
---
<section>
  {\`<!-- ${W} SR-032 -- r1 -->\`}
  <p class="ph-sensitive">{a}</p>
</section>
`,
    "_config.json": `{
  "declared": {
    "dashboard": {
      "posthog": {
        "replay.blockSelector": "img, video",
        "replay.maskAllElementAttributes": "true"
      }
    }
  }
}
`,
    "package-lock.json": `{
  "name": "fixture-app",
  "version": "1.0.0",
  "lockfileVersion": 3,
  "requires": true,
  "packages": {
    "": {
      "name": "fixture-app",
      "version": "1.0.0",
      "dependencies": {
        "posthog-js": "1.300.0"
      }
    },
    "node_modules/posthog-js": {
      "version": "1.300.0"
    }
  }
}
`,
    "package.json": `{
  "name": "fixture-app",
  "version": "1.0.0",
  "private": true,
  "dependencies": {
    "posthog-js": "1.300.0"
  }
}
`,
  },
};

describe("the round-4 re-check trees: the word in text suppresses nothing", () => {
  const scan = (spec: TreeSpec): { code: number; json: { suppressed: { count: number }; findings: { ruleId: string; status: string }[] } } => {
    const root = tempDir("suppress-rc4");
    dirs.push(root);
    writeTree(root, spec);
    let written = "";
    const io: CliIo = { stdout: () => {}, stderr: () => {}, cwd: root, env: { NO_COLOR: "1" }, stdoutIsTTY: false, stderrIsTTY: false, writeFile: (_p, t) => (written = t), now: () => 0 };
    const config = spec["_config.json"] === undefined ? [] : ["--config", `${root}/_config.json`];
    const code = main(["scan", "--target", root, "--format", "json", "--out", "r.json", ...config], io);
    return { code, json: JSON.parse(written) };
  };
  // Exit 1: a high finding set in code fails CI once the text no longer suppresses it. The personal
  // keys of "esc" and "yaml" have PostHog's verified issued shape, so they are at "code" and fail CI too.
  const failing = new Set(["esc", "samestring", "template-alone", "yaml"]);
  for (const [name, spec] of Object.entries(RECHECK_TREES)) {
    it(name, () => {
      const r = scan(spec);
      expect(r.json.suppressed.count).toBe(0);
      expect(r.json.findings.length).toBeGreaterThan(0);
      expect(r.json.findings.every((f) => f.status === "new")).toBe(true);
      expect(r.code).toBe(failing.has(name) ? 1 : 0);
    });
  }
});
