// Stage 1: walk the target.
//
// Contract:
// - Applies .gitignore files cascaded per directory (nested files, negation, leading and inner "/",
//   trailing "/"), using the bundled `ignore` package, then the default exclusions (node_modules,
//   dist, .next, *.min.js, ...), then WalkOptions.include / exclude.
// - Never descends into a symlinked directory; never lists a file whose real path is outside the
//   root (reported in notFollowed). Reads nothing but directory listings and .gitignore files.
// - Output is sorted by path and does not depend on readdir order.
//
// Choices where the specification is silent:
// - Matching is case-sensitive (git's default on Linux). Ignoring less means reading more, so a
//   case-insensitive file system never hides a file that git would keep.
// - A .gitignore is read only when it is a regular file (git does not follow a symbolic link to a
//   .gitignore either), so a link can never make the walk read outside the target.
// - `.git/info/exclude` and `core.excludesFile` are not read: the second lives outside the target,
//   and the first is a per-clone setting that would make two copies of one tree scan differently.
// - A symbolic link to a regular file inside the target is listed under the link's own path; a link
//   to a directory is never followed, wherever it points.
// - A directory that cannot be listed is skipped (only the root's failure is an error).
// - `include` and `exclude` use .gitignore syntax relative to the target root; `exclude` also
//   prunes directories, `include` (when not empty) keeps only the files it matches.
// - ignoredCount counts each removed entry once; a removed directory counts as one.
// - A dotenv file (`.env`, `.env.*`) that a .gitignore lists is still listed, marked gitIgnored: git
//   keeps a file committed before it was ignored (or added with --force), and the walk cannot see
//   git's index, so a key in it is reported at most "unresolved" rather than never. A directory a
//   .gitignore lists is still not walked.

import path from "node:path";
import ignore, { type Ignore } from "ignore";
import { isInside } from "../io/target-fs.ts";
import type { DirEntry, FileKind, FileStat, ReadOnlyFs, RelPath, WalkedFile, WalkOptions, WalkResult } from "../types.ts";

/** Directory names never walked: dependencies, version-control data and build or cache output. */
export const DEFAULT_EXCLUDED_DIRS: readonly string[] = [
  ".git",
  ".hg",
  ".svn",
  "node_modules",
  "bower_components",
  "jspm_packages",
  ".yarn",
  ".pnpm-store",
  "dist",
  ".next",
  ".nuxt",
  ".output",
  ".svelte-kit",
  ".vercel",
  ".netlify",
  ".turbo",
  ".parcel-cache",
  "coverage",
];

/** File-name suffixes never listed: minified output holds bundled SDK code, not the app's configuration. */
export const DEFAULT_EXCLUDED_SUFFIXES: readonly string[] = [".min.js", ".min.mjs", ".min.cjs"];

const EXCLUDED_DIR_SET: ReadonlySet<string> = new Set(DEFAULT_EXCLUDED_DIRS);

type NotFollowed = WalkResult["notFollowed"][number];

interface IgnoreLevel {
  /** Target-relative POSIX directory that holds the .gitignore ("" for the root). */
  dir: RelPath;
  rules: Ignore;
}

function byName(a: DirEntry, b: DirEntry): number {
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
}

function byPath(a: { path: RelPath }, b: { path: RelPath }): number {
  return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
}

function joinRel(dir: RelPath, name: string): RelPath {
  return dir === "" ? name : `${dir}/${name}`;
}

/** The cascade: the deepest .gitignore with an opinion about the path decides (git's precedence). */
function gitIgnored(levels: readonly IgnoreLevel[], rel: RelPath, isDir: boolean): boolean {
  let ignored = false;
  for (const level of levels) {
    const local = level.dir === "" ? rel : rel.slice(level.dir.length + 1);
    const result = level.rules.test(isDir ? `${local}/` : local);
    if (result.ignored) ignored = true;
    else if (result.unignored) ignored = false;
  }
  return ignored;
}

function defaultExcluded(name: string, isDir: boolean): boolean {
  if (isDir) return EXCLUDED_DIR_SET.has(name);
  return DEFAULT_EXCLUDED_SUFFIXES.some((suffix) => name.endsWith(suffix));
}

function matcher(list: readonly string[]): Ignore | null {
  const kept = list.filter((p) => p.trim() !== "");
  return kept.length === 0 ? null : ignore({ ignorecase: false }).add(kept);
}

