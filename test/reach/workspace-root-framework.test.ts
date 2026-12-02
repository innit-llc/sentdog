// Reach looks for a framework's package in the app's own package.json, then in its workspace root's
// (npm/yarn `workspaces`, pnpm-workspace.yaml `packages`), so a Next.js app of a monorepo whose
// `next` is declared only at the root gets its entries. A package.json the workspace does not list
// gets nothing from the root. Synthetic trees only.

import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { createTargetFs, nodeFs } from "../../src/io/target-fs.ts";
import { loadKnowledgeBase } from "../../src/kb/load.ts";
import { findEntryPoints, pnpmWorkspaceGlobs } from "../../src/reach/reach.ts";
import { walkTarget } from "../../src/walk/walk.ts";
import { tempDir, writeTree, type TreeSpec } from "../harness/tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function frameworkEntries(spec: TreeSpec): string[] {
  const root = tempDir("wsroot");
  dirs.push(root);
  writeTree(root, spec);
  const fs = createTargetFs(root, nodeFs);
  const walk = walkTarget(fs.root, nodeFs, { include: [], exclude: [] });
  return findEntryPoints(fs, walk.files, loadKnowledgeBase())
    .filter((e) => e.kind === "framework-entry")
    .map((e) => e.file)
    .sort();
}

const APP = {
  "apps/web/package.json": JSON.stringify({ name: "web", private: true, scripts: { build: "next build" } }),
  "apps/web/src/app/layout.tsx": "export default function Layout({ children }) { return children; }\n",
  "apps/web/src/app/page.tsx": "export default function Page() { return null; }\n",
};
const ROOT_DEPS = { dependencies: { next: "15.5.0", react: "19.1.0" } };

describe("a framework declared at the workspace root", () => {
  it("npm/yarn `workspaces`: the member app gets its framework entries", () => {
    const got = frameworkEntries({ "package.json": JSON.stringify({ name: "mono", private: true, workspaces: ["apps/*"], ...ROOT_DEPS }), ...APP });
    expect(got).toEqual(["apps/web/src/app/layout.tsx", "apps/web/src/app/page.tsx"]);
  });

  it("yarn's `{ packages }` form and pnpm-workspace.yaml alike", () => {
    expect(frameworkEntries({ "package.json": JSON.stringify({ name: "mono", private: true, workspaces: { packages: ["apps/**"] }, ...ROOT_DEPS }), ...APP })).toHaveLength(2);
    expect(frameworkEntries({ "package.json": JSON.stringify({ name: "mono", private: true, ...ROOT_DEPS }), "pnpm-workspace.yaml": "packages:\n  - 'apps/*'\n  - libraries/*\n", ...APP })).toHaveLength(2);
  });

  it("a directory the workspace does not list, or excludes, gets nothing from the root", () => {
    expect(frameworkEntries({ "package.json": JSON.stringify({ name: "mono", private: true, workspaces: ["packages/*"], ...ROOT_DEPS }), ...APP })).toEqual([]);
    expect(frameworkEntries({ "package.json": JSON.stringify({ name: "mono", private: true, workspaces: ["apps/*", "!apps/web"], ...ROOT_DEPS }), ...APP })).toEqual([]);
    expect(frameworkEntries({ "package.json": JSON.stringify({ name: "mono", private: true, ...ROOT_DEPS }), ...APP })).toEqual([]);
  });
});

describe("pnpm-workspace.yaml packages", () => {
  it("reads plain and quoted entries, skips comments, stops at the next key", () => {
    expect(pnpmWorkspaceGlobs("# repo\npackages:\n  - apps/*   # apps\n  - \"libs/**\"\n\n  - 'tools/x'\ncatalog:\n  - nope\n")).toEqual(["apps/*", "libs/**", "tools/x"]);
    expect(pnpmWorkspaceGlobs("catalog:\n  react: 19\n")).toBeNull();
  });
});

describe("a tsconfig that extends a base config", () => {
  it("takes `baseUrl` and `paths` from the base config, relative to the base's directory", async () => {
    const { computeReachability } = await import("../../src/reach/reach.ts");
    const root = tempDir("wsextends");
    dirs.push(root);
    writeTree(root, {
      "package.json": JSON.stringify({ name: "mono", private: true, workspaces: ["apps/*", "libs/*"], ...ROOT_DEPS }),
      "tsconfig.base.json": JSON.stringify({ compilerOptions: { baseUrl: ".", paths: { "@acme/ui/*": ["libs/ui/src/*"], "@acme/web/*": ["apps/web/src/*"] } } }),
      ...APP,
      "apps/web/tsconfig.json": JSON.stringify({ extends: "../../tsconfig.base.json", compilerOptions: { jsx: "preserve" } }),
      "apps/web/src/app/layout.tsx": 'import { Shell } from "@acme/web/components/shell";\nexport default function Layout({ children }) { return Shell(children); }\n',
      "apps/web/src/components/shell.tsx": '"use client";\nimport { track } from "@acme/ui/track";\nexport const Shell = (c) => { track(); return c; };\n',
      "libs/ui/package.json": JSON.stringify({ name: "@acme/ui-lib", private: true }),
      "libs/ui/src/track.ts": "export function track() {}\n",
    });
    const fs = createTargetFs(root, nodeFs);
    const walk = walkTarget(fs.root, nodeFs, { include: [], exclude: [] });
    const entries = findEntryPoints(fs, walk.files, loadKnowledgeBase());
    const r = computeReachability(fs, walk.files, entries, "libs/ui/src/track.ts");
    expect([r.status, r.chain]).toEqual(["reached", ["apps/web/src/app/layout.tsx", "apps/web/src/components/shell.tsx", "libs/ui/src/track.ts"]]);
  });
});
