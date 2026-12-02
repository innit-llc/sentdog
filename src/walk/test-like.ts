// Test-like paths: a test, spec, story, mock or fixture file, or a file in such a folder, or in an
// example, demo or documentation folder at the top of the scan or of a project. Shared by reachability (never
// reached, never an entry, never a link in an import chain)
// and the init linking (a later call in such a file is never positive evidence for another file's
// init: a start call in a test does not make the shipped init record).

import type { RelPath } from "../types.ts";

/**
 * Folder names that hold tests, stories, mocks or fixtures by convention (case-insensitive, at any
 * depth). The plain words (`test`, `tests`, `spec`, `specs`, `fixture`, `fixtures`, `mocks`,
 * `stories`, `testing`, `e2e`) can also be real route names: such a route is "not reached" and its
 * findings drop to "could not resolve", lowered and shown, never hidden (the trade-off in src/reach/reach.ts).
 */
const TEST_DIRS: ReadonlySet<string> = new Set([
  "__tests__", "__test__", "__mocks__", "__fixtures__", "__snapshots__", "__stories__", "test", "tests", "spec", "specs",
  "e2e", "cypress", "playwright", "fixtures", "fixture", "mocks", "__mock__", "stories", ".storybook", "testing",
]);
/** Name parts that mark a test, story, mock or fixture file: `page.test.tsx`, `Button.stories.ts`, `api.mock.js`. */
const TEST_NAME = /\.(?:test|tests|spec|specs|e2e|stories|story|mock|mocks|fixture|fixtures|cy)\.[^/]+$/i;

/**
 * Folders that hold examples and demos: excluded only directly under the scan root or directly under
 * a project root (a folder holding a package.json), with everything below them, nested projects
 * included. Deeper, the same name is ordinary code (a route `src/pages/demo/`).
 */
const EXAMPLE_DIRS: ReadonlySet<string> = new Set(["examples", "example", "demo", "demos", "samples", "sample", "storybook", ".storybook"]);
/**
 * Documentation folders: excluded at the same position, and only when no package.json of their own
 * lies inside them. A documentation site with its own package.json (`docs/package.json`, a monorepo's
 * `apps/docs/`) is a shipped project and keeps its entries.
 */
const DOC_DIRS: ReadonlySet<string> = new Set(["docs", "doc"]);

/** Where the projects of a scanned tree are: what the position rule for example and docs folders needs. */
export interface ProjectLayout {
  /** Folders holding a package.json ("" for the scan root). */
  readonly packageDirs: ReadonlySet<RelPath>;
  /** Documentation folders (by path) that hold a package.json of their own somewhere inside them. */
  readonly docsWithPackage: ReadonlySet<RelPath>;
}

/** A layout with no package.json anywhere: only the scan root is a position, no docs folder is a site. */
export const NO_PROJECTS: ProjectLayout = { packageDirs: new Set(), docsWithPackage: new Set() };

/**
 * The layout of a tree from its file paths. A package.json counts for a documentation folder only
 * when no test, example or demo folder lies between the two (`docs/examples/app/package.json` is a
 * sample inside the docs, not the docs site's own).
 */
export function projectLayout(paths: Iterable<RelPath>): ProjectLayout {
  const packageDirs = new Set<RelPath>();
  const docsWithPackage = new Set<RelPath>();
  for (const p of paths) {
    const parts = p.split("/");
    if (parts[parts.length - 1] !== "package.json") continue;
    const dirs = parts.slice(0, -1);
    packageDirs.add(dirs.join("/"));
    for (let i = dirs.length - 1; i >= 0; i--) {
      const name = (dirs[i] as string).toLowerCase();
      if (DOC_DIRS.has(name)) docsWithPackage.add(dirs.slice(0, i + 1).join("/"));
      if (TEST_DIRS.has(name) || EXAMPLE_DIRS.has(name)) break;
    }
  }
  return { packageDirs, docsWithPackage };
}

/** True for a path in an example, demo or documentation folder at the top of the scan or of a project. */
export function isExampleLikePath(path: RelPath, layout: ProjectLayout = NO_PROJECTS): boolean {
  const dirs = path.split("/").slice(0, -1);
  for (let i = 0; i < dirs.length; i++) {
    const parent = dirs.slice(0, i).join("/");
    if (i > 0 && !layout.packageDirs.has(parent)) continue;
    const name = (dirs[i] as string).toLowerCase();
    if (EXAMPLE_DIRS.has(name)) return true;
    if (DOC_DIRS.has(name) && !layout.docsWithPackage.has(dirs.slice(0, i + 1).join("/"))) return true;
  }
  return false;
}

/**
 * True for a path (target-relative, every segment) that by name or folder is a test, spec, story,
 * mock or fixture file, or a file in an example, demo or documentation folder (isExampleLikePath).
 */
export function isTestLikePath(path: RelPath, layout: ProjectLayout = NO_PROJECTS): boolean {
  const parts = path.split("/");
  const base = parts[parts.length - 1] ?? "";
  if (TEST_NAME.test(base)) return true;
  if (parts.slice(0, -1).some((d) => TEST_DIRS.has(d.toLowerCase()))) return true;
  return isExampleLikePath(path, layout);
}
