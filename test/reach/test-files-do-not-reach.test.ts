// "test folders do not reach". A file found only by a name pattern (a framework
// row's glob, or an HTML page whose scripts are entries because it is HTML) is never an entry when it
// is a test, spec, story, mock or fixture file or sits in such a folder; a glob-only match must not
// end as "reached". The property part runs over every row of the built knowledge base.

import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { createTargetFs, nodeFs } from "../../src/io/target-fs.ts";
import { loadKnowledgeBase } from "../../src/kb/load.ts";
import { computeReachability, findEntryPoints, frameworkPackages, isTestLikePath } from "../../src/reach/reach.ts";
import { globToRegExp } from "../../src/effective/value.ts";
import { walkTarget } from "../../src/walk/walk.ts";
import { tempDir, writeTree } from "../harness/tree.ts";
import { frameworkKb, target } from "./helpers.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const kb = loadKnowledgeBase();
const init = `import * as Sentry from "@sentry/browser";\nSentry.init({ dsn: "https://k@o1.ingest.example.test/1" });\n`;

function reachOf(files: Record<string, string>, file: string): string {
  const root = tempDir("test-reach-");
  dirs.push(root);
  writeTree(root, files);
  const fs = createTargetFs(root, nodeFs);
  const walk = walkTarget(fs.root, nodeFs, { include: [], exclude: [] });
  const entries = findEntryPoints(fs, walk.files, kb);
  return computeReachability(fs, walk.files, entries, file).status;
}

const pkg = (deps: Record<string, string>) => JSON.stringify({ name: "app", private: true, dependencies: deps });

describe("instances an earlier review found", () => {
  const next = { "package.json": pkg({ next: "15.1.0", react: "19.0.0" }), "app/dashboard/page.tsx": init };
  it("Next.js: the page is reached, its test and story files are not", () => {
    const tree = { ...next, "app/dashboard/page.test.tsx": init, "app/dashboard/page.stories.tsx": init, "app/dashboard/__tests__/page.tsx": init };
    expect(reachOf(tree, "app/dashboard/page.tsx")).toBe("reached");
    for (const f of ["app/dashboard/page.test.tsx", "app/dashboard/page.stories.tsx", "app/dashboard/__tests__/page.tsx"]) expect([f, reachOf(tree, f)]).toEqual([f, "not-reached"]);
  });

  it("SvelteKit: only + files route; a colocated test is not reached", () => {
    const tree = { "package.json": pkg({ "@sveltejs/kit": "2.0.0", svelte: "5.0.0" }), "src/routes/+page.svelte": `<script>${init}</script>\n`, "src/routes/page.svelte.test.ts": init, "src/routes/helper.ts": init, "src/routes/+page.spec.ts": init };
    expect(reachOf(tree, "src/routes/+page.svelte")).toBe("reached");
    for (const f of ["src/routes/page.svelte.test.ts", "src/routes/helper.ts", "src/routes/+page.spec.ts"]) expect([f, reachOf(tree, f)]).toEqual([f, "not-reached"]);
  });

  it("Vite: index.html's script is reached; a script loaded only by a test fixture page is not; another page needs the config", () => {
    const tree = {
      "package.json": pkg({ vite: "6.0.0" }),
      "index.html": `<script type="module" src="/src/main.ts"></script>\n`,
      "src/main.ts": init,
      "tests/fixtures/page.html": `<script type="module" src="../../src/fixture-init.ts"></script>\n`,
      "src/fixture-init.ts": init,
      "cypress/support/app.html": `<script src="../../src/cy-init.ts"></script>\n`,
      "src/cy-init.ts": init,
    };
    expect(reachOf(tree, "src/main.ts")).toBe("reached");
    expect(reachOf(tree, "src/fixture-init.ts")).toBe("not-reached");
    expect(reachOf(tree, "src/cy-init.ts")).toBe("not-reached");
  });

  it("a test-like file is never reached, even when a package.json field names it", () => {
    const tree = { "package.json": JSON.stringify({ name: "app", main: "test/run.js" }), "test/run.js": init };
    expect(reachOf(tree, "test/run.js")).toBe("not-reached");
  });
});