/** Follows one symbolic link without descending: the stat of a file it may list, or why it is not followed. */
function followLink(fs: ReadOnlyFs, realRoot: string, abs: string): FileStat | NotFollowed["reason"] | null {
  let real: string;
  try {
    real = fs.realpath(abs);
  } catch {
    return "broken";
  }
  if (!isInside(realRoot, real)) return "points-outside-target";
  let target: FileStat;
  try {
    target = fs.lstat(real);
  } catch {
    return "broken";
  }
  if (target.kind === "dir") return "directory-link";
  return target.kind === "file" ? target : null;
}

export function walkTarget(root: string, fs: ReadOnlyFs, options: WalkOptions): WalkResult {
  const realRoot = fs.realpath(path.resolve(root));
  const include = matcher(options.include);
  const exclude = matcher(options.exclude);
  const files: WalkedFile[] = [];
  const notFollowed: NotFollowed[] = [];
  let ignoredCount = 0;

  const visit = (absDir: string, relDir: RelPath, inherited: readonly IgnoreLevel[]): void => {
    let entries: DirEntry[];
    try {
      entries = [...fs.readdir(absDir)].sort(byName);
    } catch (err) {
      if (relDir === "") throw err;
      return;
    }
    let levels = inherited;
    if (entries.some((e) => e.name === ".gitignore" && e.kind === "file")) {
      try {
        const text = new TextDecoder("utf-8").decode(fs.readFile(path.join(absDir, ".gitignore")));
        levels = [...inherited, { dir: relDir, rules: ignore({ ignorecase: false }).add(text) }];
      } catch {
        // An unreadable .gitignore removes nothing: reading more is the safe side.
      }
    }

    for (const entry of entries) {
      if (entry.kind === "other") continue;
      const rel = joinRel(relDir, entry.name);
      const abs = path.join(absDir, entry.name);
      let linked: FileStat | null = null;
      if (entry.kind === "symlink") {
        const followed = followLink(fs, realRoot, abs);
        if (typeof followed === "string") {
          notFollowed.push({ path: rel, reason: followed });
          continue;
        }
        if (followed === null) continue;
        linked = followed;
      }

      const isDir = entry.kind === "dir";
      const ignoredByGit = gitIgnored(levels, rel, isDir);
      const keptDotenv = ignoredByGit && !isDir && isDotenvName(entry.name);
      if ((ignoredByGit && !keptDotenv) || defaultExcluded(entry.name, isDir)) {
        ignoredCount += 1;
        continue;
      }
      if (exclude !== null && exclude.ignores(isDir ? `${rel}/` : rel)) {
        ignoredCount += 1;
        continue;
      }
      if (isDir) {
        visit(abs, rel, levels);
        continue;
      }
      if (include !== null && !include.ignores(rel)) {
        ignoredCount += 1;
        continue;
      }
      let size = linked?.size ?? 0;
      if (linked === null) {
        try {
          size = fs.lstat(abs).size;
        } catch {
          size = 0;
        }
      }
      files.push({ path: rel, kind: classifyFile(rel), size, ...(keptDotenv ? { gitIgnored: true as const } : {}) });
    }
  };

  visit(realRoot, "", []);
  files.sort(byPath);
  notFollowed.sort(byPath);
  return { files, notFollowed, ignoredCount };
}

// ---------------------------------------------------------------------------------------------
// File kinds

const BY_EXTENSION: Readonly<Record<string, FileKind>> = {
  ".js": "js",
  ".mjs": "js",
  ".cjs": "js",
  ".jsx": "jsx",
  ".ts": "ts",
  ".mts": "ts",
  ".cts": "ts",
  ".tsx": "tsx",
  ".vue": "vue",
  ".svelte": "svelte",
  ".astro": "astro",
  ".html": "html",
  ".htm": "html",
  ".xhtml": "html",
  ".shtml": "html",
  // HTML-like server templates: <script> blocks and attributes are read, the template code is not.
  ".j2": "template",
  ".jinja": "template",
  ".jinja2": "template",
  ".njk": "template",
  ".twig": "template",
  ".liquid": "template",
  ".ftl": "template",
  ".ftlh": "template",
  ".erb": "template",
  ".rhtml": "template",
  ".heex": "template",
  ".leex": "template",
  ".eex": "template",
  ".ejs": "template",
  ".hbs": "template",
  ".handlebars": "template",
  ".mustache": "template",
  ".tmpl": "template",
  ".gohtml": "template",
  ".gotmpl": "template",
  ".jsp": "template",
  ".cshtml": "template",
  ".razor": "template",
  ".php": "template",
  ".phtml": "template",
  ".marko": "template",
  // Source languages with no parser here. Listed in filesNotRead when they mention an SDK.
  ".res": "unsupported-source",
  ".resi": "unsupported-source",
  ".elm": "unsupported-source",
  ".pug": "unsupported-source",
  ".jade": "unsupported-source",
  ".haml": "unsupported-source",
  ".slim": "unsupported-source",
  ".coffee": "unsupported-source",
  ".litcoffee": "unsupported-source",
  ".ls": "unsupported-source",
  ".re": "unsupported-source",
  ".rei": "unsupported-source",
  ".ml": "unsupported-source",
  ".purs": "unsupported-source",
  ".cljs": "unsupported-source",
  ".cljc": "unsupported-source",
  ".clj": "unsupported-source",
  ".imba": "unsupported-source",
  ".mdx": "unsupported-source",
  ".svx": "unsupported-source",
  ".riot": "unsupported-source",
  ".dart": "unsupported-source",
  ".py": "unsupported-source",
  ".rb": "unsupported-source",
  ".go": "unsupported-source",
  ".java": "unsupported-source",
  ".kt": "unsupported-source",
  ".kts": "unsupported-source",
  ".scala": "unsupported-source",
  ".groovy": "unsupported-source",
  ".swift": "unsupported-source",
  ".m": "unsupported-source",
  ".mm": "unsupported-source",
  ".cs": "unsupported-source",
  ".fs": "unsupported-source",
  ".vb": "unsupported-source",
  ".rs": "unsupported-source",
  ".ex": "unsupported-source",
  ".exs": "unsupported-source",
  ".erl": "unsupported-source",
  ".lua": "unsupported-source",
  ".c": "unsupported-source",
  ".cc": "unsupported-source",
  ".cpp": "unsupported-source",
  ".h": "unsupported-source",
  ".hpp": "unsupported-source",
};