describe("every path segment from the scan root counts, also inside a nested app", () => {
  const app = "tests/fixtures/next-app";
  const tree = {
    "package.json": pkg({ react: "19.0.0" }),
    [`${app}/package.json`]: pkg({ next: "15.1.0", react: "19.0.0", "@sentry/nextjs": "10.0.0" }),
    [`${app}/next.config.js`]: `const { withSentryConfig } = require("@sentry/nextjs");\nmodule.exports = withSentryConfig({});\n`,
    [`${app}/sentry.client.config.ts`]: `import * as Sentry from "@sentry/nextjs";\nSentry.init({ dsn: "https://k@o1.ingest.example.test/1" });\n`,
    [`${app}/app/x/page.tsx`]: init,
    [`${app}/app/x/helper.ts`]: init,
  };
  it("a fixture app with its own package.json reaches nothing", () => {
    for (const f of [`${app}/sentry.client.config.ts`, `${app}/app/x/page.tsx`, `${app}/app/x/helper.ts`]) expect([f, reachOf(tree, f)]).toEqual([f, "not-reached"]);
  });
  it("the same app outside a test folder is reached (the filter is the only difference)", () => {
    const moved = Object.fromEntries(Object.entries(tree).map(([k, t]) => [k.replace(app, "apps/web"), t]));
    expect(reachOf(moved, "apps/web/app/x/page.tsx")).toBe("reached");
  });
  it("a real file imported only by a test file is not reached through it", () => {
    const t = { "package.json": JSON.stringify({ name: "app", main: "src/main.js" }), "src/main.js": "export const a = 1;\n", "src/sentry.js": init, "src/__tests__/setup.js": `import "../sentry.js";\n` };
    expect(reachOf(t, "src/sentry.js")).toBe("not-reached");
  });
});

/** One concrete path a glob matches (`**` -> one folder, `*` -> "x", `{a,b}` -> a). */
function sample(glob: string): string {
  return glob.replace(/\{([^,}]+)[^}]*\}/g, "$1").replace(/\*\*\//g, "x/").replace(/\/\*\*$/, "/x.ts").replace(/\*/g, "x");
}

function variants(path: string): string[] {
  const slash = path.lastIndexOf("/");
  const dir = slash < 0 ? "" : path.slice(0, slash + 1);
  const base = path.slice(slash + 1);
  const dot = base.indexOf(".");
  const stem = dot < 0 ? base : base.slice(0, dot);
  const ext = dot < 0 ? ".ts" : base.slice(dot);
  return [`${dir}${stem}.test${ext}`, `${dir}${stem}.stories${ext}`, `${dir}__tests__/${base}`, `${dir}__mocks__/${base}`, `${dir}fixtures/${base}`];
}

describe("property: no framework row of the built knowledge base reaches a test, story, mock or fixture file", () => {
  const rows = kb.vendors.flatMap((v) => [...(v.frameworkEntries ?? []), ...(v.frameworkInitFiles ?? [])]).filter((r) => r.status !== "unverified" && r.requires === undefined && r.loadedBy !== "user" && frameworkPackages(r.framework) !== null);
  it("the table is not empty", () => expect(rows.length).toBeGreaterThan(5));

  for (const row of rows) {
    const globs = row.files.filter((g) => !g.includes("#")).map((g) => ({ g, re: globToRegExp(g) }));
    const paths = [...new Set(globs.map(({ g }) => sample(g)))].filter((p) => /\.[a-z]+$/.test(p) && !isTestLikePath(p)).map((p) => (p.endsWith(".html") ? p : p.replace(/\.(?:[a-z]+)$/, (e) => (/\.(?:js|jsx|ts|tsx|vue|svelte|astro|mjs|cjs)$/.test(e) ? e : ".ts"))));
    if (paths.length === 0) continue;
    it(`${row.framework}: ${row.files.slice(0, 3).join(", ")}`, () => {
      const deps = Object.fromEntries((frameworkPackages(row.framework) ?? []).map((p) => [p, "1.0.0"]));
      const tree: Record<string, string> = { "package.json": pkg(deps) };
      const testLike: string[] = [];
      for (const p of paths) {
        tree[p] = init;
        for (const t of variants(p)) {
          if (!globs.some(({ re }) => re.test(t))) continue; // the variant is not even named by the row
          tree[t] = init;
          testLike.push(t);
        }
      }
      const t = target(tree, kb);
      const entryFiles = new Set(t.entries.map((e) => e.file));
      for (const f of testLike) expect([row.framework, f, entryFiles.has(f)]).toEqual([row.framework, f, false]);
    });
  }

  it("the helper agrees with the names it is meant to catch", () => {
    for (const p of ["a/page.test.tsx", "a/page.spec.ts", "a/Button.stories.tsx", "a/api.mock.js", "__tests__/a.ts", "tests/fixtures/page.html", "src/__mocks__/x.ts", "cypress/e2e/a.cy.ts"]) expect([p, isTestLikePath(p)]).toEqual([p, true]);
    for (const p of ["app/page.tsx", "src/routes/+page.svelte", "src/latest.ts", "contest/page.tsx", "app/testimonials/page.tsx"]) expect([p, isTestLikePath(p)]).toEqual([p, false]);
  });

  it("a synthetic row with a catch-all glob still skips test files (the rule is in the stage, not in the rows)", () => {
    const t = target({ "package.json": pkg({ acmefw: "1.0.0" }), "src/a.ts": init, "src/a.test.ts": init }, frameworkKb([{ framework: "react", files: ["src/**"], side: "client", status: "verified-doc", evidence: [] } as never]));
    expect(t.entries.map((e) => e.file)).toEqual([]);
    const t2 = target({ "package.json": pkg({ react: "19.0.0" }), "src/a.ts": init, "src/a.test.ts": init }, frameworkKb([{ framework: "react", files: ["src/**"], side: "client", loadedBy: "framework", status: "verified-doc", evidence: [] } as never]));
    expect(t2.entries.map((e) => e.file)).toEqual(["src/a.ts"]);
  });
});

describe("a test-like file is never a link in an import chain", () => {
  it("an entry that imports a test helper which imports the init file: the init file is not reached through it", () => {
    const tree = {
      "package.json": JSON.stringify({ name: "app", private: true, main: "src/main.js" }),
      "src/main.js": `import "./__tests__/helper.js";\n`,
      "src/__tests__/helper.js": `import "../monitoring.js";\n`,
      "src/monitoring.js": init,
    };
    expect(reachOf(tree, "src/monitoring.js")).toBe("not-reached");
    // The same chain through a shipped file is reached (the guard, not the tree, decides).
    expect(reachOf({ ...tree, "src/main.js": `import "./lib/helper.js";\n`, "src/lib/helper.js": `import "../monitoring.js";\n` }, "src/monitoring.js")).toBe("reached");
  });
});

describe("example and docs folders by position", () => {
  it("names the folders only at the scan root or beside a package.json; a docs folder with its own package.json is a project", async () => {
    const { projectLayout } = await import("../../src/walk/test-like.ts");
    const layout = projectLayout(["package.json", "apps/web/package.json", "apps/docs/package.json", "docs2/docs/package.json", "packages/ui/package.json", "site/docs/examples/x/package.json"]);
    for (const p of ["examples/next-app/src/main.js", "demo/index.html", "docs/index.html", "doc/a.js", "storybook/a.js", "samples/a/b.js", "apps/web/demo/main.js", "apps/web/docs/a.js", "packages/ui/examples/a.js"])
      expect([p, isTestLikePath(p, layout)]).toEqual([p, true]);
    for (const p of ["apps/docs/src/main.js", "src/pages/docs/index.js", "src/pages/demo/index.js", "src/examples/a.js", "apps/web/src/docs/a.js", "lib/sample/a.js"])
      expect([p, isTestLikePath(p, layout)]).toEqual([p, false]);
  });
});