const LOCKFILES: ReadonlySet<string> = new Set([
  "package-lock.json",
  "npm-shrinkwrap.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "bun.lock",
  "bun.lockb",
]);

const YAML = /\.ya?ml$/;

/** A dotenv file by name: `.env` or `.env.<anything>`. */
function isDotenvName(base: string): boolean {
  return base === ".env" || base.startsWith(".env.");
}

/** A dotenv template checked in to be copied (`.env.example`, `.env.sample`, `env.staging.example`). */
const DOTENV_TEMPLATE = /^\.?env(?:\.[^.]+)*\.(?:example|sample|template)$/;

/**
 * Dockerfiles, compose files, dotenv files and Helm values: read for key lines only (SH-002, SH-003).
 * Every dotenv file is read, so a secret key in a development or test file is still found (SH-003);
 * which of them hold deployment defaults is isDeploymentDefaultsFile.
 */
function isDeployFile(base: string): boolean {
  if (base === "Dockerfile" || base === "Containerfile" || base.startsWith("Dockerfile.")) return true;
  if (base.endsWith(".dockerfile") || base.endsWith(".Dockerfile")) return true;
  if (base === ".env" || base.startsWith(".env.") || DOTENV_TEMPLATE.test(base)) return true;
  if (YAML.test(base)) {
    const stem = base.replace(YAML, "");
    if (stem === "compose" || stem === "docker-compose") return true;
    if (stem.startsWith("compose.") || stem.startsWith("docker-compose.") || stem.startsWith("docker-compose-")) return true;
    if (stem === "values" || stem.startsWith("values.") || stem.startsWith("values-")) return true;
  }
  return false;
}

/**
 * The deployment files whose values are defaults every install keeps (SH-002): Dockerfiles, compose
 * files, Helm values, and the dotenv files that configure or template a build or a deployment:
 * `.env`, `.env.production` and dotenv templates (`.env.example`, `.env.sample`,
 * `.env.template`, `env.<name>.example`). Not the dotenv files of development and test runs
 * (`.env.development`, `.env.test`, `.env.local`, `.env.e2e*`), nor any other dotenv name: their
 * keys are still read (SH-003 reports a secret in any of them).
 */
export function isDeploymentDefaultsFile(path: RelPath): boolean {
  const base = path.slice(path.lastIndexOf("/") + 1);
  if (!isDeployFile(base)) return false;
  const template = DOTENV_TEMPLATE.test(base);
  const dotenv = base === ".env" || base.startsWith(".env.") || template;
  return !dotenv || base === ".env" || base === ".env.production" || template;
}

/** The file kind from the path alone (extension and well-known names). */
export function classifyFile(path: RelPath): FileKind {
  const slash = path.lastIndexOf("/");
  const base = slash === -1 ? path : path.slice(slash + 1);
  if (base === "package.json") return "package-json";
  if (LOCKFILES.has(base)) return "lockfile";
  if (isDeployFile(base)) return "deploy";
  const dot = base.lastIndexOf(".");
  if (dot <= 0) return "other";
  return BY_EXTENSION[base.slice(dot).toLowerCase()] ?? "other";
}
