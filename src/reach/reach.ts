// Stage 10: is the file actually used.
//
// Contract:
// - Entry points: the configuration file's `entries` (added by the pipeline, withDeclaredEntries),
//   package.json main / module / browser / exports / bin, <script src> in HTML,
//   webpack and Vite `entry` / `input`, Angular's angular.json build entry, and the knowledge
//   base's frameworkEntries / frameworkInitFiles (matched by name and position, relative to the
//   directory of a package.json that declares the framework's package, or whose workspace root
//   (npm/yarn `workspaces`, pnpm-workspace.yaml) declares it).
// - computeReachability walks importers backwards (string search for the file's name, then the
//   import specifiers of the files that mention it, confirmed with resolveImportPath, tsconfig /
//   jsconfig `paths` included) until an entry is reached. Not reached: status "not-reached",
//   reason "not imported from any entry point". The caller lowers certainty to "unresolved".
// - Applies to init files and to files where call-based rules (ID, ER) report.
//
// Choices that keep high-certainty false alarms at zero (recorded for the verifier):
// - A framework row counts only where its framework's package is declared, only when its status is
//   not "unverified", and only when every machine condition in `requires` holds.
// - A frameworkInitFiles row is a naming convention unless it says the framework or the SDK loads
//   the file (`loadedBy`): a user-imported init file counts only when something imports it
//   (a user-imported init file runs only when imported).
// - Comments are removed before import specifiers are read, so a commented-out import reaches nothing.
// - A test, spec, story, mock or fixture file, or a file in such a folder, is never reached ("test folders do
//   not reach"). Every segment of the path from the scan root counts, also
//   inside an app with its own package.json under `tests/fixtures/`. Such a file is never an entry
//   of any kind (framework glob, HTML page, package.json field, bundler entry) and never a link in
//   an import chain. Trade-off: a real route named like one of these folders (`app/stories/`,
//   `fixtures/` on a sports site) is "not reached" and its findings drop to "could not resolve":
//   lowered and shown, never hidden.
// - Every machine condition of a row has three answers; an undecided one never makes the row count.
// - A dynamic import never reaches a file, with one exception the knowledge base declares: a
//   framework row's `entryFunction` (Next.js `instrumentation.*` and its `register`), where a dynamic
//   import of a literal path written in that exported function's own body (not in a function inside
//   it) loads with the entry. The file it imports is reached, and the conditions around the import
//   (the function itself and every test above it) are the conditions of what runs there
//   (entryCallOf). A `require()` of a literal path there is read the same way (the framework's own
//   example of `register` uses it); a computed path, or an import elsewhere in the file, stays a
//   conditional edge. With the row's `runtimes` (Next.js: `process.env.NEXT_RUNTIME`, "nodejs" or
//   "edge"), one bound decides what the reading of `register` may change, so that a form it does not read
//   gives what a scan that reads nothing of `register` gives:
//   - A file `register` imports is reached only when every test and exit on the import's path is read as
//     letting it run on a runtime the app uses: a literal runtime test (Edge only with an Edge entry: a
//     `middleware.*` whose `config` does not choose another runtime, or a source file with `export const runtime =
//     "edge"`; a runtime is read only from `export const`), another environment variable (directly or through a name
//     bound to it), a constant read as
//     true. Any other test leaves the file "unknown", the reason naming the test, or saying that its settings
//     appear switched off where a test is read as fixed off.
//   - A setup, or a call tied to one, is lowered only by a test read as reading the runtime (directly,
//     through a name bound from it, a switch on it, a call of a function of the file that reads it) or as
//     fixed off: on the Edge branch, or under such a test not decided, in an app with no Edge entry. A test
//     on a member, a call, a parameter or a name not traced to the runtime changes nothing. A name is read
//     by the binding visible where the test is written (the resolver's scope).
//   - A setup whose own path in its file is read as running only on Edge (Node.js and the browser ruled out
//     by the runtime) is held, wherever it is written and however `register` is exported (entrySiteHeld): in
//     `register`'s path, when the app of the instrumentation file shows no Edge entry; from the top of its file,
//     only when no project of the target shows one (folders cannot tell which app loads a file).
//   A switch on the runtime before the code is read per value, by the case it jumps to. A test fixed in code
//   around a reached import is read into its conditions (the pipeline's fold), as an init's own are.

import { isExampleLikePath, isTestLikePath, projectLayout, type ProjectLayout } from "../walk/test-like.ts";
import { scriptRunsAtLoad } from "../extract/extract.ts";
import { resolveImportPath } from "../resolve/resolve.ts";
import { buildLockfileIndex } from "../version/lockfile.ts";
import { satisfies } from "../version/semver.ts";
import { resolvePackageVersion } from "../version/version.ts";
import { globToRegExp } from "../effective/value.ts";
import type { File as BabelFile, Node as BabelNode } from "@babel/types";
import { envObject, envRead, isFunctionNode, locOf, pathTo, staticString, textOf, unwrap, walk } from "../facts/ast.ts";
import type { Binding } from "../resolve/scope.ts";
import { EXITS, enclosingConditions, statementList, type ConditionFold } from "../facts/conditions.ts";
import type { Follow, UseReader } from "../facts/uses.ts";
import type {
  ConditionFact,
  EntryKind,
  EntryPoint,
  FileCondition,
  FileFacts,
  InitRuntime,
  KbEntryRuntimes,
  KbFrameworkFiles,
  KbRuntimeEntry,
  KnowledgeBase,
  LockfileIndex,
  Reachability,
  RelPath,
  ResolvedValue,
  Resolver,
  SourceLocation,
  TargetFs,
  WalkedFile,
} from "../types.ts";

const TEST_REASON = "a test, story, mock or fixture file (by its name or folder): not counted as used";
const EXAMPLE_REASON = "an example, demo or documentation file (by its folder): not counted as used";
/** Why a test-like path is never reached (example, demo and docs folders). */
function testLikeReason(path: RelPath, layout: ProjectLayout): string {
  return isExampleLikePath(path, layout) ? EXAMPLE_REASON : TEST_REASON;
}

export { isTestLikePath };

/** The two reasons a test-like file is not reached, for the terminal's count line. */
export const TEST_LIKE_REASONS: Readonly<{ test: string; example: string }> = { test: TEST_REASON, example: EXAMPLE_REASON };

const LAYOUTS = new WeakMap<readonly WalkedFile[], (path: RelPath) => boolean>();
const LAYOUT_OF = new WeakMap<readonly WalkedFile[], ProjectLayout>();

/** Where the tree's projects are (folders holding a package.json), built once per walk. */
function layoutOf(files: readonly WalkedFile[]): ProjectLayout {
  let l = LAYOUT_OF.get(files);
  if (l === undefined) LAYOUT_OF.set(files, (l = projectLayout(files.map((f) => f.path))));
  return l;
}

/** isTestLikePath with the tree's project layout (the position rule for example and docs folders, NEW-S). */
function testLikeOf(files: readonly WalkedFile[]): (path: RelPath) => boolean {
  let f = LAYOUTS.get(files);
  if (f === undefined) {
    const layout = layoutOf(files);
    const cache = new Map<RelPath, boolean>();
    f = (path) => {
      let r = cache.get(path);
      if (r === undefined) cache.set(path, (r = isTestLikePath(path, layout)));
      return r;
    };
    LAYOUTS.set(files, f);
  }
  return f;
}

/**
 * Framework id (as the knowledge base writes it, compared without case and punctuation, longest
 * prefix first) -> the packages whose presence in a package.json makes that directory a project of
 * the framework. Framework facts, not SDK facts; the single place this mapping lives.
 */
export const FRAMEWORK_PACKAGES: Readonly<Record<string, readonly string[]>> = {
  nextjs: ["next"],
  next: ["next"],
  nuxt: ["nuxt"],
  nestjs: ["@nestjs/core"],
  sveltekit: ["@sveltejs/kit"],
  svelte: ["svelte"],
  remix: ["@remix-run/react", "@remix-run/dev"],
  reactrouter: ["@react-router/dev"],
  angular: ["@angular/core"],
  astro: ["astro"],
  gatsby: ["gatsby"],
  tanstackstart: ["@tanstack/react-start", "@tanstack/solid-start", "@tanstack/start"],
  tanstackrouter: ["@tanstack/react-router"],
  solidstart: ["@solidjs/start"],
  vuecli: ["@vue/cli-service"],
  vue: ["vue"],
  vite: ["vite"],
  webpack: ["webpack"],
  ember: ["ember-source"],
  react: ["react"],
};

/** The machine fields of a framework row live in KbFrameworkFiles. */
export type FrameworkRow = KbFrameworkFiles;
export type { FileCondition } from "../types.ts";

const SOURCE_KINDS: ReadonlySet<string> = new Set(["js", "jsx", "ts", "tsx", "vue", "svelte", "astro", "html", "template"]);
const MARKUP_KINDS: ReadonlySet<string> = new Set(["vue", "svelte", "astro", "html", "template"]);
const ENTRY_KIND_ORDER: readonly EntryKind[] = [
  "package-main",
  "package-module",
  "package-browser",
  "package-exports",
  "package-bin",
  "html-script",
  "html-page",
  "bundler-entry",
  "config-entry",
  "framework-entry",
  "framework-init-file",
];

function dirOf(path: RelPath): RelPath {
  const i = path.lastIndexOf("/");
  return i < 0 ? "" : path.slice(0, i);
}

function baseOf(path: RelPath): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

function inDir(dir: RelPath, name: string): RelPath {
  return dir === "" ? name : `${dir}/${name}`;
}

function relativeTo(dir: RelPath, path: RelPath): RelPath | null {
  if (dir === "") return path;
  return path.startsWith(`${dir}/`) ? path.slice(dir.length + 1) : null;
}

/**
 * Removes // and /* *\/ comments outside strings and template literals, keeping line breaks. One pass
 * over character codes, copying slices (reachability reads every source file once).
 */
export function stripComments(text: string): string {
  const n = text.length;
  let out = "";
  let from = 0;
  let i = 0;
  while (i < n) {
    const c = text.charCodeAt(i);
    if (c === 47 /* / */) {
      const d = text.charCodeAt(i + 1);
      if (d === 47) {
        out += text.slice(from, i);
        const eol = text.indexOf("\n", i);
        i = eol < 0 ? n : eol;
        from = i;
        continue;
      }
      if (d === 42 /* * */) {
        out += text.slice(from, i);
        const close = text.indexOf("*/", i + 2);
        const stop = close < 0 ? n : close + 2;
        for (let k = i; k < stop; k += 1) if (text.charCodeAt(k) === 10) out += "\n";
        i = stop;
        from = stop;
        continue;
      }
      i += 1;
      continue;
    }
    if (c === 34 || c === 39 || c === 96 /* " ' ` */) {
      let k = i + 1;
      while (k < n) {
        const e = text.charCodeAt(k);
        if (e === c) break;
        if (e === 92 /* backslash */) k += 1;
        else if (e === 10 && c !== 96) break;
        k += 1;
      }
      i = k + 1;
      continue;
    }
    i += 1;
  }
  return out + text.slice(from);
}

function readJson(fs: TargetFs, path: RelPath): unknown {
  const text = fs.readText(path);
  if (text === null) return null;
  try {
    // JSON with comments and trailing commas (tsconfig, jsconfig, angular.json).
    return JSON.parse(stripComments(text).replace(/,(\s*[}\]])/g, "$1"));
  } catch {
    return null;
  }
}

const SPECIFIER_PATTERNS: readonly RegExp[] = [
  /\bimport\s+(?:type\s+)?(?:[\w$*{}\s,]+?\s+from\s+)?(["'])([^"'\n]+)\1/g,
  /\bexport\s+(?:type\s+)?(?:\*(?:\s+as\s+[\w$]+)?|\{[^}]*\})\s*from\s*(["'])([^"'\n]+)\1/g,
  /\brequire\s*\(\s*(["'])([^"'\n]+)\1\s*\)/g,
  /\bimport\s*\(\s*(["'])([^"'\n]+)\1\s*\)/g,
];

const SCRIPT_TAG = /<script\b([^>]*)>/gi;
const SRC_ATTR = /(?:^|\s)src\s*=\s*(["'])([^"']+)\1/i;
const TYPE_ATTR = /(?:^|\s)type\s*=\s*(?:(["'])([^"']*)\1|([^\s"'>]+))/i;
const NOMODULE_ATTR = /(?:^|\s)nomodule(?:\s|=|\/|$)/i;

/** The JavaScript a file holds, comments removed: the whole file, or its script blocks and frontmatter. */
function scriptText(text: string, kind: string): string {
  if (!MARKUP_KINDS.has(kind)) return stripComments(text);
  const markup = text.replace(/<!--[\s\S]*?-->/g, "");
  const parts: string[] = [];
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(markup);
  if (front !== null) parts.push(front[1] as string);
  for (const m of markup.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) parts.push(m[1] as string);
  return parts.map(stripComments).join("\n");
}

function specifiersIn(js: string): string[] {
  const out = new Set<string>();
  for (const re of SPECIFIER_PATTERNS) for (const m of js.matchAll(re)) out.add(m[2] as string);
  return [...out].sort();
}

/**
 * A copy of `s` that holds no reference to the text it was cut from. A matched substring may keep its
 * whole file's text alive for as long as the substring is kept; the specifiers of every source are
 * kept for the run.
 */
function detached(s: string): string {
  return JSON.parse(JSON.stringify(s)) as string;
}

/** The `src` of every script tag (comments removed), and whether the browser runs it at load (decision 2). */
function scriptTags(text: string): { src: string; runs: boolean }[] {
  const out: { src: string; runs: boolean }[] = [];
  for (const m of text.replace(/<!--[\s\S]*?-->/g, "").matchAll(SCRIPT_TAG)) {
    const attrs = m[1] ?? "";
    const src = SRC_ATTR.exec(attrs)?.[2];
    if (src === undefined) continue;
    const t = TYPE_ATTR.exec(attrs);
    out.push({ src, runs: scriptRunsAtLoad(t === null ? null : (t[2] ?? t[3] ?? ""), NOMODULE_ATTR.test(attrs)) });
  }
  return out;
}

function scriptSources(text: string): string[] {
  return scriptTags(text).map((t) => t.src);
}

function isRemote(src: string): boolean {
  return /^[a-z][a-z0-9+.-]*:/i.test(src) || src.startsWith("//");
}

function safeResolve(fs: TargetFs, from: RelPath, spec: string): RelPath | null {
  try {
    return resolveImportPath(fs, from, spec);
  } catch (err) {
    if (err instanceof Error && err.name === "NotImplementedError") throw err;
    return null;
  }
}

/** A path written relative to `dir` (package.json fields, script src, bundler entries) resolved to a file. */
function resolveFrom(fs: TargetFs, dir: RelPath, spec: string): RelPath | null {
  if (isRemote(spec)) return null;
  const anchor = inDir(dir, "package.json");
  if (spec.startsWith("../")) return safeResolve(fs, anchor, spec);
  const clean = spec.replace(/^\/+/, "").replace(/^\.\//, "");
  return clean === "" ? null : safeResolve(fs, anchor, `./${clean}`);
}

function stringsIn(value: unknown, out: string[]): void {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) for (const v of value) stringsIn(v, out);
  else if (typeof value === "object" && value !== null) for (const v of Object.values(value)) stringsIn(v, out);
}

function packageEntries(fs: TargetFs, pj: RelPath, json: Record<string, unknown>): EntryPoint[] {
  const dir = dirOf(pj);
  const out: EntryPoint[] = [];
  const add = (kind: EntryKind, value: unknown): void => {
    const specs: string[] = [];
    if (kind === "package-browser" && typeof value === "object" && value !== null && !Array.isArray(value)) {
      // The object form maps files to replacements; only string replacements are entries.
      for (const v of Object.values(value)) if (typeof v === "string") specs.push(v);
    } else stringsIn(value, specs);
    for (const spec of specs.sort()) {
      // A path to build output the tree does not hold is its source where the package's tsconfig
      // writes both outDir and rootDir (sourceForBuildOutput), as for an import into the package.
      const file = resolveFrom(fs, dir, spec) ?? (isRemote(spec) || spec.startsWith("../") ? null : sourceForBuildOutput(fs, dir, spec.replace(/^\/+/, "")));
      if (file !== null) out.push({ file, kind, declaredIn: pj });
    }
  };
  add("package-main", json["main"]);
  add("package-module", json["module"]);
  add("package-browser", json["browser"]);
  add("package-exports", json["exports"]);
  add("package-bin", json["bin"]);
  return out;
}

/**
 * A bundler's config file: `webpack.config.js`, `vite.config.ts`, `rspack.config.js`, also with a
 * name of its own before the extension (`webpack.config.prod.js`, `rspack.config.django.prod.js`), as a
 * build script names one with `-c` / `--config`.
 */
const BUNDLER_CONFIG = /^(?:webpack|vite|rspack)\.config(?:\.[\w-]+)*\.(?:js|mjs|cjs|ts|mts|cts)$/;

/**
 * The folders a bundler config's relative entry paths are read from: the config's own, and the
 * nearest folder above it with a package.json (the folder the build runs in: webpack and rspack read
 * a relative entry from `context`, by default the working directory), when that differs.
 */
function bundlerDirs(fs: TargetFs, configFile: RelPath): RelPath[] {
  const own = dirOf(configFile);
  let d = own;
  for (;;) {
    if (fs.exists(inDir(d, "package.json"))) return d === own ? [own] : [own, d];
    if (d === "") return [own];
    d = dirOf(d);
  }
}

/** String literals of the value after `entry:` / `input:` in a bundler config (static text only). */
function bundlerEntrySpecs(js: string): string[] {
  const out: string[] = [];
  for (const m of js.matchAll(/\b(?:entry|input)\s*:\s*/g)) {
    let i = (m.index ?? 0) + m[0].length;
    const open = js[i];
    if (open === '"' || open === "'" || open === "`") {
      const end = js.indexOf(open, i + 1);
      if (end > i) out.push(js.slice(i + 1, end));
      continue;
    }
    if (open !== "{" && open !== "[") continue;
    let depth = 0;
    const start = i;
    for (; i < js.length; i += 1) {
      const c = js[i];
      if (c === "{" || c === "[") depth += 1;
      else if (c === "}" || c === "]") {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    for (const s of js.slice(start, i + 1).matchAll(/(["'`])([^"'`\n]+)\1/g)) out.push(s[2] as string);
  }
  return out;
}

function angularEntries(fs: TargetFs, file: RelPath): EntryPoint[] {
  const json = readJson(fs, file) as { projects?: Record<string, { architect?: { build?: { options?: Record<string, unknown> } } }> } | null;
  const out: EntryPoint[] = [];
  for (const name of Object.keys(json?.projects ?? {}).sort()) {
    const options = json?.projects?.[name]?.architect?.build?.options ?? {};
    for (const key of ["browser", "main"]) {
      const spec = options[key];
      if (typeof spec !== "string") continue;
      const resolved = resolveFrom(fs, dirOf(file), spec);
      if (resolved !== null) out.push({ file: resolved, kind: "bundler-entry", declaredIn: file });
    }
  }
  return out;
}

/** The packages for a knowledge-base framework id, by the longest matching key; null when unknown. */
export function frameworkPackages(framework: string): readonly string[] | null {
  const norm = framework.toLowerCase().replace(/[^a-z0-9]/g, "");
  let best: string | null = null;
  for (const key of Object.keys(FRAMEWORK_PACKAGES)) {
    if (norm.startsWith(key) && (best === null || key.length > best.length)) best = key;
  }
  return best === null ? null : (FRAMEWORK_PACKAGES[best] ?? null);
}

interface ProjectRoot {
  dir: RelPath;
  packageJson: RelPath;
  declared: ReadonlySet<string>;
  scripts: Readonly<Record<string, string>>;
  /**
   * The workspace root whose `workspaces` (npm, yarn) or pnpm-workspace.yaml `packages` lists this
   * project's directory, nearest first; null when none does.
   */
  workspace: { packageJson: RelPath; declared: ReadonlySet<string> } | null;
}

/**
 * Where a project declares `name`: its own package.json, else its workspace root's (a Next.js app of a
 * monorepo whose `next` is declared at the root), else null.
 */
function declaringPackageJson(root: ProjectRoot, name: string): RelPath | null {
  if (root.declared.has(name)) return root.packageJson;
  return root.workspace !== null && root.workspace.declared.has(name) ? root.workspace.packageJson : null;
}

/**
 * The files of `files` under `dir` (all for the scan root): a range of a copy sorted by path, kept
 * per list. With workspace members counting a framework their root declares, a large monorepo has
 * hundreds of projects; each reading every file of the target cost seconds.
 */
const SORTED_FILES = new WeakMap<readonly WalkedFile[], WalkedFile[]>();
function filesUnder(files: readonly WalkedFile[], dir: RelPath): readonly WalkedFile[] {
  if (dir === "") return files;
  let sorted = SORTED_FILES.get(files);
  if (sorted === undefined) SORTED_FILES.set(files, (sorted = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))));
  const prefix = `${dir}/`;
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((sorted[mid] as WalkedFile).path < prefix) lo = mid + 1;
    else hi = mid;
  }
  const out: WalkedFile[] = [];
  for (let i = lo; i < sorted.length && (sorted[i] as WalkedFile).path.startsWith(prefix); i++) out.push(sorted[i] as WalkedFile);
  // In path order: findEntryPoints sorts its entries, and a condition only asks whether any file matches.
  return out;
}

/** The `packages:` list of a pnpm-workspace.yaml (block list of plain or quoted strings), or null. */
export function pnpmWorkspaceGlobs(text: string): string[] | null {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => /^packages\s*:\s*(?:#.*)?$/.test(l));
  if (start < 0) return null;
  const out: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (/^\s*(?:#.*)?$/.test(line)) continue;
    const m = /^\s+-\s+(?:"([^"]*)"|'([^']*)'|([^\s#][^#]*?))\s*(?:#.*)?$/.exec(line);
    if (m === null) break;
    out.push((m[1] ?? m[2] ?? m[3] ?? "").trim());
  }
  return out;
}

/** The workspace globs a package.json's `workspaces` field gives (an array, or yarn's `{ packages }`), or null. */
function workspaceGlobs(json: Record<string, unknown>): string[] | null {
  const w = json["workspaces"];
  const list = Array.isArray(w) ? w : typeof w === "object" && w !== null && Array.isArray((w as { packages?: unknown }).packages) ? (w as { packages: unknown[] }).packages : null;
  return list === null ? null : list.filter((x): x is string => typeof x === "string");
}

/** Whether `rel` (a directory below the workspace root) is one of its packages: a positive glob matches and no `!` glob does. */
function inWorkspace(globs: readonly string[], rel: RelPath): boolean {
  const norm = (g: string): string => g.trim().replace(/^\.\//, "").replace(/\/+$/, "");
  const positive = globs.filter((g) => !g.trim().startsWith("!")).map(norm).filter((g) => g !== "");
  const negative = globs.filter((g) => g.trim().startsWith("!")).map((g) => norm(g.trim().slice(1))).filter((g) => g !== "");
  return positive.some((g) => globToRegExp(g).test(rel)) && !negative.some((g) => globToRegExp(g).test(rel));
}

function projectRoots(fs: TargetFs, files: readonly WalkedFile[]): ProjectRoot[] {
  const read: { root: Omit<ProjectRoot, "workspace">; globs: string[] | null }[] = [];
  // Only a pnpm-workspace.yaml the walk listed is read: a read of a missing file costs a failed real-path
  // lookup, once per package.json (795 of them took 3 s on one corpus tree).
  const yamls = new Set(files.filter((f) => baseOf(f.path) === "pnpm-workspace.yaml").map((f) => f.path));
  for (const f of files) {
    if (baseOf(f.path) !== "package.json") continue;
    const json = readJson(fs, f.path) as Record<string, unknown> | null;
    if (json === null || typeof json !== "object") continue;
    const declared = new Set<string>();
    for (const field of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
      const deps = json[field];
      if (typeof deps === "object" && deps !== null) for (const name of Object.keys(deps)) declared.add(name);
    }
    const scripts: Record<string, string> = {};
    const raw = json["scripts"];
    if (typeof raw === "object" && raw !== null) for (const [k, v] of Object.entries(raw)) if (typeof v === "string") scripts[k] = v;
    const dir = dirOf(f.path);
    let globs = workspaceGlobs(json);
    const yamlPath = dir === "" ? "pnpm-workspace.yaml" : `${dir}/pnpm-workspace.yaml`;
    if (globs === null && yamls.has(yamlPath)) {
      const yaml = fs.readText(yamlPath);
      globs = yaml === null ? null : pnpmWorkspaceGlobs(yaml);
    }
    read.push({ root: { dir, packageJson: f.path, declared, scripts }, globs });
  }
  return read.map(({ root }) => {
    // The nearest workspace root above this project that lists its directory.
    let best: (typeof read)[number] | null = null;
    for (const w of read) {
      if (w.globs === null || w.root.dir === root.dir) continue;
      const rel = relativeTo(w.root.dir, root.dir);
      if (rel === null || !inWorkspace(w.globs, rel)) continue;
      if (best === null || w.root.dir.length > best.root.dir.length) best = w;
    }
    return { ...root, workspace: best === null ? null : { packageJson: best.root.packageJson, declared: best.root.declared } };
  });
}

interface ConditionContext {
  fs: TargetFs;
  files: readonly WalkedFile[];
  root: ProjectRoot;
  locks: () => LockfileIndex;
}

/** true / false, or null when it cannot be decided (then the row does not count). */
function holds(ctx: ConditionContext, cond: FileCondition): boolean | null {
  switch (cond.kind) {
    case "package": {
      const declaredIn = declaringPackageJson(ctx.root, cond.name);
      if (declaredIn === null) return false;
      const version = resolvePackageVersion(ctx.fs, ctx.locks(), declaredIn, cond.name).version;
      return version === null ? null : satisfies(version, cond.range);
    }
    case "file-mentions": {
      const globs = cond.files.map(globToRegExp);
      let found = false;
      let unread = false;
      for (const f of filesUnder(ctx.files, ctx.root.dir)) {
        const rel = relativeTo(ctx.root.dir, f.path);
        if (rel === null || !globs.some((g) => g.test(rel))) continue;
        const text = ctx.fs.readText(f.path);
        if (text === null) unread = true;
        else if (stripComments(text).includes(cond.text)) found = true;
      }
      // Closed world: "no file mentions it" only when every matching file was read.
      if (!found && unread) return null;
      return found === cond.present;
    }
    case "script-arg":
      return scriptArgHolds(ctx.root.scripts[cond.script], cond);
    case "any": {
      let unknown = false;
      for (const group of cond.of) {
        const r = allHold(ctx, group);
        if (r === true) return true;
        if (r === null) unknown = true;
      }
      return unknown ? null : false;
    }
  }
}

/**
 * A script-arg condition: true / false, or null when the script cannot be read for it (missing, or
 * not itself running `command`, e.g. "npm run build:web"; or assigning the arg's NAME another value,
 * e.g. TURBOPACK=true where the row names TURBOPACK=1: what the tool makes of that value is not
 * recorded, so the narrower reading is never taken).
 */
export function scriptArgHolds(script: string | undefined, cond: Extract<FileCondition, { kind: "script-arg" }>): boolean | null {
  // Closed world: a missing script says nothing about how the project is really built.
  if (script === undefined) return null;
  const words = script.split(/\s+/).filter((w) => w !== "");
  if (cond.command !== undefined) {
    const cmd = cond.command.split(/\s+/);
    const runs = words.some((_, i) => cmd.every((c, k) => words[i + k] === c));
    if (!runs) return null;
  }
  if (words.includes(cond.arg)) return cond.present;
  const assign = /^([A-Za-z_][A-Za-z0-9_]*)=/.exec(cond.arg);
  if (assign !== null && words.some((w) => w.startsWith(`${assign[1]}=`))) return null;
  return !cond.present;
}

function allHold(ctx: ConditionContext, conds: readonly FileCondition[]): boolean | null {
  let unknown = false;
  for (const c of conds) {
    const r = holds(ctx, c);
    if (r === false) return false;
    if (r === null) unknown = true;
  }
  return unknown ? null : true;
}

/**
 * The side (the KB row's `side`) and the project directory of each entry a framework row made. Kept
 * beside the entry, not on it: an EntryPoint is written in the report as it is.
 */
const FRAMEWORK_ENTRY = new WeakMap<EntryPoint, { side: "client" | "server" | "both" | "edge" | null; root: RelPath; directives?: Readonly<Record<string, "client" | "server">>; entryFunction?: string; runtimes?: KbEntryRuntimes }>();

function frameworkEntries(fs: TargetFs, files: readonly WalkedFile[], kb: KnowledgeBase, locks: LockfileIndex | undefined): EntryPoint[] {
  const roots = projectRoots(fs, files);
  let index = locks ?? null;
  const lockIndex = (): LockfileIndex => (index ??= buildLockfileIndex(fs, files));
  const sources = files.filter((f) => SOURCE_KINDS.has(f.kind));
  const out: EntryPoint[] = [];
  for (const vendor of kb.vendors) {
    const rows: { row: FrameworkRow; kind: EntryKind }[] = [
      ...(vendor.frameworkEntries ?? []).map((row) => ({ row: row as FrameworkRow, kind: "framework-entry" as const })),
      ...(vendor.frameworkInitFiles ?? []).map((row) => ({ row: row as FrameworkRow, kind: "framework-init-file" as const })),
    ];
    for (const { row, kind } of rows) {
      if (row.status === "unverified") continue;
      const loadedBy = row.loadedBy ?? (kind === "framework-entry" ? "framework" : "user");
      if (loadedBy === "user") continue;
      const packages = frameworkPackages(row.framework);
      if (packages === null) continue;
      const globs = row.files.map(globToRegExp);
      for (const root of roots) {
        if (!packages.some((p) => declaringPackageJson(root, p) !== null)) continue;
        if (row.entryFunction !== undefined && row.runtimes !== undefined) {
          // How a project of the framework, whatever its version, reads a condition (KbRuntimeEntry.leaveWith), asked only when a file sets its runtime.
          const readers = PROJECT_CONDITIONS.get(files) ?? new Map<RelPath, (conds: readonly FileCondition[]) => boolean | null>();
          const ctx: ConditionContext = { fs, files, root, locks: lockIndex };
          if (!readers.has(root.dir)) readers.set(root.dir, (conds) => allHold(ctx, conds));
          PROJECT_CONDITIONS.set(files, readers);
        }
        if (row.requires !== undefined && allHold({ fs, files, root, locks: lockIndex }, row.requires) !== true) continue;
        if (row.entryFunction !== undefined && row.runtimes !== undefined) {
          const apps = RUNTIME_APPS.get(files) ?? [];
          if (!apps.some((a) => a.root === root.dir)) apps.push({ root: root.dir, runtimes: row.runtimes });
          RUNTIME_APPS.set(files, apps);
        }
        for (const f of filesUnder(sources, root.dir)) {
          const rel = relativeTo(root.dir, f.path);
          // The whole path from the scan root, not only the part below the app's package.json.
          if (rel === null || testLikeOf(files)(f.path) || !globs.some((g) => g.test(rel))) continue;
          const entry: EntryPoint = { file: f.path, kind, declaredIn: row.framework };
          FRAMEWORK_ENTRY.set(entry, {
            side: row.side ?? null,
            root: root.dir,
            ...(row.directives === undefined ? {} : { directives: row.directives }),
            ...(row.entryFunction === undefined ? {} : { entryFunction: row.entryFunction }),
            ...(row.runtimes === undefined ? {} : { runtimes: row.runtimes }),
          });
          out.push(entry);
        }
      }
    }
  }
  return out;
}

function compareEntries(a: EntryPoint, b: EntryPoint): number {
  if (a.file !== b.file) return a.file < b.file ? -1 : 1;
  const k = ENTRY_KIND_ORDER.indexOf(a.kind) - ENTRY_KIND_ORDER.indexOf(b.kind);
  if (k !== 0) return k;
  return a.declaredIn < b.declaredIn ? -1 : a.declaredIn > b.declaredIn ? 1 : 0;
}

/** Every entry point of the target, sorted by file, kind and where it was declared. */
/**
 * The entry files a bundler config names through values the resolver reads: `entry` / `input` properties
 * anywhere in the config, as strings, arrays, objects (`import` of a descriptor) and alternatives, where
 * a path may be built with `path.resolve` / `path.join` (from `path` or `node:path`) of `__dirname` (or
 * `dirname(fileURLToPath(import.meta.url))`) and string segments. Only a path that is literal in full
 * gives an entry; a directory gives its index file.
 */
export type BundlerEntryReader = (configFile: RelPath) => readonly RelPath[];

type PathValue = { abs: RelPath } | { rel: string };
const PATH_MODULES: ReadonlySet<string> = new Set(["path", "node:path"]);
const URL_MODULES: ReadonlySet<string> = new Set(["url", "node:url"]);
const DESCRIPTOR_NOT_PATHS: ReadonlySet<string> = new Set(["dependOn", "filename", "library", "runtime", "publicPath", "layer", "chunkLoading", "wasmLoading", "asyncChunks", "baseUri"]);

function moduleCall(v: ResolvedValue, modules: ReadonlySet<string>, name: string): Extract<ResolvedValue, { kind: "call" }> | null {
  if (v.kind !== "call" || v.isNew || v.callee.module === null || !modules.has(v.callee.module)) return null;
  const p = v.callee.path;
  const ok = (p.length === 1 && p[0] === name) || (p.length === 2 && p[0] === "default" && p[1] === name);
  return ok ? v : null;
}

function pathValue(v: ResolvedValue, configDir: RelPath, depth = 0): PathValue | null {
  if (depth > 8) return null;
  if (v.kind === "literal") return typeof v.value === "string" ? { rel: v.value } : null;
  if (v.kind === "unknown") {
    if (v.reason === "unresolved-identifier" && v.text === "__dirname") return { abs: configDir };
    return null;
  }
  const dirname = moduleCall(v, PATH_MODULES, "dirname");
  if (dirname !== null) {
    const arg = dirname.args[0];
    const fromUrl = arg === undefined ? null : moduleCall(arg, URL_MODULES, "fileURLToPath");
    const url = fromUrl?.args[0];
    return dirname.args.length === 1 && url !== undefined && url.kind === "unknown" && url.text === "import.meta.url" ? { abs: configDir } : null;
  }
  const resolve = moduleCall(v, PATH_MODULES, "resolve");
  const join = resolve === null ? moduleCall(v, PATH_MODULES, "join") : null;
  const call = resolve ?? join;
  if (call === null || call.args.length === 0) return null;
  const parts = call.args.map((a) => pathValue(a, configDir, depth + 1));
  if (parts.some((p) => p === null)) return null;
  const list = parts as PathValue[];
  // A segment that starts at the file system's root leaves the target: not an entry.
  if (list.some((p) => "rel" in p && p.rel.startsWith("/"))) return null;
  if (join !== null) {
    if (list.slice(1).some((p) => "abs" in p)) return null;
    const head = list[0] as PathValue;
    const rest = list.slice(1).map((p) => (p as { rel: string }).rel).join("/");
    if ("abs" in head) {
      const j = joinPosix(head.abs, rest);
      return j === null ? null : { abs: j };
    }
    return { rel: rest === "" ? head.rel : `${head.rel}/${rest}` };
  }
  // path.resolve: the last absolute segment and what follows it; without one it depends on the working directory.
  let last = -1;
  list.forEach((p, i) => {
    if ("abs" in p) last = i;
  });
  if (last < 0) return null;
  const base = list[last] as { abs: RelPath };
  const j = joinPosix(base.abs, list.slice(last + 1).map((p) => (p as { rel: string }).rel).join("/"));
  return j === null ? null : { abs: j };
}

function entryValues(v: ResolvedValue, configDir: RelPath, out: PathValue[], depth = 0): void {
  if (depth > 6) return;
  if (v.kind === "one-of") {
    for (const o of v.options) entryValues(o, configDir, out, depth + 1);
  } else if (v.kind === "array") {
    for (const e of v.elements) entryValues(e, configDir, out, depth + 1);
  } else if (v.kind === "object") {
    const imp = v.properties.find((p) => p.key === "import");
    for (const p of imp !== undefined ? [imp] : v.properties.filter((q) => !DESCRIPTOR_NOT_PATHS.has(q.key))) entryValues(p.value, configDir, out, depth + 1);
  } else {
    const p = pathValue(v, configDir);
    if (p !== null) out.push(p);
  }
}

/** The bundler entries a config file names through resolvable values (see BundlerEntryReader). */
export function bundlerEntryFiles(fs: TargetFs, configFile: RelPath, facts: FileFacts | null, resolver: Resolver): RelPath[] {
  if (facts === null) return [];
  const configDir = dirOf(configFile);
  const values: PathValue[] = [];
  for (const { ast } of facts.asts) {
    walk(ast.program, (node) => {
      if (node.type !== "ObjectProperty" || node.computed) return;
      const key = node.key.type === "Identifier" ? node.key.name : node.key.type === "StringLiteral" ? node.key.value : null;
      if (key !== "entry" && key !== "input") return;
      entryValues(resolver.resolve({ file: configFile, node: node.value as BabelNode }), configDir, values);
    });
  }
  const out = new Set<RelPath>();
  const dirs = bundlerDirs(fs, configFile);
  for (const p of values) {
    if ("abs" in p) {
      const file = safeResolve(fs, "__root__", p.abs === "" ? "./" : `./${p.abs}`);
      if (file !== null) out.add(file);
      continue;
    }
    for (const dir of dirs) {
      const file = resolveFrom(fs, dir, p.rel);
      if (file !== null) out.add(file);
    }
  }
  return [...out].sort();
}

export function findEntryPoints(fs: TargetFs, files: readonly WalkedFile[], kb: KnowledgeBase, locks?: LockfileIndex, readBundlerEntries?: BundlerEntryReader): EntryPoint[] {
  const out: EntryPoint[] = [];
  for (const f of files) {
    const base = baseOf(f.path);
    if (base === "package.json") {
      const json = readJson(fs, f.path);
      if (typeof json === "object" && json !== null && !Array.isArray(json)) out.push(...packageEntries(fs, f.path, json as Record<string, unknown>));
    } else if (f.kind === "html") {
      // Every HTML file's scripts are entries by its kind alone: not a test or fixture page's.
      if (testLikeOf(files)(f.path)) continue;
      const text = fs.readText(f.path);
      if (text === null) continue;
      // The page itself is one entry for all its scripts, inline and `src`: two scripts of one page
      // run together. Each `src` script stays an entry of its own as well.
      if (/<script\b/i.test(text.replace(/<!--[\s\S]*?-->/g, ""))) out.push({ file: f.path, kind: "html-page", declaredIn: f.path });
      for (const src of scriptSources(text)) {
        const file = resolveFrom(fs, dirOf(f.path), src);
        if (file !== null) out.push({ file, kind: "html-script", declaredIn: f.path });
      }
    } else if (BUNDLER_CONFIG.test(base)) {
      const text = fs.readText(f.path);
      if (text === null) continue;
      const dirs = bundlerDirs(fs, f.path);
      for (const spec of bundlerEntrySpecs(stripComments(text))) {
        for (const dir of dirs) {
          const file = resolveFrom(fs, dir, spec);
          if (file !== null) out.push({ file, kind: "bundler-entry", declaredIn: f.path });
        }
      }
      for (const file of readBundlerEntries?.(f.path) ?? []) out.push({ file, kind: "bundler-entry", declaredIn: f.path });
    } else if (base === "angular.json") {
      out.push(...angularEntries(fs, f.path));
    }
  }
  out.push(...frameworkEntries(fs, files, kb, locks));
  const seen = new Set<string>();
  // A test-like file is never an entry, however it was named (an explicit field included).
  return out.sort(compareEntries).filter((e) => {
    if (testLikeOf(files)(e.file)) return false;
    const k = `${e.file}\0${e.kind}\0${e.declaredIn}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/**
 * The entries the configuration file declares (`entries`), added to those found in the target: each
 * is an entry as a found one is (a test-like file is none), in the same order and without duplicates.
 */
export function withDeclaredEntries(found: readonly EntryPoint[], declared: readonly RelPath[], declaredIn: string, files: readonly WalkedFile[]): EntryPoint[] {
  const seen = new Set<string>();
  return [...found, ...declared.map((file): EntryPoint => ({ file, kind: "config-entry", declaredIn }))].sort(compareEntries).filter((e) => {
    if (testLikeOf(files)(e.file)) return false;
    const k = `${e.file}\0${e.kind}\0${e.declaredIn}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

// ---------------------------------------------------------------------------------------------
// The backward walk

interface Alias {
  /** Directory that `paths` targets are relative to (baseUrl, else the config's directory). */
  baseDir: RelPath;
  configDir: RelPath;
  paths: { prefix: string; suffix: string; targets: string[] }[];
  hasBaseUrl: boolean;
}

interface ReachIndex {
  fs: TargetFs;
  /** The walk the index was built for (its framework projects: PROJECT_CONDITIONS). */
  files: readonly WalkedFile[];
  walked: ReadonlySet<RelPath>;
  sources: readonly WalkedFile[];
  js: Map<RelPath, string | null>;
  specs: Map<RelPath, string[]>;
  aliases: Map<RelPath, Alias | null>;
  importers: Map<RelPath, Importer[]>;
  /** The import edges read from each file's syntax tree (NEW-K), when the pipeline attached a reader. */
  reader?: ImportReader;
  confirmed: Map<RelPath, Map<RelPath, EdgeKind> | null>;
  /** resolveSpecifier's answers, per importer and specifier (the target's files do not change during a scan). */
  resolved: Map<RelPath, Map<string, RelPath | null>>;
  /**
   * Per importer, where a top-level CommonJS `require()` loads each target: such a module runs
   * where the call is written, not before the importer's body as an ES import does.
   */
  requireAt?: Map<RelPath, Map<RelPath, SourceLocation>>;
  /** Every import specifier of every source, by its last segment (built once; see importersOf). */
  bySegment?: Map<string, { order: number; file: RelPath; spec: string }[]>;
  /** The facts of a file, for the dynamic imports of an entry function (attachEntryFunctionReader). */
  factsOf?: (file: RelPath) => FileFacts | null;
  /** Per entry file and function: each file its body imports dynamically, with the first such import. */
  entryCalls?: Map<string, Map<RelPath, EntryCall>>;
  /**
   * Per entry file and function: each file its body imports only on runtimes the project shows no entry
   * for (KbFrameworkFiles.runtimes), with why; never a file of entryCalls.
   */
  entryCallsHeld?: Map<string, Map<RelPath, { why: string; lowers: boolean }>>;
  /** The walk's test-like predicate (set with the entry function reader). */
  testLike?: (path: RelPath) => boolean;
  /** Whether a project shows an entry on a runtime, per project directory and runtime (runtimeEntryRead). */
  runtimeEntries?: Map<string, RuntimeEntryRead>;
  /** Per entry file and function name: the functions the entry exports under that name (registerFunctions). */
  registerFns?: Map<string, readonly RegisterFunction[]>;
  /** Reads a test of a file as a value fixed in code (conditionFolder), for the conditions of an entry function's imports. */
  foldOf?: (file: RelPath) => ConditionFold;
  /** A file's names as the resolver scopes them, for the tests on a path in `register` (readRuntimes). */
  scopeOf?: (file: RelPath) => NameScope | null;
}

/** A dynamic import in the body of an entry's framework-called function (KbFrameworkFiles.entryFunction). */
export interface EntryCall {
  /** The function the framework calls (`register`). */
  function: string;
  /** Where the import is written, in the entry file. */
  at: SourceLocation;
  /** The conditions around the import, outermost first: the function itself, then every test above it. */
  conditions: readonly ConditionFact[];
}

/** The entry call a reached file was loaded through (computeReachability), by the result object. */
const ENTRY_CALL = new WeakMap<Reachability, EntryCall>();

/** Results that hold a file or an init because the function its entry's framework calls may never run it (runtimeHold). */
const RUNTIME_HELD = new WeakSet<Reachability>();

/** "unknown" for code that the function an entry's framework calls may never run (runtimeHold), with why. */
export function runtimeHeldReachability(reason: string): Reachability {
  const r: Reachability = { status: "unknown", entry: null, chain: [], reason };
  RUNTIME_HELD.add(r);
  return r;
}

/** Whether `r` holds its file or init by the runtime rule (runtimeHeldReachability). */
export function isRuntimeHeld(r: Reachability): boolean {
  return RUNTIME_HELD.has(r);
}

/** Lets reach read the dynamic imports of an entry function (KbFrameworkFiles.entryFunction) from the files' syntax trees. */
export function attachEntryFunctionReader(fs: TargetFs, files: readonly WalkedFile[], factsOf: (file: RelPath) => FileFacts | null, foldOf?: (file: RelPath) => ConditionFold, scopeOf?: (file: RelPath) => NameScope | null): void {
  const idx = indexFor(fs, files);
  idx.factsOf = factsOf;
  idx.entryCalls = new Map();
  idx.entryCallsHeld = new Map();
  idx.testLike = testLikeOf(files);
  idx.runtimeEntries = new Map();
  idx.registerFns = new Map();
  if (foldOf !== undefined) idx.foldOf = foldOf;
  if (scopeOf !== undefined) idx.scopeOf = scopeOf;
}

/** When `r` reaches its file through an entry function's dynamic import: that import and its conditions. */
export function entryCallOf(r: Reachability): EntryCall | null {
  return ENTRY_CALL.get(r) ?? null;
}

/**
 * The top-level function `fn` a file exports (`export function fn`, `export const fn = () => {}`, or a local function
 * or arrow exported under that name), with the syntax tree it is written in.
 */
function entryFunctionNodes(facts: FileFacts, fn: string): { ast: BabelFile; fn: BabelNode }[] {
  const out: { ast: BabelFile; fn: BabelNode }[] = [];
  for (const { block, ast } of facts.asts) {
    if (block.origin !== "whole-file") continue;
    const locals = new Map<string, BabelNode>();
    const declared = (decl: BabelNode, into: (name: string, fnNode: BabelNode) => void): void => {
      if (decl.type === "FunctionDeclaration" && decl.id != null) into(decl.id.name, decl);
      else if (decl.type === "VariableDeclaration") {
        for (const d of decl.declarations) {
          if (d.id.type === "Identifier" && d.init != null && (d.init.type === "ArrowFunctionExpression" || d.init.type === "FunctionExpression")) into(d.id.name, d.init);
        }
      }
    };
    for (const s of ast.program.body) declared(s as BabelNode, (name, node) => locals.set(name, node));
    for (const s of ast.program.body) {
      if (s.type !== "ExportNamedDeclaration" || s.exportKind === "type") continue;
      if (s.declaration != null) declared(s.declaration as BabelNode, (name, node) => (name === fn ? out.push({ ast, fn: node }) : undefined));
      if (s.source != null) continue;
      for (const sp of s.specifiers) {
        if (sp.type !== "ExportSpecifier") continue;
        const name = sp.exported.type === "Identifier" ? sp.exported.name : sp.exported.value;
        const local = sp.local.type === "Identifier" ? locals.get(sp.local.name) : undefined;
        if (name === fn && local !== undefined) out.push({ ast, fn: local });
      }
    }
  }
  return out;
}

/**
 * The dynamic imports (`import()` or `require()`) of a literal path in the own body of the top-level function `fn` a
 * file exports (entryFunctionNodes), each with the conditions around it; a function inside that body is not looked
 * into. With `runtimes`, each import also gives how it runs on each runtime (readRuntimes).
 */
export function entryFunctionImports(facts: FileFacts, fn: string, runtimes?: Pick<KbEntryRuntimes, "env" | "values">, fold?: ConditionFold, names?: NameScope | null): { source: string; at: SourceLocation; conditions: ConditionFact[]; runtimes?: RuntimeRead }[] {
  const out: { source: string; at: SourceLocation; conditions: ConditionFact[]; runtimes?: RuntimeRead }[] = [];
  for (const { ast, fn: target } of entryFunctionNodes(facts, fn)) {
    const body = (target as { body?: BabelNode }).body;
    if (body === undefined) continue;
    walk(body, (node) => {
      if (isFunctionNode(node)) return false;
      let source: string | null = null;
      if (node.type === "ImportExpression") source = staticString(node.source as BabelNode);
      else if (node.type === "CallExpression" && (node.callee as BabelNode).type === "Import" && node.arguments[0] !== undefined) source = staticString(node.arguments[0] as BabelNode);
      else if (node.type === "CallExpression" && isRequireCallee(node.callee as BabelNode) && node.arguments[0] !== undefined) source = staticString(node.arguments[0] as BabelNode);
      else return undefined;
      if (source !== null) {
        const at = locOf(facts.file, node);
        const conditions = enclosingConditions(ast, { file: facts.file, node }, fold === undefined ? {} : { fold });
        out.push(runtimes === undefined ? { source, at, conditions } : { source, at, conditions, runtimes: readRuntimes(ast, facts.file, target, node, runtimes.env, runtimes.values, names ?? null, fold ?? null) });
      }
      return undefined;
    });
  }
  return out.sort((a, b) => a.at.startLine - b.at.startLine || a.at.startColumn - b.at.startColumn);
}

/**
 * Why a setup at `at` may not run although its file is reached, or null. Two readings, each only lowering:
 * - In the function an entry's framework calls (KbFrameworkFiles.entryFunction, on a row with `runtimes`), however the
 *   entry exports it (registerFunctions): setupHold, read over the setup's whole path in that function (its own body
 *   and every function inside it that holds the setup; a function defined there runs only where it is defined; a
 *   function declaration is hoisted, so no exit before it is read).
 * - In any file of a project of the target, unless it is in an app the row does not apply to (edgeHoldRuntimes),
 *   whether or not that function is found: edgeOnlyHold, read over the setup's path from the top of its file, over
 *   every project of the target (targetProjects): folders cannot tell which app loads a file, so one entry on a
 *   `needEntry` runtime anywhere in the target holds nothing. Never once the first reading found the setup in a
 *   `register` whose app shows an entry on a `needEntry` runtime.
 * A setup in a function the entry function only calls (a helper) is read by its own path only.
 */
export function entrySiteHeld(fs: TargetFs, files: readonly WalkedFile[], entries: readonly EntryPoint[], at: SourceLocation): string | null {
  const idx = indexFor(fs, files);
  if (idx.factsOf === undefined) return null;
  let edgeShown = false;
  for (const e of entries) {
    const info = FRAMEWORK_ENTRY.get(e);
    if (info?.entryFunction === undefined || info.runtimes === undefined || idx.testLike?.(e.file) === true) continue;
    for (const { file, ast, fn } of registerFunctions(idx, e, info.entryFunction)) {
      if (file !== at.file) continue;
      const node = nodeWithin(fn, at);
      if (node === null) continue;
      const read = readRuntimes(ast, file, fn, node, info.runtimes.env, info.runtimes.values, idx.scopeOf?.(file) ?? null, idx.foldOf?.(file) ?? null);
      const held = setupHold(idx, info.root, info.entryFunction, info.runtimes, read, "runs this setup");
      if (held !== null) return held;
      if (info.runtimes.needEntry.some((n) => hasRuntimeEntry(idx, info.root, n) !== false)) edgeShown = true;
    }
  }
  // A register that holds the setup was read in an app that shows an entry on a runtime it may need: never held.
  if (edgeShown) return null;
  const runtimes = edgeHoldRuntimes(idx, files, at.file);
  if (runtimes === null) return null;
  const walked = idx.sources.find((f) => f.path === at.file);
  if (walked === undefined || jsOf(idx, walked)?.includes(runtimes.env) !== true) return null;
  for (const { block, ast } of idx.factsOf(at.file)?.asts ?? []) {
    if (block.origin !== "whole-file") continue;
    const node = nodeWithin(ast.program as unknown as BabelNode, at);
    if (node === null) continue;
    const read = readRuntimes(ast, at.file, ast.program as unknown as BabelNode, node, runtimes.env, [...runtimes.values, ...BROWSER_VALUES], idx.scopeOf?.(at.file) ?? null, idx.foldOf?.(at.file) ?? null);
    return edgeOnlyHold(idx, targetProjects(idx), runtimes, read);
  }
  return null;
}

/** Per walk: the projects a framework row with an entry function and `runtimes` applies to (frameworkEntries), with the row's runtimes. */
const RUNTIME_APPS = new WeakMap<readonly WalkedFile[], { root: RelPath; runtimes: KbEntryRuntimes }[]>();
/** Per walk: for each project that declares the framework of such a row, at any version (frameworkEntries), whether conditions hold there (allHold; null when undecided). */
const PROJECT_CONDITIONS = new WeakMap<readonly WalkedFile[], Map<RelPath, (conds: readonly FileCondition[]) => boolean | null>>();
const PACKAGE_DIRS = new WeakMap<ReachIndex, RelPath[]>();
const APP_ROOTS = new WeakMap<ReachIndex, Map<RelPath, boolean>>();

/** A Next.js app's own files at its top: its configuration, or its `app` or `pages` directory (also under `src/`). */
const APP_FILE = /^(?:next\.config\.[cm]?[jt]s|(?:src\/)?(?:app|pages)\/.+)$/;

/**
 * Whether a project directory is an app, not a package an app imports: its own files (not those of a project nested
 * in it) include the framework's configuration or its `app` or `pages` directory, or an entry the framework row
 * found there.
 */
function isAppRoot(idx: ReachIndex, root: RelPath): boolean {
  let cache = APP_ROOTS.get(idx);
  if (cache === undefined) APP_ROOTS.set(idx, (cache = new Map()));
  const known = cache.get(root);
  if (known !== undefined) return known;
  const nested = packageDirs(idx).filter((d) => d !== root && relativeTo(root, d) !== null);
  let found = false;
  for (const p of idx.walked) {
    const rel = relativeTo(root, p);
    if (rel === null || !APP_FILE.test(rel) || nested.some((d) => p.startsWith(`${d}/`))) continue;
    found = true;
    break;
  }
  cache.set(root, found);
  return found;
}

function packageDirs(idx: ReachIndex): RelPath[] {
  let dirs = PACKAGE_DIRS.get(idx);
  if (dirs === undefined) PACKAGE_DIRS.set(idx, (dirs = [...idx.walked].filter((p) => baseOf(p) === "package.json").map(dirOf)));
  return dirs;
}

/**
 * The runtimes of the row the Edge hold reads a file by (edgeOnlyHold), or null where it does not apply: no row with
 * `runtimes` applies to a project of the target, the file is in no project (the nearest directory above it holding a
 * package.json), or its project is an app (isAppRoot) the row does not apply to. Which app loads the file is not
 * read: the hold reads every project of the target (targetProjects).
 */
function edgeHoldRuntimes(idx: ReachIndex, files: readonly WalkedFile[], file: RelPath): KbEntryRuntimes | null {
  const apps = RUNTIME_APPS.get(files);
  if (apps === undefined || apps.length === 0) return null;
  let own: RelPath | null = null;
  for (const d of packageDirs(idx)) if ((d === "" || file.startsWith(`${d}/`)) && (own === null || d.length > own.length)) own = d;
  if (own === null) return null;
  const app = apps.find((a) => a.root === own);
  if (isAppRoot(idx, own)) return app?.runtimes ?? null;
  return (app ?? (apps[0] as { runtimes: KbEntryRuntimes })).runtimes;
}

/** Every project of the target (each directory holding a package.json), and its top, which holds the files in no project. */
function targetProjects(idx: ReachIndex): RelPath[] {
  return ["", ...packageDirs(idx).filter((d) => d !== "")].sort();
}

/** A function an entry exports under the name its framework calls, with the file and syntax tree it is written in. */
interface RegisterFunction {
  file: RelPath;
  ast: BabelFile;
  fn: BabelNode;
}

/**
 * The functions an entry exports as `fn` (registerFunctions' cache key is the entry file and the name): written there
 * (`export function fn`, `export const fn = () => {}`), an alias of a local function (`export const fn = impl`,
 * `export { impl as fn }`), the function a wrapping call is given (`export const fn = wrap(async () => {})`, every
 * function argument), or re-exported from another file of the target (`export { fn } from`, `export *`, an import
 * exported again, a default export: `export { default as fn } from`, a default import; a member of a namespace
 * import), followed up to a few files deep.
 */
function registerFunctions(idx: ReachIndex, entry: EntryPoint, fn: string): readonly RegisterFunction[] {
  const key = `${entry.file}\0${fn}`;
  const cached = idx.registerFns?.get(key);
  if (cached !== undefined) return cached;
  const out: RegisterFunction[] = [];
  const seen = new Set<string>();
  const exported = (file: RelPath, name: string, depth: number): void => {
    const k = `${file}\0${name}`;
    if (depth > 4 || seen.has(k)) return;
    seen.add(k);
    const facts = idx.factsOf?.(file) ?? null;
    for (const { block, ast } of facts?.asts ?? []) {
      if (block.origin !== "whole-file") continue;
      const locals = new Map<string, BabelNode>();
      const imported = new Map<string, { source: string; name: string }>();
      const namespaces = new Map<string, string>();
      for (const st of ast.program.body) {
        const decl = ((st.type === "ExportNamedDeclaration" || st.type === "ExportDefaultDeclaration") && st.declaration != null ? st.declaration : st) as BabelNode;
        if (decl.type === "FunctionDeclaration" && decl.id != null) locals.set(decl.id.name, decl);
        else if (decl.type === "VariableDeclaration") for (const d of decl.declarations) if (d.id.type === "Identifier" && d.init != null) locals.set(d.id.name, d.init as BabelNode);
        if (st.type === "ImportDeclaration" && st.importKind !== "type") {
          for (const sp of st.specifiers) {
            if (sp.type === "ImportSpecifier" && sp.importKind !== "type") imported.set(sp.local.name, { source: st.source.value, name: sp.imported.type === "Identifier" ? sp.imported.name : sp.imported.value });
            else if (sp.type === "ImportDefaultSpecifier") imported.set(sp.local.name, { source: st.source.value, name: "default" });
            else if (sp.type === "ImportNamespaceSpecifier") namespaces.set(sp.local.name, st.source.value);
          }
        }
      }
      const elsewhere = (source: string, name: string): void => {
        const target = resolveSpecifier(idx, file, source);
        if (target !== null) exported(target, name, depth + 1);
      };
      // A value read as the function: a function, a local name of one, or a call given one (a wrapping call).
      const value = (v: BabelNode | null | undefined, hops: number): void => {
        if (v == null || hops > 4) return;
        const n = unwrap(v);
        if (n.type === "FunctionDeclaration" || n.type === "FunctionExpression" || n.type === "ArrowFunctionExpression") out.push({ file, ast, fn: n });
        else if (n.type === "Identifier") {
          const via = imported.get(n.name);
          if (via !== undefined) elsewhere(via.source, via.name);
          else value(locals.get(n.name), hops + 1);
        } else if (n.type === "CallExpression") for (const a of n.arguments) value(a as BabelNode, hops + 1);
        else if (n.type === "MemberExpression" && !n.computed && n.object.type === "Identifier" && n.property.type === "Identifier") {
          // A member of a namespace import: that file's export of the name.
          const ns = namespaces.get(n.object.name);
          if (ns !== undefined) elsewhere(ns, n.property.name);
        }
      };
      for (const st of ast.program.body) {
        if (st.type === "ExportAllDeclaration" && st.exportKind !== "type" && name !== "default") elsewhere(st.source.value, name);
        if (st.type === "ExportDefaultDeclaration" && name === "default") value(st.declaration as BabelNode, 0);
        if (st.type !== "ExportNamedDeclaration" || st.exportKind === "type") continue;
        const decl = st.declaration as BabelNode | null | undefined;
        if (decl?.type === "FunctionDeclaration" && decl.id?.name === name) value(decl, 0);
        else if (decl?.type === "VariableDeclaration") for (const d of decl.declarations) if (d.id.type === "Identifier" && d.id.name === name) value(d.init as BabelNode | null, 0);
        for (const sp of st.specifiers) {
          if (sp.type !== "ExportSpecifier" || sp.exportKind === "type") continue;
          const as = sp.exported.type === "Identifier" ? sp.exported.name : sp.exported.value;
          if (as !== name) continue;
          const local = sp.local.type === "Identifier" ? sp.local.name : (sp.local as { value: string }).value;
          if (st.source != null) elsewhere(st.source.value, local);
          else value(sp.local as BabelNode, 0);
        }
      }
    }
  };
  exported(entry.file, fn, 0);
  const unique = out.filter((r, i) => out.findIndex((o) => o.fn === r.fn) === i);
  idx.registerFns?.set(key, unique);
  return unique;
}

/** The outermost node inside a function (its own body or a function within it), or a program, that starts at `at`, or null. */
function nodeWithin(fn: BabelNode, at: SourceLocation): BabelNode | null {
  const body = fn.type === "Program" ? fn : (fn as { body?: BabelNode }).body;
  if (body === undefined) return null;
  let found: BabelNode | null = null;
  walk(body, (n) => {
    if (found !== null) return false;
    if (n === fn) return undefined;
    const l = n.loc;
    if (l == null) return undefined;
    if (l.start.line > at.startLine || l.end.line < at.startLine) return false;
    if (l.start.line === at.startLine && l.start.column + 1 === at.startColumn && !isFunctionNode(n)) {
      found = n;
      return false;
    }
    return undefined;
  });
  return found;
}

/** `require` as a callee: the CommonJS loader, read in an entry function's body as its dynamic import is. */
function isRequireCallee(callee: BabelNode): boolean {
  return callee.type === "Identifier" && callee.name === "require";
}

/**
 * The files an entry's framework-called function imports dynamically (resolved), each with its first import.
 * With the row's `runtimes`, an import that loads only on runtimes of `needEntry`, or under a test the scan does
 * not read as a runtime that always runs, counts only when the entry's project shows an entry on one of them
 * (runtimeHold); otherwise its file is held (entryCallHeld), never reached through it. A file imported both ways
 * is reached.
 */
function entryCallTargets(idx: ReachIndex, entry: EntryPoint): Map<RelPath, EntryCall> | null {
  const info = FRAMEWORK_ENTRY.get(entry);
  const fn = info?.entryFunction;
  if (info === undefined || fn === undefined || idx.factsOf === undefined || idx.entryCalls === undefined) return null;
  const key = `${entry.file}\0${fn}`;
  let out = idx.entryCalls.get(key);
  if (out === undefined) {
    out = new Map();
    const held = new Map<RelPath, { why: string; lowers: boolean }>();
    const facts = idx.factsOf(entry.file);
    for (const i of facts === null ? [] : entryFunctionImports(facts, fn, info.runtimes, idx.foldOf?.(entry.file), idx.scopeOf?.(entry.file))) {
      const target = resolveSpecifier(idx, entry.file, i.source);
      if (target === null || out.has(target)) continue;
      const why = info.runtimes === undefined || i.runtimes === undefined ? null : importHold(idx, info.root, fn, info.runtimes, i.runtimes);
      if (why === null) {
        out.set(target, { function: fn, at: i.at, conditions: i.conditions });
        held.delete(target);
      } else if (!held.has(target)) held.set(target, why);
    }
    idx.entryCalls.set(key, out);
    idx.entryCallsHeld?.set(key, held);
  }
  return out;
}

/** Why an entry's function is not read as loading `file` although it imports it (importHold), or null. */
function entryCallHeld(idx: ReachIndex, entry: EntryPoint, file: RelPath): { why: string; lowers: boolean } | null {
  const fn = FRAMEWORK_ENTRY.get(entry)?.entryFunction;
  if (fn === undefined || entryCallTargets(idx, entry) === null) return null;
  return idx.entryCallsHeld?.get(`${entry.file}\0${fn}`)?.get(file) ?? null;
}

/**
 * Why a file the entry function `fn` imports (where `read` says: readRuntimes) is not reached through that import, or
 * null when it is. It is reached only when the import's whole path is read as letting it run on a runtime the app
 * uses: a runtime that always runs (not in `needEntry`) reaches it with every test and exit on the way read (a literal
 * runtime test, another environment variable, a constant read as true), or a `needEntry` runtime does, in a project
 * that shows an entry on it. Otherwise the file stays as a scan that reads nothing of `fn` leaves it (unknown), with
 * why. `lowers` says whether a test read as fixed off or as touching the runtime holds it (setupHold): a call tied to
 * a setup in the file is then held with it; a test the scan does not read holds nothing more than the file.
 */
function importHold(idx: ReachIndex, root: RelPath, fn: string, runtimes: KbEntryRuntimes, read: RuntimeRead): { why: string; lowers: boolean } | null {
  const needs = new Map(runtimes.needEntry.map((n) => [n.value, n]));
  const state = (v: string): RuntimeState => read.states.get(v) ?? "in";
  if (runtimes.values.some((v) => state(v) === "in" && (!needs.has(v) || hasRuntimeEntry(idx, root, needs.get(v) as KbRuntimeEntry) === true))) return null;
  const held = setupHold(idx, root, fn, runtimes, read, "imports it");
  if (held !== null) return { why: held, lowers: true };
  // Every runtime that always runs is ruled out, and a needEntry runtime reaches it whose entry is not read: neither.
  const always = runtimes.values.filter((v) => !needs.has(v));
  const open = runtimes.values.find((v) => needs.has(v) && state(v) === "in" && hasRuntimeEntry(idx, root, needs.get(v) as KbRuntimeEntry) === null);
  if (open !== undefined && always.every((v) => state(v) === "out")) {
    const by = read.outBy.get(always[0] as string);
    const test = by === undefined ? "" : ` (${by.text}, ${by.at.file}:${by.at.startLine})`;
    const why = runtimeEntryRead(idx, root, needs.get(open) as KbRuntimeEntry).unread;
    return { why: `${fn} imports it only when process.env.${runtimes.env} is "${open}"${test}, and whether this app runs anything on that runtime is not read${why === null ? "" : ` (${why})`}`, lowers: false };
  }
  // Held only by a test not read as letting it run: the first such test on a runtime that always runs.
  const v = runtimes.values.find((x) => !needs.has(x) && state(x) !== "out") ?? runtimes.values.find((x) => state(x) !== "out");
  const u = v === undefined ? undefined : read.unread.get(v);
  return { why: `${fn} imports it under a test the scan does not read${u === undefined ? "" : ` (${u.text}, ${u.at.file}:${u.at.startLine})`}`, lowers: false };
}

/**
 * Why code that the entry function `fn` runs where `read` says (readRuntimes) may never run, or null when nothing
 * read says so (`does`: "imports it" for a file it imports, "runs this setup" for a setup in its body). Only a test
 * read as touching the runtime holds: a runtime that always runs (Node.js) ruled out by the runtime, or reaching the
 * code only under a test that reads the runtime in a way the scan does not decide (it may be the Edge branch), while
 * a `needEntry` runtime may reach it and the project at `root` shows no entry on one; or a path ruled out whatever
 * the runtime (`read.off`: a test fixed off in code, an exit on every runtime). A path under a test not traced to the
 * runtime (a member, a call, a parameter, an unbound name) holds nothing, nor does one that reaches Node.js under a
 * further runtime test once every `needEntry` runtime is ruled out.
 */
function setupHold(idx: ReachIndex, root: RelPath, fn: string, runtimes: KbEntryRuntimes, read: RuntimeRead, does: string): string | null {
  if (read.off !== null) return `${fn} ${does} only under a test fixed off in code (${read.off.text}, ${read.off.at.file}:${read.off.at.startLine}), so its settings appear switched off`;
  const needs = new Map(runtimes.needEntry.map((n) => [n.value, n]));
  const state = (v: string): RuntimeState => read.states.get(v) ?? "in";
  const always = runtimes.values.filter((v) => !needs.has(v));
  const needed = runtimes.values.filter((v) => needs.has(v));
  if (always.some((v) => state(v) === "in" || state(v) === "unread")) return null;
  if (always.some((v) => state(v) === "runtime") && needed.every((v) => state(v) === "out")) return null;
  const possible = needed.filter((v) => state(v) !== "out");
  if (possible.some((v) => hasRuntimeEntry(idx, root, needs.get(v) as KbRuntimeEntry) !== false)) return null;
  const quoted = (vs: readonly string[]): string => vs.map((v) => `"${v}"`).join(" or ");
  const undecided = always.filter((v) => state(v) === "runtime");
  if (undecided.length > 0) {
    const u = read.runtime.get(undecided[0] as string);
    const where = u === undefined ? "" : ` (${u.text}, ${u.at.file}:${u.at.startLine})`;
    return `${fn} ${does} under a test the scan does not read as process.env.${runtimes.env} being ${quoted(undecided)}${where}, and nothing in this project was found to run on ${quoted(possible)}`;
  }
  const by = read.outBy.get(always[0] as string);
  const test = by === undefined ? "" : ` (${by.text}, ${by.at.file}:${by.at.startLine})`;
  return possible.length === 0
    ? `${fn} ${does} only under a test that no runtime passes${test}`
    : `${fn} ${does} only when process.env.${runtimes.env} is ${quoted(possible)}${test}, and nothing in this project was found to run on that runtime`;
}

/** The values the browser gives the runtime variable (`process.env.<env>` empty or not set): never a server runtime. */
const BROWSER_VALUES: readonly string[] = ["", "\u0000unset"];
const UNSET = "\u0000unset";
/** The value read as not known: a test that the runtime decides stays open, so what is out under it is out by code alone. */
const OPEN = "\u0000open";

/**
 * Why a setup whose own path in its file (`read`, from the top of the file: readRuntimes) runs only on `needEntry`
 * runtimes is held, or null: Node.js and the browser (the variable empty or not set) are ruled out by a test that reads
 * the runtime, a `needEntry` runtime is not, and none of the projects at `roots` (every project of the target:
 * targetProjects) shows an entry on one, or may show one where that is not read.
 */
function edgeOnlyHold(idx: ReachIndex, roots: readonly RelPath[], runtimes: KbEntryRuntimes, read: RuntimeRead): string | null {
  if (read.off !== null) return null;
  const needs = new Map(runtimes.needEntry.map((n) => [n.value, n]));
  const state = (v: string): RuntimeState => read.states.get(v) ?? "in";
  const ruledOut = [...runtimes.values.filter((v) => !needs.has(v)), ...BROWSER_VALUES];
  if (!ruledOut.every((v) => state(v) === "out")) return null;
  const possible = runtimes.values.filter((v) => needs.has(v) && state(v) !== "out");
  if (possible.length === 0 || possible.some((v) => roots.some((root) => hasRuntimeEntry(idx, root, needs.get(v) as KbRuntimeEntry) !== false))) return null;
  const by = read.outBy.get(ruledOut[0] as string);
  const where = by === undefined ? "" : ` (${by.text}, ${by.at.file}:${by.at.startLine})`;
  return `this setup runs only when process.env.${runtimes.env} is ${possible.map((v) => `"${v}"`).join(" or ")}${where}, and nothing in this project was found to run on that runtime`;
}

/**
 * `process.env.<env>` or `process.env["<env>"]` (also through TypeScript wrappers and parentheses).
 */
function isEnvRead(node: BabelNode, env: string): boolean {
  const key = (n: BabelNode): string | null => {
    if (n.type !== "MemberExpression" && n.type !== "OptionalMemberExpression") return null;
    if (n.computed) return staticString(n.property as BabelNode);
    return n.property.type === "Identifier" ? n.property.name : null;
  };
  const n = unwrap(node);
  if (key(n) !== env) return false;
  const obj = unwrap((n as { object: BabelNode }).object);
  if (key(obj) !== "env") return false;
  const base = unwrap((obj as { object: BabelNode }).object);
  return base.type === "Identifier" && base.name === "process";
}

/**
 * How code on a path runs under one runtime value: never ("out"); whenever the path's tests let it, every test read
 * ("in": decided, or reading only other environment variables); under a test that reads the runtime in a way not
 * decided ("runtime"); or under a test not traced to the runtime at all ("unread").
 */
type RuntimeState = "out" | "in" | "runtime" | "unread";

/** A test or exit on a path, for a reason: its text and where it is written. */
interface PathPart {
  text: string;
  at: SourceLocation;
}

/**
 * Per runtime value, how a node runs (readRuntimes): its state, the first part not read as letting it run (`unread`:
 * a runtime or unread one), the first that reads the runtime without deciding it (`runtime`), and the part that rules
 * it out (`outBy`); `off` is the part that rules it out whatever the runtime (a test fixed off in code), or null.
 */
interface RuntimeRead {
  states: ReadonlyMap<string, RuntimeState>;
  unread: ReadonlyMap<string, PathPart>;
  runtime: ReadonlyMap<string, PathPart>;
  outBy: ReadonlyMap<string, PathPart>;
  off: PathPart | null;
}

/** The names of a file as the resolver scopes them (resolve/scope.ts): the binding visible at a node, and the names assigned again. */
export interface NameScope {
  lookup(name: string, from: BabelNode): Binding | null;
  reassigned: ReadonlySet<string>;
}

/**
 * A test read under one runtime value: true or false where it is decided (by the runtime compared with a literal, or by
 * constants); "free" where it is open but reads only other environment variables and constants; "runtime" where it
 * reads the runtime in a way not decided (through a name bound from it, a call of a function of the file that reads it,
 * `typeof`, a comparison with something not read); "unread" where it reads something the scan does not trace (a
 * member, a call, a parameter, an unbound name).
 */
type TestValue = boolean | "free" | "runtime" | "unread";

/** What reading a test needs: the variable, the value it is read under (OPEN: not known), and the file's names and constants. */
interface TestScope {
  env: string;
  value: string;
  names: NameScope | null;
  fold: ConditionFold | null;
}

/** A value read in a test: a literal (`rt`: computed from the runtime's value), or open as a TestValue's open kinds are. */
type ReadValue = { k: "lit"; v: string | number | boolean | null | undefined; rt: boolean } | { k: "free" } | { k: "runtime" } | { k: "unread" };

const FREE: ReadValue = { k: "free" };
const RUNTIME: ReadValue = { k: "runtime" };
const UNREAD: ReadValue = { k: "unread" };
const lit = (v: string | number | boolean | null | undefined, rt = false): ReadValue => ({ k: "lit", v, rt });

/** The open kind of a value computed from `parts` that is not known: "runtime" where one reads the runtime, else "unread" where one is not read, else "free". */
function openOf(parts: readonly ReadValue[]): ReadValue {
  if (parts.some((p) => p.k === "runtime" || (p.k === "lit" && p.rt))) return RUNTIME;
  return parts.some((p) => p.k === "unread") ? UNREAD : FREE;
}

/** The open kind of a test from the parts that are not decided (TestValue). */
function openTest(parts: readonly TestValue[]): TestValue {
  if (parts.includes("runtime")) return "runtime";
  return parts.includes("unread") ? "unread" : "free";
}

const asTest = (v: ReadValue): TestValue => (v.k === "lit" ? Boolean(v.v) : v.k);

const NO_VALUE = Symbol("no value");

/** A binary operator over two literals, as JavaScript computes it; NO_VALUE for one not computed here. */
function binaryOf(op: string, a: unknown, b: unknown): string | number | boolean | null | undefined | typeof NO_VALUE {
  const x = a as never;
  const y = b as never;
  switch (op) {
    case "===":
      return a === b;
    case "!==":
      return a !== b;
    case "==":
      // Loose equality, as the code read writes it.
      return a == b;
    case "!=":
      // Loose equality, as the code read writes it.
      return a != b;
    case "<":
      return x < y;
    case "<=":
      return x <= y;
    case ">":
      return x > y;
    case ">=":
      return x >= y;
    case "+":
      return typeof a === "string" || typeof b === "string" ? `${String(a)}${String(b)}` : (x as number) + (y as number);
    case "-":
      return (x as number) - (y as number);
    case "*":
      return (x as number) * (y as number);
    default:
      return NO_VALUE;
  }
}

/**
 * The constant the file's constants fold `node` to (conditionFolder), or null. Strict: a member of an object or an
 * array folds only where its file shows every use of it (nothing writes it, passes it out or exports it).
 */
function folded(node: BabelNode, s: TestScope): ReadValue | null {
  const f = s.fold?.(node, { strict: true }) ?? null;
  return f === null ? null : lit(f.value);
}

/**
 * A value read under the scope's runtime value: literals, the runtime variable (its value, or open under OPEN),
 * another environment variable (free), a name by the binding visible where it is written (readName), a member or
 * call the file's constants fold, and operators over those. Anything else is open: "runtime" where it reads the
 * runtime (touchesRuntime), else "unread".
 */
function readValue(node: BabelNode, s: TestScope, depth = 0): ReadValue {
  if (depth > 16) return UNREAD;
  const n = unwrap(node);
  const sub = (x: BabelNode): ReadValue => readValue(x, s, depth + 1);
  switch (n.type) {
    case "StringLiteral":
    case "NumericLiteral":
    case "BooleanLiteral":
      return lit(n.value);
    case "NullLiteral":
      return lit(null);
    case "TemplateLiteral": {
      const parts = n.expressions.map((e) => sub(e as BabelNode));
      if (!parts.every((p) => p.k === "lit")) return openOf(parts);
      let text = n.quasis[0]?.value.cooked ?? "";
      parts.forEach((p, i) => (text += `${String(p.k === "lit" ? p.v : "")}${n.quasis[i + 1]?.value.cooked ?? ""}`));
      return lit(text, parts.some((p) => p.k === "lit" && p.rt));
    }
    case "Identifier":
      return readName(n, s, depth);
    case "MemberExpression":
    case "OptionalMemberExpression": {
      if (isEnvRead(n, s.env)) return s.value === OPEN ? RUNTIME : lit(s.value === UNSET ? undefined : s.value, true);
      if (envRead(n) !== null) return FREE;
      return folded(n, s) ?? (touchesRuntime(n, s) ? RUNTIME : UNREAD);
    }
    case "UnaryExpression": {
      if (n.operator === "delete") return UNREAD;
      const a = sub(n.argument as BabelNode);
      if (a.k !== "lit") return a;
      const v = a.v;
      if (n.operator === "!") return lit(!v, a.rt);
      if (n.operator === "typeof") return lit(v === null ? "object" : typeof v, a.rt);
      if (n.operator === "void") return lit(undefined, a.rt);
      if (n.operator === "-") return lit(-(v as number), a.rt);
      if (n.operator === "+") return lit(Number(v), a.rt);
      return openOf([a]);
    }
    case "BinaryExpression": {
      const l = sub(n.left as BabelNode);
      const r = sub(n.right as BabelNode);
      if (l.k === "lit" && r.k === "lit") {
        const v = binaryOf(n.operator, l.v, r.v);
        if (v !== NO_VALUE) return lit(v, l.rt || r.rt);
      }
      return openOf([l, r]);
    }
    case "LogicalExpression": {
      const l = sub(n.left as BabelNode);
      if (l.k !== "lit") return openOf([l, sub(n.right as BabelNode)]);
      const takeLeft = n.operator === "&&" ? !l.v : n.operator === "||" ? Boolean(l.v) : l.v !== null && l.v !== undefined;
      if (takeLeft) return l;
      // The right side's value, still computed from the runtime where the left side was.
      const r = sub(n.right as BabelNode);
      return r.k === "lit" ? lit(r.v, r.rt || l.rt) : l.rt ? openOf([l, r]) : r;
    }
    case "ConditionalExpression": {
      const t = sub(n.test as BabelNode);
      if (t.k !== "lit") return openOf([t, sub(n.consequent as BabelNode), sub(n.alternate as BabelNode)]);
      const v = sub((t.v ? n.consequent : n.alternate) as BabelNode);
      return v.k === "lit" ? lit(v.v, v.rt || t.rt) : t.rt ? openOf([t, v]) : v;
    }
    case "CallExpression": {
      // `Boolean(x)`, the global: the truth of x.
      const callee = n.callee as BabelNode;
      if (callee.type === "Identifier" && callee.name === "Boolean" && n.arguments.length === 1 && s.names !== null && s.names.lookup("Boolean", callee) === null) {
        const v = sub(n.arguments[0] as BabelNode);
        return v.k === "lit" ? lit(Boolean(v.v), v.rt) : v;
      }
      return touchesRuntime(n, s) ? RUNTIME : UNREAD;
    }
    default:
      return touchesRuntime(n, s) ? RUNTIME : UNREAD;
  }
}

/**
 * A name read by the binding visible where it is written (the resolver's scope): `undefined` unbound; a `const`, or a
 * `let` the file never assigns again, as its initialiser reads (a value computed from the runtime is only "runtime":
 * a name bound from it touches it, never decides it); a name destructured from `process.env` as that variable; an
 * import as the file's constants fold it. Any other binding (a `var`, which may be read before it is set, a parameter,
 * a function, a class) or an unbound name is "runtime" where it is bound from the runtime, else "unread".
 */
function readName(id: Extract<BabelNode, { type: "Identifier" }>, s: TestScope, depth: number): ReadValue {
  const b = s.names?.lookup(id.name, id) ?? null;
  if (b === null) return id.name === "undefined" ? lit(undefined) : UNREAD;
  if (b.kind === "import") return folded(id, s) ?? UNREAD;
  if (b.kind !== "var") return UNREAD;
  const env = b.init === null ? null : envObject(b.init);
  const step = b.steps[0];
  if (env !== null && b.steps.length === 1 && step !== undefined && "key" in step) {
    if (env === "process.env" && step.key === s.env) return RUNTIME;
    return b.defaultValue === null ? FREE : openOf([FREE, readValue(b.defaultValue, s, depth + 1)]);
  }
  if (b.init === null || b.steps.length > 0 || b.declKind === "var" || (b.declKind !== "const" && s.names?.reassigned.has(b.name) === true)) {
    return bindingTouches(b, s, new Set()) ? RUNTIME : UNREAD;
  }
  const v = readValue(b.init, s, depth + 1);
  return v.k === "lit" && v.rt ? RUNTIME : v;
}

/** Whether a node reads the runtime variable (not in a function inside it): directly, or through a name bound from it (bindingTouches). */
function touchesRuntime(node: BabelNode, s: TestScope, seen: Set<BabelNode> = new Set()): boolean {
  let hit = false;
  walk(node, (n, ancestors) => {
    if (hit) return false;
    if (n !== node && isFunctionNode(n)) return false;
    if (isEnvRead(n, s.env)) hit = true;
    else if (n.type === "Identifier" && s.names !== null) {
      const parent = ancestors[ancestors.length - 1];
      const key = parent !== undefined && (((parent.type === "MemberExpression" || parent.type === "OptionalMemberExpression") && parent.property === n && !parent.computed) || (parent.type === "ObjectProperty" && parent.key === n && !parent.computed));
      const b = key ? null : s.names.lookup(n.name, n);
      if (b !== null && bindingTouches(b, s, seen)) hit = true;
    }
    return hit ? false : undefined;
  });
  return hit;
}

/**
 * Whether a binding is bound from the runtime variable: a variable whose initialiser reads it (or a function written
 * there whose body does), a name destructured from `process.env` as it, a function declared in the file whose body
 * reads it. An import, a parameter or anything else is not traced.
 */
function bindingTouches(b: Binding, s: TestScope, seen: Set<BabelNode>): boolean {
  if (seen.has(b.node)) return false;
  seen.add(b.node);
  const body = (fn: BabelNode): boolean => touchesRuntime((fn as { body: BabelNode }).body, s, seen);
  if (b.kind === "function") return body(b.node);
  if (b.kind !== "var" || b.init === null) return false;
  const step = b.steps[0];
  if (envObject(b.init) === "process.env" && step !== undefined && "key" in step) return step.key === s.env;
  const init = unwrap(b.init);
  return isFunctionNode(init) ? body(init) : touchesRuntime(b.init, s, seen);
}

/**
 * A test's truth under the scope's value (TestValue): `!`, `&&`, `||`, `??` and a ternary as far as their parts decide
 * it (a part that decides the whole decides it whatever the others are), and any other expression as readValue reads it.
 */
function readTruth(node: BabelNode, s: TestScope, depth = 0): TestValue {
  if (depth > 16) return "unread";
  const n = unwrap(node);
  if (n.type === "UnaryExpression" && n.operator === "!") {
    const v = readTruth(n.argument as BabelNode, s, depth + 1);
    return typeof v === "boolean" ? !v : v;
  }
  if (n.type === "LogicalExpression" && (n.operator === "&&" || n.operator === "||")) {
    const decisive = n.operator === "||";
    const a = readTruth(n.left as BabelNode, s, depth + 1);
    if (a === decisive) return decisive;
    const b = readTruth(n.right as BabelNode, s, depth + 1);
    if (a === !decisive || b === decisive) return b === decisive ? decisive : b;
    // The left part is open: the whole is the right part's truth where that does not decide it the left part's way.
    return b === !decisive ? a : openTest([a, b]);
  }
  if (n.type === "ConditionalExpression") {
    const t = readTruth(n.test as BabelNode, s, depth + 1);
    if (typeof t === "boolean") return readTruth((t ? n.consequent : n.alternate) as BabelNode, s, depth + 1);
    const c = readTruth(n.consequent as BabelNode, s, depth + 1);
    const a = readTruth(n.alternate as BabelNode, s, depth + 1);
    if (typeof c === "boolean" && c === a) return c;
    return openTest([t, c, a].filter((x) => typeof x !== "boolean"));
  }
  return asTest(readValue(n, s, depth + 1));
}

const LOOP_TYPES: ReadonlySet<string> = new Set(["ForStatement", "ForInStatement", "ForOfStatement", "WhileStatement", "DoWhileStatement"]);

/**
 * Whether a statement holds a way out of the statement list it is written in: a return or throw (not in a function
 * inside it), a labelled break or continue, or an unlabelled one not inside a loop or switch of its own.
 */
function holdsExit(stmt: BabelNode): boolean {
  let found = false;
  walk(stmt, (n, ancestors) => {
    if (found) return false;
    if (n !== stmt && (isFunctionNode(n) || n.type === "ClassDeclaration" || n.type === "ClassExpression")) return false;
    if (n.type === "ReturnStatement" || n.type === "ThrowStatement") found = true;
    // The walk starts at `stmt`, so the ancestors are `stmt` and what lies inside it.
    else if ((n.type === "BreakStatement" || n.type === "ContinueStatement") && (n.label != null || !ancestors.some((a) => LOOP_TYPES.has(a.type) || a.type === "SwitchStatement"))) found = true;
    return found ? false : undefined;
  });
  return found;
}

/**
 * Whether a statement written before a node leaves the list they are in (so the node does not run) under the scope's
 * value: a return, throw, break or continue does; an if as its branches do under its test; a block as its statements
 * do; a switch per case (switchExits); any other statement holding an exit (a loop, a try, a label) is not read:
 * "runtime" where it reads the runtime, else "unread".
 */
function exitsUnder(stmt: BabelNode, s: TestScope): TestValue {
  switch (stmt.type) {
    case "ReturnStatement":
    case "ThrowStatement":
    case "BreakStatement":
    case "ContinueStatement":
      return true;
    case "BlockStatement":
      return exitsOfList(stmt.body as BabelNode[], s);
    case "IfStatement": {
      const t = readTruth(stmt.test as BabelNode, s);
      const c = exitsUnder(stmt.consequent as BabelNode, s);
      const a = stmt.alternate == null ? false : exitsUnder(stmt.alternate as BabelNode, s);
      if (t === true) return c;
      if (t === false) return a;
      if (typeof c === "boolean" && c === a) return c;
      return openTest([t, c, a].filter((x) => typeof x !== "boolean"));
    }
    case "SwitchStatement":
      return switchExits(stmt as SwitchNode, s);
    default:
      if (!holdsExit(stmt)) return false;
      return touchesRuntime(stmt, s) ? "runtime" : "unread";
  }
}

/** Whether a list of statements leaves (exitsUnder): it does when one of them does, whatever the ones before it do. */
function exitsOfList(list: readonly BabelNode[], s: TestScope): TestValue {
  const open: TestValue[] = [];
  for (const x of list) {
    const e = exitsUnder(x, s);
    if (e === true) return true;
    if (e !== false) open.push(e);
  }
  return open.length === 0 ? false : openTest(open);
}

type SwitchNode = BabelNode & { discriminant: BabelNode; cases: (BabelNode & { test?: BabelNode | null; consequent: BabelNode[] })[] };

/**
 * Where a switch jumps under the scope's value: the indexes of the cases it may jump to (-1: past the switch, when no
 * case matches and there is no default), and whether that choice is settled (`unsure` false: one target) or rests on
 * cases not decided (their open kind). A case matches where the discriminant and its test read as equal literals
 * (readValue); under `switch (true)` each case test is read as a test.
 */
function switchJump(sw: SwitchNode, s: TestScope): { targets: number[]; unsure: TestValue } {
  const cases = sw.cases;
  const disc = unwrap(sw.discriminant);
  const onTrue = disc.type === "BooleanLiteral" && disc.value;
  const d = onTrue ? lit(true) : readValue(disc, s);
  const matches = (test: BabelNode): TestValue => {
    if (onTrue) return readTruth(test, s);
    const t = readValue(test, s);
    return d.k === "lit" && t.k === "lit" ? d.v === t.v : asTest(openOf([d, t]));
  };
  const targets: number[] = [];
  const open: TestValue[] = [];
  let settled = false;
  for (let j = 0; j < cases.length && !settled; j++) {
    const test = (cases[j] as (typeof cases)[number]).test;
    if (test == null) continue;
    const m = matches(test);
    if (m === false) continue;
    targets.push(j);
    if (m === true) settled = true;
    else open.push(m);
  }
  if (!settled) targets.push(cases.findIndex((c) => c.test == null));
  return { targets, unsure: open.length === 0 ? false : openTest(open) };
}

/**
 * Whether the statements of `kase` run under the scope's value: when the switch jumps to it or to a case before it
 * that falls through to it (switchJump).
 */
function caseRuns(sw: SwitchNode, kase: BabelNode, s: TestScope): TestValue {
  const cases = sw.cases;
  const here = cases.indexOf(kase as (typeof cases)[number]);
  const leads = new Set<number>();
  for (let j = here; j >= 0; j--) {
    const last = (cases[j] as (typeof cases)[number]).consequent.at(-1);
    if (j < here && last !== undefined && EXITS.has(last.type)) break;
    leads.add(j);
  }
  const { targets, unsure } = switchJump(sw, s);
  const hits = targets.filter((t) => leads.has(t)).length;
  if (hits === 0) return false;
  if (hits === targets.length) return true;
  return unsure === false ? "free" : unsure;
}

/** Whether `stmt` holds an unlabelled `break` that leaves the switch it is written in (not one of a loop or switch inside it). */
function holdsSwitchBreak(stmt: BabelNode): boolean {
  let found = false;
  walk(stmt, (n, ancestors) => {
    if (found) return false;
    if (n !== stmt && (isFunctionNode(n) || n.type === "ClassDeclaration" || n.type === "ClassExpression")) return false;
    if (n.type === "BreakStatement" && n.label == null && !ancestors.some((a) => LOOP_TYPES.has(a.type) || a.type === "SwitchStatement")) found = true;
    return found ? false : undefined;
  });
  return found;
}

/**
 * Whether a switch written before a node leaves the list they are in, under the scope's value: read per case it may
 * jump to (switchJump), from that case through the ones it falls into: an unlabelled `break` there ends the switch (no
 * exit); a statement that leaves (exitsUnder) leaves. A `break` under a further test inside a case is not read
 * ("runtime" in a switch that reads the runtime, else "unread"). Cases that differ while the jump is not settled give
 * the jump's open kind.
 */
function switchExits(sw: SwitchNode, s: TestScope): TestValue {
  const fromCase = (t: number): TestValue => {
    if (t < 0) return false;
    const open: TestValue[] = [];
    for (let j = t; j < sw.cases.length; j++) {
      for (const stmt of (sw.cases[j] as SwitchNode["cases"][number]).consequent) {
        if (stmt.type === "BreakStatement" && stmt.label == null) return open.length === 0 ? false : openTest(open);
        if (holdsSwitchBreak(stmt)) return touchesRuntime(sw.discriminant, s) || touchesRuntime(stmt, s) ? "runtime" : "unread";
        const e = exitsUnder(stmt, s);
        if (e === true) return true;
        if (e !== false) open.push(e);
      }
    }
    return open.length === 0 ? false : openTest(open);
  };
  const { targets, unsure } = switchJump(sw, s);
  const each = targets.map(fromCase);
  const first = each[0] ?? false;
  if (typeof first === "boolean" && each.every((e) => e === first)) return first;
  return openTest([...(unsure === false ? [] : [unsure]), ...each.filter((e) => typeof e !== "boolean")]);
}

/**
 * Per value of `process.env.<env>` (of `values`), how `node`, written in `fn` (an entry function, or the whole file's
 * program) in `ast`, runs (RuntimeRead), read over every function from `fn` down to it. A value is "out" where an
 * enclosing if or else branch, ternary branch, `&&`/`||`/`??` right side, loop body or switch case, or a statement
 * before it that leaves, rules it out; else "runtime" or "unread" where one of them (or a catch clause, a loop over a
 * list, a logical assignment) is open in that way; else "in". The same path read under OPEN gives `off`.
 */
function readRuntimes(ast: BabelFile, file: RelPath, fn: BabelNode, node: BabelNode, env: string, values: readonly string[], names: NameScope | null, fold: ConditionFold | null): RuntimeRead {
  const ancestors = pathTo(ast as unknown as BabelNode, node);
  const chain = ancestors === null ? [node] : [...ancestors, node];
  const from = Math.max(0, chain.indexOf(fn));
  const states = new Map<string, RuntimeState>();
  const unread = new Map<string, PathPart>();
  const runtime = new Map<string, PathPart>();
  const outBy = new Map<string, PathPart>();
  const partOf = (n: BabelNode): PathPart => ({ text: textOf(ast, n), at: locOf(file, n) });
  let off: PathPart | null = null;
  for (const value of [...values, OPEN]) {
    const s: TestScope = { env, value, names, fold };
    let out: BabelNode | null = null;
    let firstOpen: BabelNode | null = null;
    let firstRuntime: BabelNode | null = null;
    // Records a part's value: it rules the value out when it is `outWhen`; the first open part of each kind is kept.
    const part = (v: TestValue, at: BabelNode, outWhen: boolean): void => {
      if (v === outWhen) out = at;
      else if (v === "runtime" || v === "unread") {
        firstOpen ??= at;
        if (v === "runtime") firstRuntime ??= at;
      }
    };
    for (let i = from; i < chain.length - 1 && out === null; i++) {
      const a = chain[i] as BabelNode;
      const child = chain[i + 1] as BabelNode;
      const stmts = statementList(a);
      // A function declaration is hoisted: it may be called before any statement above it.
      if (stmts !== null && child.type !== "FunctionDeclaration") {
        const at = stmts.indexOf(child);
        for (let k = 0; k < at && out === null; k++) {
          const stmt = stmts[k] as BabelNode;
          part(exitsUnder(stmt, s), stmt.type === "IfStatement" ? (stmt.test as BabelNode) : stmt, true);
        }
      }
      if (out !== null) break;
      if (a.type === "IfStatement" || a.type === "ConditionalExpression") {
        if (child === a.consequent) part(readTruth(a.test as BabelNode, s), a.test as BabelNode, false);
        else if (child === a.alternate) part(readTruth(a.test as BabelNode, s), a.test as BabelNode, true);
      } else if (a.type === "LogicalExpression" && child === a.right) {
        const left = a.left as BabelNode;
        if (a.operator === "&&") part(readTruth(left, s), left, false);
        else if (a.operator === "||") part(readTruth(left, s), left, true);
        else {
          // `??`: the right side runs only where the left is null or undefined.
          const v = readValue(left, s);
          part(v.k === "lit" ? v.v === null || v.v === undefined : v.k, left, false);
        }
      } else if (a.type === "AssignmentExpression" && child === a.right && (a.operator === "&&=" || a.operator === "||=" || a.operator === "??=")) {
        part("unread", a.left as BabelNode, true);
      } else if ((a.type === "WhileStatement" || a.type === "ForStatement") && child === a.body && a.test != null) {
        part(readTruth(a.test as BabelNode, s), a.test as BabelNode, false);
      } else if ((a.type === "ForOfStatement" || a.type === "ForInStatement") && child === a.body) {
        part(touchesRuntime(a.right as BabelNode, s) ? "runtime" : "unread", a.right as BabelNode, true);
      } else if (a.type === "CatchClause" && child === a.body) {
        part("unread", a, true);
      } else if (a.type === "SwitchCase" && (a.consequent as BabelNode[]).includes(child)) {
        const sw = chain[i - 1] as BabelNode | undefined;
        if (sw?.type === "SwitchStatement") part(caseRuns(sw as SwitchNode, a, s), (a.test as BabelNode | null) ?? (sw.discriminant as BabelNode), false);
      }
    }
    if (value === OPEN) {
      off = out === null ? null : partOf(out);
      continue;
    }
    states.set(value, out !== null ? "out" : firstRuntime !== null ? "runtime" : firstOpen !== null ? "unread" : "in");
    if (out !== null) outBy.set(value, partOf(out));
    else {
      if (firstOpen !== null) unread.set(value, partOf(firstOpen));
      if (firstRuntime !== null) runtime.set(value, partOf(firstRuntime));
    }
  }
  return { states, unread, runtime, outBy, off };
}

/** runtimeEntryRead's answer: shown (true), not shown (false) or not read (null), and why it is not read. */
interface RuntimeEntryRead {
  shown: boolean | null;
  /** For a result not read: the first file the scan could not read for it, and how. */
  unread: string | null;
}

/** Whether the project at `root` shows an entry on the runtime `need` names: true, false, or null when that is not read (runtimeEntryRead). */
function hasRuntimeEntry(idx: ReachIndex, root: RelPath, need: KbRuntimeEntry): boolean | null {
  return runtimeEntryRead(idx, root, need).shown;
}

/**
 * Whether the project at `root` shows an entry on the runtime `need` names. A file of `need.files` is on it by its own
 * runtime as the framework reads it, its exported `runtime`, else the `runtime` of its exported `config`: absent or one
 * of `need.runtimeExports`, on it; one of `need.leaveWith.runtimes`, off it where the project meets
 * `leaveWith.honoured`, on it where it meets `leaveWith.ignored`, not read otherwise; any other value, a value not
 * written as a literal there, or a file that did not parse, not read. Any other project source file shows it by
 * exporting `runtime`, or a `config` object with `runtime`, set to one of `need.runtimeExports`. A value written
 * elsewhere, a test-like file, or a file of a project nested below `root` shows nothing. One file on it decides (true);
 * else one not read leaves the answer not read (null); else false.
 */
function runtimeEntryRead(idx: ReachIndex, root: RelPath, need: KbRuntimeEntry): RuntimeEntryRead {
  const key = `${root}\0${need.value}`;
  const cached = idx.runtimeEntries?.get(key);
  if (cached !== undefined) return cached;
  const nested = packageDirs(idx).filter((d) => d !== root && relativeTo(root, d) !== null);
  const globs = need.files.map(globToRegExp);
  const wanted = new Set(need.runtimeExports);
  const leave = need.leaveWith;
  const meets = (conds: readonly FileCondition[] | undefined): boolean | null => (conds === undefined || conds.length === 0 ? false : (PROJECT_CONDITIONS.get(idx.files)?.get(root)?.(conds) ?? null));
  let found = false;
  let unread: string | null = null;
  for (const f of filesUnder(idx.sources, root)) {
    const rel = relativeTo(root, f.path);
    if (rel === null || idx.testLike?.(f.path) === true || nested.some((d) => f.path.startsWith(`${d}/`))) continue;
    const entryFile = globs.some((g) => g.test(rel));
    if (!entryFile) {
      const text = jsOf(idx, f);
      if (text === null || !/\bruntime\b/.test(text) || !need.runtimeExports.some((v) => text.includes(v))) continue;
    }
    const facts = idx.factsOf?.(f.path) ?? null;
    const exported = facts === null ? null : exportedRuntime(facts);
    if (!entryFile) {
      if (exported !== null && [exported.runtime, exported.config].some((v) => typeof v === "string" && wanted.has(v))) {
        found = true;
        break;
      }
      continue;
    }
    // The framework reads an exported runtime first, then the config's.
    const runtime = exported === null ? "unknown" : exported.runtime !== "absent" ? exported.runtime : exported.config;
    if (runtime === "absent" || wanted.has(runtime)) {
      found = true;
      break;
    }
    if (leave !== undefined && runtime !== "unknown" && leave.runtimes.includes(runtime)) {
      if (meets(leave.honoured) === true) continue;
      if (meets(leave.ignored) === true) {
        found = true;
        break;
      }
      unread ??= `${f.path} sets its runtime to "${runtime}", and whether the app's version honours that is not read`;
    } else unread ??= `${f.path} sets its runtime in a way the scan does not read`;
  }
  const out: RuntimeEntryRead = found ? { shown: true, unread: null } : { shown: unread === null ? false : null, unread };
  idx.runtimeEntries?.set(key, out);
  return out;
}

/**
 * The `runtime` a module exports, from its own syntax: `export const runtime = "<literal>"` (runtime), and
 * the `runtime` property of `export const config = { ... }` (config: "absent" when the module exports no
 * `config`, or an object literal without `runtime`). "unknown" for a value that is not a literal written
 * there (a re-export, a variable, a spread); null when the module could not be parsed. Only `export const` is read,
 * as the framework reads it: an exported `let` or `var` declaration sets nothing, so the default applies.
 */
function exportedRuntime(facts: FileFacts): { runtime: string | "absent" | "unknown"; config: string | "absent" | "unknown" } | null {
  const whole = facts.asts.filter((a) => a.block.origin === "whole-file");
  if (whole.length === 0) return null;
  let runtime: string = "absent";
  let config: string = "absent";
  const literal = (v: BabelNode | null | undefined): string => (v == null ? "unknown" : (staticString(unwrap(v)) ?? "unknown"));
  for (const { ast } of whole) {
    for (const st of ast.program.body) {
      if (st.type !== "ExportNamedDeclaration" || st.exportKind === "type") continue;
      for (const sp of st.specifiers) {
        const name = sp.exported.type === "Identifier" ? sp.exported.name : sp.exported.value;
        if (name === "runtime") runtime = "unknown";
        if (name === "config") config = "unknown";
      }
      if (st.declaration?.type !== "VariableDeclaration" || st.declaration.kind !== "const") continue;
      for (const d of st.declaration.declarations) {
        if (d.id.type !== "Identifier") continue;
        if (d.id.name === "runtime") runtime = literal(d.init as BabelNode | null);
        if (d.id.name !== "config") continue;
        const init = d.init == null ? null : unwrap(d.init as BabelNode);
        if (init?.type !== "ObjectExpression") {
          config = "unknown";
          continue;
        }
        config = "absent";
        for (const p of init.properties) {
          if (p.type === "SpreadElement") config = "unknown";
          else if (p.type === "ObjectProperty" && !p.computed && ((p.key.type === "Identifier" && p.key.name === "runtime") || (p.key.type === "StringLiteral" && p.key.value === "runtime"))) config = literal(p.value as BabelNode);
          else if (p.type === "ObjectMethod" && p.key.type === "Identifier" && p.key.name === "runtime") config = "unknown";
        }
      }
    }
  }
  return { runtime, config };
}

const INDEXES = new WeakMap<readonly WalkedFile[], ReachIndex>();

/**
 * The import edges of one file as its syntax tree gives them (type-only imports and strings that
 * merely look like imports are not edges; `lazy` for a dynamic import or a `require()` inside a
 * function or condition), or null when the file could not be parsed.
 */
export type ImportReader = (file: RelPath) => readonly { source: string; lazy: boolean; requireAt?: SourceLocation | null }[] | null;

/** "static": loads whenever the importer loads. "lazy": only when some code runs, or not confirmed by a syntax tree. */
type EdgeKind = "static" | "lazy";

interface Importer {
  file: RelPath;
  kind: EdgeKind;
}

/**
 * Makes reach read import edges from syntax trees: a specifier found in a file's text counts only
 * when the file's syntax tree imports it; one the tree does not hold (a type-only import, a string)
 * is no edge, and a file that could not be parsed gives "lazy" edges, which reach a file without
 * ever making it "reached".
 */
export function attachImportReader(fs: TargetFs, files: readonly WalkedFile[], reader: ImportReader): void {
  const idx = indexFor(fs, files);
  idx.reader = reader;
  idx.importers.clear();
  idx.confirmed.clear();
}

/** The targets a file's syntax tree imports, with the edge kind (static wins over lazy); null when not parsed. */
function confirmedTargets(idx: ReachIndex, file: RelPath): Map<RelPath, EdgeKind> | null {
  if (idx.confirmed.has(file)) return idx.confirmed.get(file) ?? null;
  const edges = idx.reader?.(file) ?? null;
  let out: Map<RelPath, EdgeKind> | null = null;
  if (edges !== null) {
    out = new Map();
    const esm = new Set<RelPath>();
    const cjs = new Map<RelPath, SourceLocation>();
    for (const e of edges) {
      const target = resolveSpecifier(idx, file, e.source);
      if (target === null) continue;
      if (!e.lazy) out.set(target, "static");
      else if (!out.has(target)) out.set(target, "lazy");
      if (e.lazy) continue;
      if (e.requireAt == null) esm.add(target);
      else if (!cjs.has(target)) cjs.set(target, e.requireAt);
    }
    // An ES import of the same module is hoisted and runs first.
    for (const t of esm) cjs.delete(t);
    if (cjs.size > 0) (idx.requireAt ??= new Map()).set(file, cjs);
  }
  idx.confirmed.set(file, out);
  return out;
}

/** How `importer` loads `target` through `spec` (found in its text), or null when it does not. */
function edgeKind(idx: ReachIndex, importer: WalkedFile | undefined, spec: string, target: RelPath): EdgeKind | null {
  if (idx.reader === undefined || importer === undefined) return "static";
  // A script tag of a markup file is read from the markup, not from a script's syntax tree. Only a
  // script the browser runs at load loads with the page; a `text/plain` script a consent manager runs
  // later, or a `nomodule` one, loads only when some code runs.
  if (MARKUP_KINDS.has(importer.kind) && !isRemote(spec)) {
    const raw = idx.fs.readText(importer.path);
    const tags = raw === null ? [] : scriptTags(raw).filter((t) => t.src === spec);
    if (tags.some((t) => t.runs)) return "static";
    if (tags.length > 0) return "lazy";
  }
  const confirmed = confirmedTargets(idx, importer.path);
  if (confirmed === null) return "lazy";
  return confirmed.get(target) ?? null;
}

function indexFor(fs: TargetFs, files: readonly WalkedFile[]): ReachIndex {
  let idx = INDEXES.get(files);
  if (idx === undefined || idx.fs !== fs) {
    idx = {
      fs,
      files,
      walked: new Set(files.map((f) => f.path)),
      sources: files.filter((f) => SOURCE_KINDS.has(f.kind)),
      js: new Map(),
      specs: new Map(),
      aliases: new Map(),
      importers: new Map(),
      confirmed: new Map(),
      resolved: new Map(),
    };
    INDEXES.set(files, idx);
  }
  return idx;
}

function readJs(idx: ReachIndex, f: WalkedFile): string | null {
  const text = idx.fs.readText(f.path);
  return text === null ? null : scriptText(text, f.kind);
}

function jsOf(idx: ReachIndex, f: WalkedFile): string | null {
  if (!idx.js.has(f.path)) idx.js.set(f.path, readJs(idx, f));
  return idx.js.get(f.path) ?? null;
}

function aliasFor(idx: ReachIndex, dir: RelPath): Alias | null {
  const cached = idx.aliases.get(dir);
  if (cached !== undefined) return cached;
  let found: Alias | null = null;
  for (const name of ["tsconfig.json", "jsconfig.json"]) {
    const file = inDir(dir, name);
    if (!idx.walked.has(file)) continue;
    const json = readJson(idx.fs, file) as TsconfigJson | null;
    const opts = json?.compilerOptions;
    if (opts === undefined && json?.extends === undefined) continue;
    const baseUrl = typeof opts?.baseUrl === "string" ? opts.baseUrl.replace(/^\.\/?/, "").replace(/\/$/, "") : "";
    const own = { baseDir: baseUrl === "" ? dir : inDir(dir, baseUrl), configDir: dir, paths: aliasPaths(opts?.paths), hasBaseUrl: typeof opts?.baseUrl === "string" };
    // `extends` (an app's tsconfig in a monorepo that extends the repository's base config):
    // what this file does not set (`baseUrl`, `paths`) comes from the config it extends, relative to
    // that file's directory, as TypeScript reads it. Only a relative path inside the target is read.
    const inherited = own.hasBaseUrl && opts?.paths !== undefined ? null : extendedAlias(idx, file, json, 0);
    if (inherited === null) found = opts === undefined ? null : own;
    else {
      const hasPaths = opts?.paths !== undefined;
      found = {
        baseDir: own.hasBaseUrl ? own.baseDir : inherited.hasBaseUrl ? inherited.baseDir : hasPaths ? dir : inherited.baseDir,
        // Targets are resolved from the scan root, so a base config above this one can name them.
        configDir: "",
        paths: hasPaths ? own.paths : inherited.paths,
        hasBaseUrl: own.hasBaseUrl || inherited.hasBaseUrl,
      };
    }
    if (found === null) continue;
    break;
  }
  if (found === null && dir !== "") found = aliasFor(idx, dirOf(dir));
  idx.aliases.set(dir, found);
  return found;
}

interface TsconfigJson {
  extends?: unknown;
  compilerOptions?: { baseUrl?: unknown; paths?: Record<string, unknown> };
}

function aliasPaths(raw: Record<string, unknown> | undefined): Alias["paths"] {
  const paths: Alias["paths"] = [];
  for (const pattern of Object.keys(raw ?? {}).sort()) {
    const targets = raw?.[pattern];
    if (!Array.isArray(targets)) continue;
    const star = pattern.indexOf("*");
    paths.push({
      prefix: star < 0 ? pattern : pattern.slice(0, star),
      suffix: star < 0 ? "" : pattern.slice(star + 1),
      targets: targets.filter((t): t is string => typeof t === "string"),
    });
  }
  return paths;
}

/** The alias a tsconfig's `extends` gives (the last of a list wins per field), or null when it extends nothing readable. */
function extendedAlias(idx: ReachIndex, file: RelPath, json: TsconfigJson | null, depth: number): Alias | null {
  if (json === null || depth > 8) return null;
  const list = typeof json.extends === "string" ? [json.extends] : Array.isArray(json.extends) ? json.extends.filter((x): x is string => typeof x === "string") : [];
  let out: Alias | null = null;
  for (const ext of list) {
    if (!ext.startsWith("./") && !ext.startsWith("../")) continue;
    const joined = joinPosix(dirOf(file), ext);
    if (joined === null) continue;
    const target = idx.walked.has(joined) ? joined : idx.walked.has(`${joined}.json`) ? `${joined}.json` : null;
    if (target === null) continue;
    const base = readJson(idx.fs, target) as TsconfigJson | null;
    const opts = base?.compilerOptions;
    const tdir = dirOf(target);
    const baseUrl = typeof opts?.baseUrl === "string" ? opts.baseUrl.replace(/^\.\/?/, "").replace(/\/$/, "") : "";
    const own: Alias = { baseDir: baseUrl === "" ? tdir : inDir(tdir, baseUrl), configDir: "", paths: aliasPaths(opts?.paths), hasBaseUrl: typeof opts?.baseUrl === "string" };
    const up = own.hasBaseUrl && opts?.paths !== undefined ? null : extendedAlias(idx, target, base, depth + 1);
    const merged: Alias =
      up === null
        ? own
        : {
            baseDir: own.hasBaseUrl ? own.baseDir : up.hasBaseUrl ? up.baseDir : opts?.paths !== undefined ? tdir : up.baseDir,
            configDir: "",
            paths: opts?.paths !== undefined ? own.paths : up.paths,
            hasBaseUrl: own.hasBaseUrl || up.hasBaseUrl,
          };
    out =
      out === null
        ? merged
        : {
            baseDir: merged.hasBaseUrl ? merged.baseDir : out.baseDir,
            configDir: "",
            paths: merged.paths.length > 0 ? merged.paths : out.paths,
            hasBaseUrl: merged.hasBaseUrl || out.hasBaseUrl,
          };
  }
  return out;
}

function joinPosix(dir: RelPath, rel: string): RelPath | null {
  const parts = dir === "" ? [] : dir.split("/");
  for (const seg of rel.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      if (parts.length === 0) return null;
      parts.pop();
    } else parts.push(seg);
  }
  return parts.join("/");
}

/**
 * Resolves an import specifier written in `importer` to a file of the target, or null (packages).
 * The answer depends only on the target's files, which do not change during a scan, so it is kept
 * per importer and specifier: importersOf asks the same pair once for every target that shares a
 * stem, which made the scan resolve the same specifier thousands of times on a large tree.
 */
function resolveSpecifier(idx: ReachIndex, importer: RelPath, spec: string): RelPath | null {
  let byImporter = idx.resolved.get(importer);
  if (byImporter === undefined) idx.resolved.set(importer, (byImporter = new Map()));
  let r = byImporter.get(spec);
  if (r === undefined) byImporter.set(spec, (r = resolveSpecifierOnce(idx, importer, spec)));
  return r;
}

function resolveSpecifierOnce(idx: ReachIndex, importer: RelPath, spec: string): RelPath | null {
  if (spec.startsWith(".")) return safeResolve(idx.fs, importer, spec);
  if (spec.startsWith("/")) return safeResolve(idx.fs, importer, `.${spec}`);
  const alias = aliasFor(idx, dirOf(importer));
  if (alias === null) return null;
  const viaBase = (rel: string): RelPath | null => {
    const target = joinPosix(alias.baseDir, rel);
    const fromConfig = target === null ? null : relativeTo(alias.configDir, target);
    return fromConfig === null ? null : safeResolve(idx.fs, inDir(alias.configDir, "tsconfig.json"), `./${fromConfig}`);
  };
  for (const p of alias.paths) {
    if (spec.length < p.prefix.length + p.suffix.length || !spec.startsWith(p.prefix) || !spec.endsWith(p.suffix)) continue;
    const middle = spec.slice(p.prefix.length, spec.length - p.suffix.length);
    for (const t of p.targets) {
      const resolved = viaBase(t.replace("*", middle));
      if (resolved !== null) return resolved;
    }
  }
  return alias.hasBaseUrl ? viaBase(spec) : null;
}

const STRIP_EXT = /\.(?:[cm]?[jt]sx?|vue|svelte|astro)$/;

function stemsOf(file: RelPath): string[] {
  const base = baseOf(file).replace(STRIP_EXT, "");
  const stems = [base];
  if (base === "index") {
    const parent = baseOf(dirOf(file));
    if (parent !== "") stems.push(parent);
  }
  return stems;
}

function lastSegment(spec: string): string {
  return baseOf(spec.replace(/\/+$/, "")).replace(STRIP_EXT, "");
}

function specsOf(idx: ReachIndex, f: WalkedFile, js: string): string[] {
  let specs = idx.specs.get(f.path);
  if (specs === undefined) {
    specs = specifiersIn(js);
    if (MARKUP_KINDS.has(f.kind)) {
      const raw = idx.fs.readText(f.path);
      if (raw !== null) specs = [...new Set([...specs, ...scriptSources(raw).filter((s) => !isRemote(s))])].sort();
    }
    specs = specs.map(detached);
    idx.specs.set(f.path, specs);
  }
  return specs;
}

/**
 * The specifiers of all sources, indexed once by last segment. Looking importers up per target by
 * scanning every source made a scan grow with inits x files; the decision per specifier (its last
 * segment names the target's stem and it resolves to the target) is unchanged.
 */
function segmentIndex(idx: ReachIndex): NonNullable<ReachIndex["bySegment"]> {
  if (idx.bySegment !== undefined) return idx.bySegment;
  const map: NonNullable<ReachIndex["bySegment"]> = new Map();
  // Every source is read once here; its text is not kept (only its specifiers are).
  idx.sources.forEach((f, order) => {
    const js = idx.js.has(f.path) ? (idx.js.get(f.path) ?? null) : readJs(idx, f);
    if (js === null) return;
    for (const spec of specsOf(idx, f, js)) {
      const seg = lastSegment(spec);
      let list = map.get(seg);
      if (list === undefined) map.set(seg, (list = []));
      list.push({ order, file: f.path, spec });
    }
  });
  idx.bySegment = map;
  return map;
}

function importersOf(idx: ReachIndex, target: RelPath): Importer[] {
  const cached = idx.importers.get(target);
  if (cached !== undefined) return cached;
  const index = segmentIndex(idx);
  const found = new Map<RelPath, { order: number; kind: EdgeKind }>();
  for (const stem of stemsOf(target)) {
    for (const { order, file, spec } of index.get(stem) ?? []) {
      if (file === target || found.get(file)?.kind === "static") continue;
      if (resolveSpecifier(idx, file, spec) !== target) continue;
      const kind = edgeKind(idx, idx.sources[order], spec, target);
      if (kind !== null && (kind === "static" || !found.has(file))) found.set(file, { order, kind });
    }
  }
  // In source order, as before.
  const out = [...found.entries()].sort((a, b) => a[1].order - b[1].order).map(([file, v]) => ({ file, kind: v.kind }));
  idx.importers.set(target, out);
  return out;
}

/**
 * Which later calls count as positive evidence for an init. A call in the init's own file counts: it
 * runs when the init runs, and the init's findings are already capped by the init's own reach. A
 * call in another file counts only when one entry reaches both the init's file and the call's file
 * through imports that always load (no dynamic import, no `require()` under a condition, no edge the
 * syntax tree does not confirm): an entry that never loads the init (a demo or docs page, a second
 * page of a multi-page app, a `bin` script) gives that init nothing, and neither does a test or a
 * file nothing imports. A call that does not count is never dropped: the pipeline reports it as its
 * own site, and for the init it stays an untied mention, which can only lower certainty, and only
 * where the call's file may run with the init (mayRunWith).
 */
export interface EvidenceReach {
  /** Whether `file` is the init's own file or one entry reaches both `initFile` and `file` unconditionally. */
  countsFor(initFile: RelPath, file: RelPath): boolean;
  /**
   * Whether code in `file` may run together with the init in `initFile`: the same file; or one entry
   * reaches both (any edge); or either file is reached by no entry (not known). False for a
   * test-like file and for a file whose entries never reach the init's file (a docs page with its
   * own entry that never loads the init): such a call neither raises nor lowers.
   */
  mayRunWith(initFile: RelPath, file: RelPath): boolean;
  /**
   * Whether code at `at` runs after the init at `initAt`: in the init's own file, later in source
   * order (on a page, in a script block the browser runs later); in another file, only when the
   * init runs on load (`initOnLoad`: in no function) and one entry that reaches the init's file
   * runs the call's module after it (imports run before the module that imports them; a page runs
   * its classic scripts in order, then its deferred and module scripts in order; an
   * `async` script has no order). A call that runs before the init finds no recorder to start.
   */
  runsAfter(initAt: SourceLocation, at: SourceLocation, initOnLoad: boolean): boolean;
}

export function createEvidenceReach(fs: TargetFs, files: readonly WalkedFile[], entries: readonly EntryPoint[]): EvidenceReach {
  const withInit = new Map<RelPath, EntryPoint[]>();
  const entriesWith = (initFile: RelPath): EntryPoint[] => {
    let list = withInit.get(initFile);
    if (list === undefined) {
      const reaching = entryFilesReaching(fs, files, entries, initFile, false);
      list = entries.filter((e) => reaching.has(e.file));
      withInit.set(initFile, list);
    }
    return list;
  };
  const orders = new Map<RelPath, RunOrder>();
  const orderOf = (entry: RelPath): RunOrder => {
    let o = orders.get(entry);
    if (o === undefined) orders.set(entry, (o = runOrder(indexFor(fs, files), entry, testLikeOf(files))));
    return o;
  };
  // Whether a file counts for an init depends only on the entry files that reach the init's file (the
  // status computeReachability gives), so answers are kept per set of entry files: kept per pair of
  // files, they grew with inits x files.
  const setOf = new Map<RelPath, string>();
  const reached = new Map<string, Map<RelPath, boolean>>();
  const anyEdge = new Map<RelPath, Set<RelPath>>();
  const reachingAny = (file: RelPath): Set<RelPath> => {
    let r = anyEdge.get(file);
    if (r === undefined) anyEdge.set(file, (r = entryFilesReaching(fs, files, entries, file, true)));
    return r;
  };
  return {
    countsFor(initFile, file) {
      if (file === initFile) return true;
      const list = entriesWith(initFile);
      if (list.length === 0) return false;
      let key = setOf.get(initFile);
      if (key === undefined) {
        key = [...new Set(list.map((e) => e.file))].sort().join("\0");
        setOf.set(initFile, key);
      }
      let answers = reached.get(key);
      if (answers === undefined) reached.set(key, (answers = new Map()));
      let r = answers.get(file);
      if (r === undefined) {
        r = computeReachability(fs, files, list, file).status === "reached";
        answers.set(file, r);
      }
      return r;
    },
    mayRunWith(initFile, file) {
      if (file === initFile) return true;
      if (testLikeOf(files)(file)) return false;
      const a = reachingAny(initFile);
      const b = reachingAny(file);
      if (a.size === 0 || b.size === 0) return true;
      for (const e of b) if (a.has(e)) return true;
      return false;
    },
    runsAfter(initAt, at, initOnLoad) {
      if (initAt.file === at.file) return sameFileRunsAfter(fs, initAt, at);
      // An init in a function runs when that function is called, at a time the scan cannot place:
      // a call at load in another file may come first.
      if (!initOnLoad) return false;
      for (const e of new Set(entriesWith(initAt.file).map((x) => x.file))) {
        const o = orderOf(e);
        const a = positionIn(o, initAt);
        const b = positionIn(o, at);
        if (a !== null && b !== null && a < b) return true;
      }
      return false;
    },
  };
}

/**
 * Tying by side (2026-11-26: same-side tying; Next.js sides). A call or marker in a file ties only
 * to an init that runs on the same side as the file.
 *
 * - Client: a client init file that the framework or the SDK loads (Next.js `instrumentation-client.*`;
 *   `sentry.client.config.*` when its row's conditions hold) is an entry of its own, so no entry reaches
 *   both it and a component: by `countsFor` alone a call there ties to nothing. Such a file runs on every
 *   client page of its project, so it covers every file the project's client-side entries reach.
 * - A row with `directives` (the Next.js App Router) puts the files it reaches on its own side (server)
 *   unless the nearest file on the import path, the file itself first, starts with a directive: `'use
 *   client'` (the file and what it imports unconditionally are client-side) or `'use server'`. Other
 *   client and both-sides entries (the Pages Router) make what they reach client-side, as before.
 * - Server: an init in a server init file the framework loads (Next.js `instrumentation.*`), or in a file
 *   that file imports in any way (the runtime-switched `await import()`), covers the server-side files of
 *   its project's directive rows. One whose file a KB row marks `side: edge` (`sentry.edge.config.*`)
 *   covers them only where the route may run on the Edge runtime (the page, or a layout above it,
 *   exports a `runtime` other than `'nodejs'`).
 * - Where an init runs: an init at its module's top level runs wherever
 *   the module is loaded, so its own file gives its sides and entries. An init inside a function runs
 *   where that function is called: only a call or a JSX render runs it; any other reference passes it
 *   on to whatever now holds it (`export default f;`, a re-export, an object or class member, a
 *   wrapper's result, an assignment), whose calls count in turn (UseReader, through imports and
 *   re-exports). The files of those calls give its sides and entries, and so on from a call that is
 *   itself inside a function, up to MAX_USE_HOPS. A file that only imports something else from the
 *   init's module never does. A function in a file with a directive of its own (`'use client'`) runs
 *   on that file's side whoever calls it, and only when it is called. A function called nowhere the
 *   walk can see runs where its file is loaded when that file is an entry that exports it (the
 *   framework calls its exports), and nowhere otherwise; an export of a page, layout or other
 *   framework entry that no module takes runs where that entry is loaded and is never "maybe" (the
 *   framework calls it). These files are the init's anchors. At the
 *   depth limit, or where a reference passes the function somewhere the walk cannot follow (an
 *   argument, an array, a return value), there is no anchor from it; such an init is also counted at
 *   its own file and at every file that imports it, directly or through others, when a call asks
 *   whether another init is the only one that ties (`wide`), so a reference the walk cannot follow
 *   only ever leaves a call untied.
 * - An init on another side than the file (an anchor that is a client init file, a server or edge
 *   init, a server-side entry, or a file only on the other side) is never tied to it through a shared
 *   entry either; an anchor on the file's side ties through an entry that loads both it and the file.
 *   A framework init file that covers the file keeps priority over an init inside a function.
 * - The extended reading: a module that a client init file imports so that
 *   it always loads (at its top level, directly or through other modules) covers that client init
 *   file's side as the file itself does, as a module the server init file loads covers the server's;
 *   and imports of a workspace package by its name (`@acme/obs`) are followed, for the anchors and
 *   for these modules. tieToInit counts every init that either reading ties, so the extended reading
 *   only adds candidates: with two, the call is untied; it ties where the plain reading tied none.
 * - A marker on an element is in the page whichever side rendered it (a server component's markup reaches
 *   the browser): for an element, every file the project's client, both-sides or App Router entries reach
 *   is client-side, the client init file covers it, and server and edge inits never tie to it.
 *
 * Exactly one init left: tied; otherwise untied (`unresolved`). Where no side applies (no client init
 * file covers the file and no directive row reaches it), the tie is by a shared entry alone, as before.
 * Tying never raises certainty above the tied init's own reach (assemble.ts takes the init's).
 */
/** One init a fact may tie to: its id, and where it is written. */
export interface TieInit {
  id: string;
  at: SourceLocation;
}

export interface TieSelection {
  /** The inits (ids) that cover the file by side. */
  covering: ReadonlySet<string>;
  /**
   * The inits (ids) that may tie through a shared entry, each with the anchors on the file's side (an
   * entry that loads one of them together with the file ties it). An init in neither is on another side.
   */
  through: ReadonlyMap<string, readonly RelPath[]>;
}

export interface TieSides {
  /**
   * Where an init runs: its own file, or the files that call the function holding it (sorted). With
   * `wide`, an init whose function may also run where the walk cannot follow adds its own file and
   * every file that imports it, directly or through others. In the extended and competing readings
   * (TieReading), imports of a workspace package by its name are followed too.
   */
  anchors(init: TieInit, wide?: boolean, reading?: TieReading): readonly RelPath[];
  /** Whether the function of one of these inits may also run where the walk cannot follow. */
  unsure(inits: readonly TieInit[], reading?: TieReading): boolean;
  /** Whether `reading` ("extended" or "competing") can differ from the plain one for one of these inits (else it need not be asked). */
  differs(inits: readonly TieInit[], reading: TieReading): boolean;
  /**
   * How sides narrow the inits a call (`what` "call") or a marker on an element ("element") in `file`
   * can tie to; null when no side rule applies to `file` (ties are then by a shared entry with an
   * anchor alone). `wide` and `reading` as in `anchors`; in the extended reading a module that a
   * framework init file loads also covers that file's side, and in the competing one a module a
   * client init file loads in any other way too.
   */
  select(inits: readonly TieInit[], file: RelPath, what: "call" | "element", wide?: boolean, reading?: TieReading): TieSelection | null;
  /**
   * Whether the framework renders the function holding an element on load (InitSite.renderedOnLoad):
   * the function is the written export of a page, layout or other framework entry that no module
   * takes (the framework calls it where that entry loads), or a call or JSX render of it for which
   * `unconditional` holds runs in such a function, up to MAX_USE_HOPS. The entry and the render sites
   * (innermost first), or null. Plain reading only.
   */
  renderedOnLoad(init: TieInit, unconditional: (file: RelPath, at: SourceLocation) => boolean): { entry: RelPath; via: SourceLocation[] } | null;
  /**
   * Where code at the top level of `file` runs (KbOption.onlyInBrowser): "browser" when a client
   * init file is it, or a client-side, both-sides or App Router entry reaches it on the client side (it
   * may run in a page); "server" when only server init files or server-side entries load it; null when
   * no framework row places it.
   */
  runsIn(file: RelPath): InitRuntime | null;
}

/**
 * How a tie is read. "plain": the first reading. "extended": also through workspace packages imported by
 * name, and a module a framework init file loads covers that file's side (client: through imports
 * that always load; server: any import). "competing": the extended reading, where a module a client
 * init file loads only through a dynamic import or a conditional `require()` covers too; tieToInit
 * uses it only to leave a call untied, never to tie one.
 */
export type TieReading = "plain" | "extended" | "competing";

/** How many calls-inside-a-function the walk from an init to where it runs follows (then: no tie, only "maybe"). */
export const MAX_USE_HOPS = 6;

type Side = "client" | "server";

/** The sides a file is on, per project directory (the roots of the framework entries reaching it). */
interface FileSides {
  client: Set<RelPath>;
  server: Set<RelPath>;
  /** Server-side where the route may run on the Edge runtime. */
  edge: Set<RelPath>;
  /** Reached from a row with directives (the App Router). */
  directive: Set<RelPath>;
}

/** What kind of init file a file is, per project directory. */
interface InitSides {
  client: Set<RelPath>;
  server: Set<RelPath>;
  edge: Set<RelPath>;
}

const DIRECTIVE = /\s*(["'])([^"'\\\n]*)\1[ \t]*(?:;|\n|$)/y;

/**
 * The directive prologue of a module: the string-literal statements before any other statement
 * (comments, a byte-order mark and a hashbang line may come first). `'use client'` placed after an
 * import is not a directive.
 */
export function leadingDirectives(text: string): string[] {
  let t = stripComments(text);
  if (t.charCodeAt(0) === 0xfeff) t = t.slice(1);
  if (t.startsWith("#!")) t = t.slice(Math.max(t.indexOf("\n"), 0));
  const out: string[] = [];
  const re = new RegExp(DIRECTIVE.source, "y");
  for (let m = re.exec(t); m !== null && m[0] !== ""; m = re.exec(t)) out.push(m[2] as string);
  return out;
}

const RUNTIME_EXPORT = /\bexport\s+(?:const|let|var)\s+runtime\b\s*(?::[^=;\n]*)?=\s*([^;\n]*)/;
const RUNTIME_REEXPORT = /\bexport\s*\{[^}]*\bruntime\b/;
const NODE_RUNTIME = /^(["'`])nodejs\1(?:\s+as\s+const)?$/;

/** Whether a route file exports a `runtime` other than a literal 'nodejs' (an expression or a re-export may be 'edge'). */
export function declaresNonNodeRuntime(text: string): boolean {
  const t = stripComments(text);
  if (RUNTIME_REEXPORT.test(t)) return true;
  const m = RUNTIME_EXPORT.exec(t);
  return m !== null && !NODE_RUNTIME.test((m[1] as string).trim());
}

const LAYOUT_FILE = /^layout\.[cm]?[jt]sx?$/;

function isAncestorDir(dir: RelPath, of: RelPath): boolean {
  return dir === "" || of === dir || of.startsWith(`${dir}/`);
}

export function createTieSides(fs: TargetFs, files: readonly WalkedFile[], entries: readonly EntryPoint[], kb: KnowledgeBase, uses?: UseReader): TieSides {
  const testLike = testLikeOf(files);
  const idx = indexFor(fs, files);
  const rows = entries.flatMap((e) => {
    const info = FRAMEWORK_ENTRY.get(e);
    return info === undefined || testLike(e.file) ? [] : [{ entry: e, ...info }];
  });
  type Row = (typeof rows)[number];
  const byFile = new Map<RelPath, Row[]>();
  for (const r of rows) byFile.set(r.entry.file, [...(byFile.get(r.entry.file) ?? []), r]);
  // Directive texts are read only where a row has them; one row's map serves for every row (Next.js only).
  const directiveSides = new Map<string, Side>();
  for (const r of rows) for (const [text, side] of Object.entries(r.directives ?? {})) directiveSides.set(text, side);
  const directives = new Map<RelPath, Side | null>();
  const directiveOf = (file: RelPath): Side | null => {
    if (directiveSides.size === 0) return null;
    let d = directives.get(file);
    if (d === undefined) {
      const text = fs.readText(file);
      d = null;
      if (text !== null) for (const t of leadingDirectives(text)) if ((d = directiveSides.get(t) ?? null) !== null) break;
      directives.set(file, d);
    }
    return d;
  };
  // A route on the Edge runtime: the entry, or a layout of the same row above it, exports a runtime other than 'nodejs'.
  const nonNode = new Map<RelPath, boolean>();
  const declaresEdge = (file: RelPath): boolean => {
    let r = nonNode.get(file);
    if (r === undefined) {
      const text = fs.readText(file);
      nonNode.set(file, (r = text === null || declaresNonNodeRuntime(text)));
    }
    return r;
  };
  const onEdge = new Map<Row, boolean>();
  const mayRunOnEdge = (r: Row): boolean => {
    let e = onEdge.get(r);
    if (e === undefined) {
      e =
        declaresEdge(r.entry.file) ||
        rows.some((l) => l.directives !== undefined && l.root === r.root && LAYOUT_FILE.test(baseOf(l.entry.file)) && isAncestorDir(dirOf(l.entry.file), dirOf(r.entry.file)) && declaresEdge(l.entry.file));
      onEdge.set(r, e);
    }
    return e;
  };

  const sides = new Map<RelPath, FileSides>();
  const sidesOf = (file: RelPath): FileSides => {
    const cached = sides.get(file);
    if (cached !== undefined) return cached;
    const out: FileSides = { client: new Set(), server: new Set(), edge: new Set(), directive: new Set() };
    sides.set(file, out);
    if (testLike(file) || !idx.walked.has(file)) return out;
    // Backwards from the file through imports that always load; a state is a file with the nearest
    // directive met so far (the file itself first).
    const seen = new Set<string>();
    const queue: { f: RelPath; det: Side | null }[] = [{ f: file, det: directiveOf(file) }];
    seen.add(`${queue[0]?.det}\0${file}`);
    for (let i = 0; i < queue.length; i++) {
      const { f, det } = queue[i] as (typeof queue)[number];
      for (const r of byFile.get(f) ?? []) {
        if (r.directives !== undefined) {
          out.directive.add(r.root);
          const side: Side = det ?? (r.side === "client" ? "client" : "server");
          out[side].add(r.root);
          if (side === "server" && mayRunOnEdge(r)) out.edge.add(r.root);
        } else if (r.side === "client" || r.side === "both") out.client.add(r.root);
      }
      for (const { file: importer, kind } of importersOf(idx, f)) {
        if (kind === "lazy" || testLike(importer)) continue;
        const d = det ?? directiveOf(importer);
        const key = `${d}\0${importer}`;
        if (seen.has(key)) continue;
        seen.add(key);
        queue.push({ f: importer, det: d });
      }
    }
    return out;
  };

  // Server init entries (Next.js instrumentation.*) by project, and the edge rows of their framework.
  const serverEntries = new Map<RelPath, Row[]>();
  for (const r of rows) if (r.entry.kind === "framework-init-file" && r.side === "server") serverEntries.set(r.root, [...(serverEntries.get(r.root) ?? []), r]);
  const edgeGlobs = (framework: string): RegExp[] =>
    kb.vendors.flatMap((v) => (v.frameworkInitFiles ?? []).filter((x) => x.side === "edge" && x.status !== "unverified" && x.framework === framework).flatMap((x) => x.files.map(globToRegExp)));
  const kinds = new Map<RelPath, InitSides>();
  const kindOf = (initFile: RelPath): InitSides => {
    const cached = kinds.get(initFile);
    if (cached !== undefined) return cached;
    const out: InitSides = { client: new Set(), server: new Set(), edge: new Set() };
    for (const r of byFile.get(initFile) ?? []) if (r.entry.kind === "framework-init-file" && r.side === "client") out.client.add(r.root);
    for (const [root, list] of serverEntries) {
      const loaded = list.some((r) => r.entry.file === initFile) || entryFilesReaching(fs, files, list.map((r) => r.entry), initFile, true).size > 0;
      if (!loaded) continue;
      const rel = relativeTo(root, initFile);
      const edge = rel !== null && list.some((r) => edgeGlobs(r.entry.declaredIn).some((g) => g.test(rel)));
      (edge ? out.edge : out.server).add(root);
    }
    kinds.set(initFile, out);
    return out;
  };
  // A server or edge entry by its row (instrumentation, proxy); a row with directives is read per file (sidesOf).
  const serverSideEntry = (file: RelPath): boolean => (byFile.get(file) ?? []).some((r) => r.directives === undefined && (r.side === "server" || r.side === "edge"));
  const meets = (a: ReadonlySet<RelPath>, b: ReadonlySet<RelPath>): boolean => [...a].some((x) => b.has(x));
  // An element renders into the page from any client, both-sides or App Router entry (first entry found ends the walk).
  const pageEntries = new Map<string, EntryPoint[]>();
  const inPage = new Map<string, Map<RelPath, boolean>>();
  const rendersInPage = (roots: ReadonlySet<RelPath>, file: RelPath): boolean => {
    const key = [...roots].sort().join("\0");
    let list = pageEntries.get(key);
    if (list === undefined) pageEntries.set(key, (list = rows.filter((r) => roots.has(r.root) && (r.side === "client" || r.side === "both" || r.directives !== undefined)).map((r) => r.entry)));
    if (list.length === 0) return false;
    let memo = inPage.get(key);
    if (memo === undefined) inPage.set(key, (memo = new Map()));
    let r = memo.get(file);
    if (r === undefined) memo.set(file, (r = computeReachability(fs, files, list, file).status === "reached"));
    return r;
  };
  const entryFiles = new Set<RelPath>(entries.map((e) => e.file));
  // Pages, layouts and other files of a framework whose exports the framework itself calls.
  const frameworkEntryFiles = new Set<RelPath>(rows.filter((r) => r.entry.kind === "framework-entry").map((r) => r.entry.file));
  // Where an init runs: the anchors (see above).
  const specTargets = new Map<string, RelPath | null>();
  const targetOf = (importer: RelPath, source: string): RelPath | null => {
    const key = `${importer}\0${source}`;
    let t = specTargets.get(key);
    if (t === undefined) specTargets.set(key, (t = resolveSpecifier(idx, importer, source)));
    return t;
  };
  // The extended reading also follows a workspace package imported by its name
  // (`import "@acme/obs"`), which the reach index does not resolve, and lets a module that a framework
  // init file loads cover that file's side. It only ever adds inits a call may tie to (tieToInit).
  const packages = workspacePackages(fs, files);
  const packageTargets = new Map<string, RelPath | null>();
  const packageTarget = (spec: string): RelPath | null => {
    if (packages.size === 0 || spec.startsWith(".") || spec.startsWith("/") || spec.startsWith("node:")) return null;
    let t = packageTargets.get(spec);
    if (t === undefined) {
      const parts = spec.split("/");
      const n = spec.startsWith("@") ? 2 : 1;
      const dir = packages.get(parts.slice(0, n).join("/"));
      t = dir === undefined ? null : packageEntryFile(fs, dir, parts.slice(n).join("/"));
      if (t !== null && !idx.walked.has(t)) t = null;
      packageTargets.set(spec, t);
    }
    return t;
  };
  const targetIn = (importer: RelPath, source: string, ext: boolean): RelPath | null => {
    const t = targetOf(importer, source);
    return t !== null || !ext ? t : packageTarget(source);
  };
  // How a file loads a workspace package it names (`spec`), as its syntax tree gives it: null when the
  // tree does not hold that import, "lazy" for a dynamic import or a file that could not be parsed.
  const packageEdgeKind = (file: RelPath, spec: string): EdgeKind | null => {
    if (idx.reader === undefined) return "static";
    const edges = idx.reader(file);
    if (edges === null) return "lazy";
    let kind: EdgeKind | null = null;
    for (const e of edges) if (e.source === spec) kind = !e.lazy ? "static" : (kind ?? "lazy");
    return kind;
  };
  // The bare specifiers naming a workspace package, with the files that write them (read from the
  // specifier index, no file parsed); then, per target, only the files whose specifier resolves to it.
  let packageSpecs: Map<string, RelPath[]> | null = null;
  const packageImporters = new Map<RelPath, Importer[]>();
  const packageImportersOf = (target: RelPath): readonly Importer[] => {
    if (packages.size === 0) return [];
    let out = packageImporters.get(target);
    if (out !== undefined) return out;
    if (packageSpecs === null) {
      packageSpecs = new Map();
      for (const list of segmentIndex(idx).values())
        for (const { file, spec } of list) {
          if (spec.startsWith(".") || spec.startsWith("/")) continue;
          const slash = spec.indexOf("/", spec.startsWith("@") ? spec.indexOf("/") + 1 : 0);
          if (!packages.has(slash < 0 ? spec : spec.slice(0, slash))) continue;
          let writers = packageSpecs.get(spec);
          if (writers === undefined) packageSpecs.set(spec, (writers = []));
          if (!writers.includes(file)) writers.push(file);
        }
    }
    const found = new Map<RelPath, EdgeKind>();
    for (const [spec, writers] of packageSpecs) {
      if (packageTarget(spec) !== target) continue;
      for (const file of writers) {
        if (file === target || targetOf(file, spec) !== null) continue;
        const kind = packageEdgeKind(file, spec);
        if (kind !== null && (kind === "static" || !found.has(file))) found.set(file, kind);
      }
    }
    out = [...found.entries()].sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0)).map(([file, kind]) => ({ file, kind }));
    packageImporters.set(target, out);
    return out;
  };
  const importersIn = (target: RelPath, ext: boolean): readonly Importer[] => {
    const own = importersOf(idx, target);
    if (!ext) return own;
    const more = packageImportersOf(target);
    if (more.length === 0) return own;
    const out = [...own];
    for (const m of more) {
      const at = out.findIndex((x) => x.file === m.file);
      if (at < 0) out.push(m);
      else if (m.kind === "static") out[at] = m;
    }
    return out;
  };
  /**
   * The calls and renders of a held function in every module, following its exports through importers
   * and re-exports. An export written for it (not one `export *` passes on) that no module takes may be
   * called where the scan cannot see (a framework convention, a dynamic import): "maybe"; except an
   * export of a page, layout or other framework entry, which the framework calls where that entry is
   * loaded (`called`).
   */
  const callsOf = (reader: UseReader, file: RelPath, h: Follow, ext: boolean): { sites: { file: RelPath; at: SourceLocation }[]; maybe: boolean; called: RelPath[] } => {
    const sites = h.runs.map((at) => ({ file, at }));
    let maybe = h.maybe;
    const called: RelPath[] = [];
    const seen = new Set<string>();
    const viaExport = (target: RelPath, name: string, path: readonly string[], written: boolean): void => {
      const key = `${target}\0${name}\0${path.join("\0")}`;
      if (seen.has(key)) return;
      seen.add(key);
      let taken = false;
      for (const { file: importer } of importersIn(target, ext)) {
        if (testLike(importer)) continue;
        const r = reader.importedRuns(importer, (source) => targetIn(importer, source, ext) === target, name, path);
        if (r !== null) {
          taken = true;
          for (const at of r.runs) sites.push({ file: importer, at });
          if (r.maybe) maybe = true;
          for (const e of r.exports) viaExport(importer, e.name, e.path, true);
        }
        for (const x of reader.reexports(importer)) {
          if (targetIn(importer, x.source, ext) !== target) continue;
          // `export *` passes every named export on (not the default); `export * as ns` and `export { a as b }` rename.
          if (x.imported === "*" && x.exported === "*") {
            if (name !== "default" && name !== "*") viaExport(importer, name, path, false);
          } else if (x.imported === "*") viaExport(importer, x.exported, name === "*" ? path : [name, ...path], false);
          else if (x.imported === name || (name === "*" && x.imported === "default")) {
            taken = true;
            viaExport(importer, x.exported, path, true);
          } else if (name === "*" && path.length > 0 && x.imported === path[0]) {
            taken = true;
            viaExport(importer, x.exported, path.slice(1), true);
          }
        }
      }
      if (written && !taken) {
        if (path.length === 0 && name !== "*" && frameworkEntryFiles.has(target)) called.push(target);
        else maybe = true;
      }
    };
    for (const e of h.exports) viaExport(file, e.name, e.path, true);
    return { sites, maybe, called };
  };
  // `files`: where the code runs for certain; `maybe`: a reference passes its function somewhere the walk
  // cannot follow (it may run wherever the init's module is loaded); `cut`: the result left out a
  // caller already being walked, so it is not kept for reuse.
  type Runs = { files: Set<RelPath>; held: boolean; maybe: boolean; cut: boolean };
  const runsWhere = (file: RelPath, at: SourceLocation, hops: number, active: Set<string>, memo: Map<string, Runs>, ext: boolean): Runs => {
    if (uses === undefined) return { files: new Set([file]), held: false, maybe: false, cut: false };
    const h = uses.holderOf(file, at);
    if (h.kind === "load") return { files: new Set([file]), held: false, maybe: false, cut: false };
    // At the depth limit nothing is known: no tie, only "maybe".
    if (hops >= MAX_USE_HOPS) return { files: new Set(), held: true, maybe: true, cut: false };
    // A call from inside the function itself (or a cycle of callers) starts nothing new.
    if (active.has(h.key)) return { files: new Set(), held: true, maybe: false, cut: true };
    const memoKey = `${h.key}\0${hops}`;
    const kept = memo.get(memoKey);
    if (kept !== undefined) return kept;
    active.add(h.key);
    const { sites, maybe: passed, called } = callsOf(uses, file, h, ext);
    const out: Runs = { files: new Set(), held: true, maybe: passed, cut: false };
    // A function in a file with its own directive runs on that file's side, when it is called.
    const ownSide = directiveOf(file) !== null;
    for (const x of sites) {
      const w = runsWhere(x.file, x.at, hops + 1, active, memo, ext);
      if (w.maybe) out.maybe = true;
      if (w.cut) out.cut = true;
      if (ownSide) {
        if (w.files.size > 0) out.files.add(file);
      } else for (const a of w.files) out.files.add(a);
    }
    // An export of a framework entry that no module takes: the framework calls it where that entry loads.
    for (const e of called) out.files.add(ownSide ? file : e);
    // Called nowhere the walk can see: a framework calls an entry's exports (its file's sides); any other
    // file's function is not shown to run anywhere, so it gives no side and no shared entry.
    if (sites.length === 0 && entryFiles.has(file) && h.exports.some((e) => e.path.length === 0)) out.files.add(file);
    active.delete(h.key);
    if (!out.cut) memo.set(memoKey, out);
    return out;
  };
  // A file and every file that imports it in any way, directly or through others (tests left out):
  // everywhere its module is loaded.
  const loadersMemo = [new Map<RelPath, RelPath[]>(), new Map<RelPath, RelPath[]>()] as const;
  const loadersOf = (file: RelPath, ext: boolean): RelPath[] => {
    const memo = loadersMemo[ext ? 1 : 0];
    let out = memo.get(file);
    if (out !== undefined) return out;
    const seen = new Set<RelPath>([file]);
    const queue: RelPath[] = [file];
    for (let i = 0; i < queue.length; i++) {
      for (const { file: importer } of importersIn(queue[i] as RelPath, ext)) {
        if (testLike(importer) || seen.has(importer)) continue;
        seen.add(importer);
        queue.push(importer);
      }
    }
    memo.set(file, (out = [...seen].sort()));
    return out;
  };
  type Anchors = { files: RelPath[]; held: boolean; maybe: boolean };
  const anchorMemo = [new Map<string, Anchors>(), new Map<string, Anchors>()] as const;
  const wideMemo = [new Map<string, Anchors>(), new Map<string, Anchors>()] as const;
  /**
   * Where an init runs. With `wide`, an init whose function may also run somewhere the walk cannot
   * follow also counts at its own file and at every file that loads it (loadersOf), so it competes
   * with any other init those files reach: used only to keep a tie from becoming more certain than
   * the code shows. `ext`: the extended reading (workspace packages imported by name are followed).
   */
  const anchorsOf = (init: TieInit, wide = false, ext = false): Anchors => {
    const k = ext ? 1 : 0;
    let r = anchorMemo[k].get(init.id);
    if (r === undefined) {
      const w = runsWhere(init.at.file, init.at, 0, new Set(), new Map(), ext);
      anchorMemo[k].set(init.id, (r = { files: [...w.files].sort(), held: w.held, maybe: w.maybe }));
    }
    if (!wide || !r.maybe) return r;
    let x = wideMemo[k].get(init.id);
    if (x === undefined) wideMemo[k].set(init.id, (x = { ...r, files: [...new Set([...r.files, ...loadersOf(init.at.file, ext)])].sort() }));
    return x;
  };
  /**
   * The extended reading's init kinds: besides kindOf, a file a client init
   * file loads through imports that always load (at its top level, on load, directly or through other
   * files) is on that client init file's side, and a file a server init file loads in any way is on
   * the server's (edge for the edge config files), both also through workspace packages imported by
   * name (`kind`). `may`: the client init files' projects that load it in any way, for the competing
   * reading. Walked backwards from the file, as kindOf's server rule; tests are neither counted nor
   * walked through.
   */
  type Loaded = { kind: InitSides; may: Set<RelPath> };
  const loadedMemo = new Map<RelPath, Loaded>();
  const loadedBy = (a: RelPath): Loaded => {
    let out = loadedMemo.get(a);
    if (out !== undefined) return out;
    out = { kind: { client: new Set(), server: new Set(), edge: new Set() }, may: new Set() };
    loadedMemo.set(a, out);
    if (testLike(a) || !idx.walked.has(a)) return out;
    const always = new Set<RelPath>([a]);
    const any = new Set<RelPath>([a]);
    const queue: { f: RelPath; always: boolean }[] = [{ f: a, always: true }];
    for (let i = 0; i < queue.length; i++) {
      const { f, always: st } = queue[i] as (typeof queue)[number];
      for (const r of byFile.get(f) ?? []) {
        if (r.entry.kind !== "framework-init-file") continue;
        if (r.side === "client") {
          if (st) out.kind.client.add(r.root);
          out.may.add(r.root);
        } else if (r.side === "server") {
          const rel = relativeTo(r.root, a);
          out.kind[rel !== null && edgeGlobs(r.entry.declaredIn).some((g) => g.test(rel)) ? "edge" : "server"].add(r.root);
        }
      }
      for (const { file: importer, kind } of importersIn(f, true)) {
        if (testLike(importer)) continue;
        const next = st && kind === "static";
        if (next ? always.has(importer) : any.has(importer)) continue;
        if (next) always.add(importer);
        any.add(importer);
        queue.push({ f: importer, always: next });
      }
    }
    return out;
  };
  const union = (x: InitSides, y: InitSides): InitSides => ({ client: new Set([...x.client, ...y.client]), server: new Set([...x.server, ...y.server]), edge: new Set([...x.edge, ...y.edge]) });
  const kindMemo = new Map<RelPath, InitSides>();
  const competeMemo = new Map<RelPath, InitSides>();
  /** An anchor's init kind in a reading (TieReading). */
  const kindIn = (a: RelPath, reading: TieReading): InitSides => {
    if (reading === "plain") return kindOf(a);
    const memo = reading === "extended" ? kindMemo : competeMemo;
    let k = memo.get(a);
    if (k === undefined) {
      const l = loadedBy(a);
      k = union(kindOf(a), l.kind);
      if (reading === "competing") k = union(k, { client: l.may, server: new Set(), edge: new Set() });
      memo.set(a, k);
    }
    return k;
  };
  // Whether a reading of an init can differ from the plain one (else tieToInit does not ask it).
  const differsMemo = new Map<string, boolean>();
  const sameList = (a: readonly RelPath[], b: readonly RelPath[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);
  const grows = (a: RelPath, from: TieReading, to: TieReading): boolean => {
    const x = kindIn(a, from);
    const y = kindIn(a, to);
    return y.client.size > x.client.size || y.server.size > x.server.size || y.edge.size > x.edge.size;
  };
  const initDiffers = (i: TieInit, reading: TieReading): boolean => {
    if (reading === "plain") return false;
    const key = `${reading}\0${i.id}`;
    let d = differsMemo.get(key);
    if (d === undefined) {
      d = false;
      for (const wide of [false, true]) {
        const o = anchorsOf(i, wide, false);
        const e = anchorsOf(i, wide, true);
        const changed = reading === "extended" ? o.maybe !== e.maybe || o.held !== e.held || !sameList(o.files, e.files) || e.files.some((a) => grows(a, "plain", "extended")) : e.files.some((a) => grows(a, "extended", "competing"));
        if (changed) d = true;
      }
      differsMemo.set(key, d);
    }
    return d;
  };
  const hasKind = (x: InitSides): boolean => x.client.size + x.server.size + x.edge.size > 0;
  const sideSet = (s: FileSides): Set<Side> => new Set<Side>([...(s.client.size > 0 ? ["client" as const] : []), ...(s.server.size > 0 ? ["server" as const] : [])]);

  const selectElement = (inits: readonly TieInit[], file: RelPath, wide: boolean, reading: TieReading): TieSelection | null => {
    const ext = reading !== "plain";
    const covering = new Set<string>();
    for (const i of inits) if (anchorsOf(i, wide, ext).files.some((a) => { const x = kindIn(a, reading); return x.client.size > 0 && rendersInPage(x.client, file); })) covering.add(i.id);
    if (covering.size === 0) return null;
    const through = new Map<string, RelPath[]>();
    for (const i of inits) {
      if (covering.has(i.id)) continue;
      // A framework init file that covers the file keeps priority over an init inside a function.
      const { files: anchors, held } = anchorsOf(i, wide, ext);
      const via = anchors.filter((a) => !hasKind(kindIn(a, reading)) && !serverSideEntry(a));
      if (via.length > 0 && !held) through.set(i.id, via);
    }
    return { covering, through };
  };

  return {
    runsIn(file) {
      const k = kindOf(file);
      const s = sidesOf(file);
      if (k.client.size > 0 || s.client.size > 0) return "browser";
      if (k.server.size + k.edge.size > 0 || s.server.size > 0 || serverSideEntry(file)) return "server";
      return null;
    },
    anchors: (init, wide, reading = "plain") => anchorsOf(init, wide === true, reading !== "plain").files,
    renderedOnLoad(init, unconditional) {
      if (uses === undefined) return null;
      const seen = new Set<string>();
      const from = (file: RelPath, at: SourceLocation, hops: number, via: SourceLocation[]): { entry: RelPath; via: SourceLocation[] } | null => {
        const h = uses.holderOf(file, at);
        if (h.kind === "load" || hops >= MAX_USE_HOPS || seen.has(h.key)) return null;
        seen.add(h.key);
        const { sites, called } = callsOf(uses, file, h, false);
        const entry = called[0];
        if (entry !== undefined) return { entry, via };
        for (const x of sites) {
          if (!unconditional(x.file, x.at)) continue;
          const r = from(x.file, x.at, hops + 1, [...via, x.at]);
          if (r !== null) return r;
        }
        return null;
      };
      return from(init.at.file, init.at, 0, []);
    },
    unsure: (inits, reading = "plain") => inits.some((i) => anchorsOf(i, false, reading !== "plain").maybe),
    differs: (inits, reading) => inits.some((i) => initDiffers(i, reading)),
    select(inits, file, what, wide = false, reading = "plain") {
      if (what === "element") return selectElement(inits, file, wide, reading);
      const ext = reading !== "plain";
      const anyInit = inits.some((i) => anchorsOf(i, wide, ext).files.some((a) => hasKind(kindIn(a, reading))));
      if (!anyInit && directiveSides.size === 0) return null;
      const s = sidesOf(file);
      const covers = (a: RelPath): boolean => {
        const x = kindIn(a, reading);
        return meets(x.client, s.client) || meets(x.server, s.server) || meets(x.edge, s.edge);
      };
      const covering = new Set<string>();
      for (const i of inits) if (anchorsOf(i, wide, ext).files.some(covers)) covering.add(i.id);
      if (covering.size === 0 && s.directive.size === 0) return null;
      const fileSides = sideSet(s);
      const through = new Map<string, RelPath[]>();
      for (const i of inits) {
        if (covering.has(i.id)) continue;
        // A framework init file that covers the file keeps priority over an init inside a function.
        const { files: anchors, held } = anchorsOf(i, wide, ext);
        if (held && covering.size > 0) continue;
        const via = anchors.filter((a) => {
          const own = sideSet(sidesOf(a));
          const x = kindIn(a, reading);
          // A client init file or a server-side entry that does not cover the file: on another side.
          if (x.client.size > 0 || serverSideEntry(a)) return false;
          // On the file's side by its own sides: an init at top level runs on every side that loads its file.
          if (fileSides.size > 0 && [...own].some((y) => fileSides.has(y))) return true;
          // A server or edge init: on another side.
          if (hasKind(x)) return false;
          // No side known for the anchor or the file: a shared entry alone decides, as before.
          return fileSides.size === 0 || own.size === 0;
        });
        if (via.length > 0) through.set(i.id, via);
      }
      return { covering, through };
    },
  };
}

// --------------------------------------------------------------------------------------------- Run
// order

const ASYNC_ATTR = /(?:^|\s)async(?:\s|=|\/|$)/i;
const DEFER_ATTR = /(?:^|\s)defer(?:\s|=|\/|$)/i;
const HTML_FILE = /\.(?:x?html?|shtml)$/i;

/** One script element of a page: its `src`, its line range, and when it runs (null: not at load, or `async`). */
interface PageScript {
  src: string | null;
  start: number;
  end: number;
  /** Offsets of the element in the page text (start inclusive, end exclusive): a page on one line still orders its blocks (NEW-Z). */
  from: number;
  to: number;
  /** Classic scripts run while the page is read, in order (0); deferred and module scripts after it, in order (1). */
  key: number | null;
}

function lineAt(text: string, index: number): number {
  let n = 1;
  for (let i = text.indexOf("\n"); i >= 0 && i < index; i = text.indexOf("\n", i + 1)) n++;
  return n;
}

/** The script elements of a page in document order (comments blanked so that line numbers stay). */
function pageScripts(text: string): PageScript[] {
  const t = text.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, " "));
  const out: PageScript[] = [];
  let doc = 0;
  for (const m of t.matchAll(/<script\b([^>]*)>[\s\S]*?<\/script\s*>/gi)) {
    const attrs = m[1] ?? "";
    const src = SRC_ATTR.exec(attrs)?.[2] ?? null;
    const tm = TYPE_ATTR.exec(attrs);
    const type = tm === null ? null : (tm[2] ?? tm[3] ?? "");
    const module = type !== null && type.trim().toLowerCase() === "module";
    let key: number | null = null;
    if (scriptRunsAtLoad(type, NOMODULE_ATTR.test(attrs)) && !((src !== null || module) && ASYNC_ATTR.test(attrs))) {
      key = (module || (src !== null && DEFER_ATTR.test(attrs)) ? 1_000_000 : 0) + doc;
    }
    doc++;
    out.push({ src, start: lineAt(t, m.index), end: lineAt(t, m.index + m[0].length), from: m.index, to: m.index + m[0].length, key });
  }
  return out;
}

/** The offset of a 1-based line and column in `text` (NEW-Z: blocks are placed by offset, not by line). */
function offsetIn(text: string, at: SourceLocation): number {
  let line = 1;
  let i = 0;
  while (line < at.startLine) {
    const nl = text.indexOf("\n", i);
    if (nl < 0) return text.length;
    i = nl + 1;
    line++;
  }
  return i + at.startColumn - 1;
}

function blockAt(blocks: readonly PageScript[], text: string, at: SourceLocation): PageScript | undefined {
  const off = offsetIn(text, at);
  return blocks.find((b) => b.from <= off && off < b.to);
}

/**
 * Whether code at `at` runs after the init at `initAt` in their one file: later in source order;
 * on a page, in the same script block later, or in a block the browser runs later (a classic block
 * runs before a deferred or module block written above it; an `async` or non-running block has no order).
 */
export function sameFileRunsAfter(fs: TargetFs, initAt: SourceLocation, at: SourceLocation): boolean {
  const later = at.startLine > initAt.startLine || (at.startLine === initAt.startLine && at.startColumn > initAt.startColumn);
  if (!HTML_FILE.test(initAt.file)) return later;
  const text = fs.readText(initAt.file);
  if (text === null) return later;
  const blocks = pageScripts(text);
  // A site at a script element itself (a Loader Script) runs where its element runs. Blocks are found
  // by offset, so a page written on one line still orders them.
  const a = blockAt(blocks, text, initAt);
  const b = blockAt(blocks, text, at);
  if (a === undefined || b === undefined || a === b) return later;
  return a.key !== null && b.key !== null && a.key < b.key;
}

interface RunOrder {
  /** Each module by the position its body runs at (the first time); for a module with top-level requires, its last part. */
  files: Map<RelPath, number>;
  /**
   * A module with top-level `require()` calls runs in parts (NEW-Y): the code written before each
   * require runs before the required module. Each part: the require it ends at, and its position.
   */
  parts: Map<RelPath, { until: SourceLocation; pos: number }[]>;
  /** The entry page's script elements, with their positions (an entry that is a page). */
  blocks: { script: PageScript; pos: number }[];
  page: RelPath | null;
  /** The entry page's text, to place a location in its blocks by offset (NEW-Z). */
  pageText: string | null;
}

/**
 * The modules an import graph node loads unconditionally, in the order they run: ES imports first
 * (hoisted, in the order written), then top-level `require()` calls in the order written, each with
 * where it is written (NEW-Y).
 */
function staticTargetsAt(idx: ReachIndex, file: RelPath): { target: RelPath; at: SourceLocation | null }[] {
  const all = staticTargets(idx, file);
  const req = idx.requireAt?.get(file);
  if (req === undefined) return all.map((target) => ({ target, at: null }));
  const esm = all.filter((t) => !req.has(t)).map((target) => ({ target, at: null }));
  const cjs = all
    .filter((t) => req.has(t))
    .map((target) => ({ target, at: req.get(target) as SourceLocation }))
    .sort((a, b) => a.at.startLine - b.at.startLine || a.at.startColumn - b.at.startColumn);
  return [...esm, ...cjs];
}

/** The modules an import graph node loads unconditionally, in the order its imports are written. */
function staticTargets(idx: ReachIndex, file: RelPath): RelPath[] {
  if (idx.reader !== undefined) {
    const confirmed = confirmedTargets(idx, file);
    return confirmed === null ? [] : [...confirmed].filter(([, k]) => k === "static").map(([t]) => t);
  }
  const f = idx.sources.find((x) => x.path === file);
  const js = f === undefined ? null : jsOf(idx, f);
  if (js === null) return [];
  const found: { at: number; spec: string }[] = [];
  for (const re of SPECIFIER_PATTERNS.slice(0, 3)) for (const m of js.matchAll(re)) found.push({ at: m.index, spec: m[2] as string });
  const out: RelPath[] = [];
  for (const { spec } of found.sort((x, y) => x.at - y.at)) {
    const t = resolveSpecifier(idx, file, spec);
    if (t !== null && !out.includes(t)) out.push(t);
  }
  return out;
}

/**
 * The order in which the modules and script blocks of one entry run: ES module order (every import
 * runs before the module that imports it, in the order written); a page's scripts as the browser runs
 * them. A file reached only through an edge that loads when some code runs has no position.
 */
function runOrder(idx: ReachIndex, entry: RelPath, testLike: (path: RelPath) => boolean): RunOrder {
  const order: RunOrder = { files: new Map(), parts: new Map(), blocks: [], page: null, pageText: null };
  let n = 0;
  const seen = new Set<RelPath>();
  const visit = (root: RelPath): void => {
    if (seen.has(root) || testLike(root) || !idx.walked.has(root)) return;
    seen.add(root);
    const stack: { file: RelPath; next: { target: RelPath; at: SourceLocation | null }[]; i: number }[] = [{ file: root, next: staticTargetsAt(idx, root), i: 0 }];
    while (stack.length > 0) {
      const top = stack[stack.length - 1] as (typeof stack)[number];
      if (top.i < top.next.length) {
        const { target: t, at } = top.next[top.i++] as (typeof top.next)[number];
        // The importer's code written before a top-level require runs before the required module.
        if (at !== null) {
          const parts = order.parts.get(top.file) ?? [];
          parts.push({ until: at, pos: n++ });
          order.parts.set(top.file, parts);
        }
        if (seen.has(t) || testLike(t) || !idx.walked.has(t)) continue;
        seen.add(t);
        stack.push({ file: t, next: staticTargetsAt(idx, t), i: 0 });
      } else {
        order.files.set(top.file, n++);
        stack.pop();
      }
    }
  };
  if (!HTML_FILE.test(entry)) {
    visit(entry);
    return order;
  }
  order.page = entry;
  const text = idx.fs.readText(entry);
  if (text === null) return order;
  order.pageText = text;
  const slots = pageScripts(text).filter((b) => b.key !== null).sort((x, y) => (x.key as number) - (y.key as number));
  for (const b of slots) {
    // The element's own slot (an inline block, or a site at a script element such as a Loader Script).
    order.blocks.push({ script: b, pos: n++ });
    if (b.src !== null && !isRemote(b.src)) {
      const target = resolveFrom(idx.fs, dirOf(entry), b.src);
      if (target !== null) visit(target);
    }
  }
  return order;
}

function positionIn(o: RunOrder, at: SourceLocation): number | null {
  if (at.file === o.page) {
    if (o.pageText === null) return null;
    const block = blockAt(o.blocks.map((b) => b.script), o.pageText, at);
    return o.blocks.find((b) => b.script === block)?.pos ?? null;
  }
  const parts = o.parts.get(at.file);
  const part = parts?.find((p) => at.startLine < p.until.startLine || (at.startLine === p.until.startLine && at.startColumn < p.until.startColumn));
  return part?.pos ?? o.files.get(at.file) ?? null;
}

/**
 * The files of the entries whose imports reach `file` (all of them, not only the nearest one), with
 * the same edges and the same test-like exclusions as computeReachability; `lazyToo` also follows
 * edges that load only when some code runs.
 */
function entryFilesReaching(fs: TargetFs, files: readonly WalkedFile[], entries: readonly EntryPoint[], file: RelPath, lazyToo: boolean): Set<RelPath> {
  const out = new Set<RelPath>();
  if (testLikeOf(files)(file) || entries.length === 0) return out;
  const entryFiles = new Set<RelPath>();
  for (const e of entries) if (!testLikeOf(files)(e.file)) entryFiles.add(e.file);
  if (entryFiles.has(file)) out.add(file);
  const idx = indexFor(fs, files);
  if (!idx.walked.has(file)) return out;
  const seen = new Set<RelPath>([file]);
  let frontier: RelPath[] = [file];
  while (frontier.length > 0) {
    const next: RelPath[] = [];
    for (const current of frontier) {
      for (const { file: importer, kind } of importersOf(idx, current)) {
        if ((kind === "lazy" && !lazyToo) || seen.has(importer) || testLikeOf(files)(importer)) continue;
        seen.add(importer);
        if (entryFiles.has(importer)) out.add(importer);
        next.push(importer);
      }
    }
    frontier = next;
  }
  return out;
}

const LAZY_REASON = "loaded only through a dynamic import, a require() under a condition, or an import the scan could not confirm";

export function computeReachability(
  fs: TargetFs,
  files: readonly WalkedFile[],
  entries: readonly EntryPoint[],
  file: RelPath,
): Reachability {
  if (testLikeOf(files)(file)) return { status: "not-reached", entry: null, chain: [], reason: testLikeReason(file, layoutOf(files)) };
  const byFile = new Map<RelPath, EntryPoint>();
  for (const e of entries) if (!byFile.has(e.file) && !testLikeOf(files)(e.file)) byFile.set(e.file, e);
  const direct = byFile.get(file);
  if (direct !== undefined) return { status: "reached", entry: direct, chain: [file], reason: null };
  if (entries.length === 0) return { status: "unknown", entry: null, chain: [], reason: "no entry point was found in the target" };
  const idx = indexFor(fs, files);
  if (!idx.walked.has(file)) return { status: "unknown", entry: null, chain: [], reason: "the file is not part of the scanned tree" };
  const strict = nearestEntry(idx, byFile, file, false, testLikeOf(files));
  if (strict !== null) return { status: "reached", entry: strict.entry, chain: strict.chain, reason: null };
  // The one dynamic import that reaches: in the body of the function an entry's framework calls
  // (KbFrameworkFiles.entryFunction). The hop out of that entry is the import; its conditions go with
  // the result (entryCallOf).
  if (idx.entryCalls !== undefined) {
    const calls = (importer: RelPath, current: RelPath): EntryCall | null => {
      const e = byFile.get(importer);
      return e === undefined ? null : (entryCallTargets(idx, e)?.get(current) ?? null);
    };
    const viaCall = nearestEntry(idx, byFile, file, false, testLikeOf(files), (importer, current) => calls(importer, current) !== null);
    const call = viaCall === null ? null : calls(viaCall.chain[0] as RelPath, viaCall.chain[1] as RelPath);
    if (viaCall !== null && call !== null) {
      const r: Reachability = { status: "reached", entry: viaCall.entry, chain: viaCall.chain, reason: null };
      ENTRY_CALL.set(r, call);
      return r;
    }
    // Imported by an entry's function only on a runtime the project shows no entry for: why, in place of the general reason.
    const held = (importer: RelPath, current: RelPath): { why: string; lowers: boolean } | null => {
      const e = byFile.get(importer);
      return e === undefined ? null : entryCallHeld(idx, e, current);
    };
    const viaHeld = nearestEntry(idx, byFile, file, false, testLikeOf(files), (importer, current) => held(importer, current) !== null);
    const why = viaHeld === null ? null : held(viaHeld.chain[0] as RelPath, viaHeld.chain[1] as RelPath);
    // Held by a test read as fixed off or as touching the runtime: a call tied to a setup there is held with it.
    // Held only by a test not read: unknown as a scan that reads nothing of the function leaves it.
    if (why !== null) return why.lowers ? runtimeHeldReachability(why.why) : { status: "unknown", entry: null, chain: [], reason: why.why };
  }
  // Conditional reach never raises certainty: reached only through an edge
  // that loads when some code runs is "unknown", never "reached".
  if (nearestEntry(idx, byFile, file, true, testLikeOf(files)) !== null) return { status: "unknown", entry: null, chain: [], reason: LAZY_REASON };
  return { status: "not-reached", entry: null, chain: [], reason: "not imported from any entry point" };
}

/** Breadth first from the file towards its importers; the first entry found is the nearest one. */
function nearestEntry(
  idx: ReachIndex,
  byFile: ReadonlyMap<RelPath, EntryPoint>,
  file: RelPath,
  lazyToo: boolean,
  testLike: (path: RelPath) => boolean,
  entryCall?: (importer: RelPath, current: RelPath) => boolean,
): { entry: EntryPoint; chain: RelPath[] } | null {
  const parent = new Map<RelPath, RelPath>();
  const seen = new Set<RelPath>([file]);
  let frontier: RelPath[] = [file];
  while (frontier.length > 0) {
    const next: RelPath[] = [];
    for (const current of frontier) {
      for (const { file: importer, kind } of importersOf(idx, current)) {
        // A test-like importer is never a link in the chain (it is never reached itself).
        if ((kind === "lazy" && !lazyToo && entryCall?.(importer, current) !== true) || seen.has(importer) || testLike(importer)) continue;
        seen.add(importer);
        parent.set(importer, current);
        const entry = byFile.get(importer);
        if (entry !== undefined) {
          const chain: RelPath[] = [importer];
          for (let p = parent.get(importer); p !== undefined; p = parent.get(p)) chain.push(p);
          return { entry, chain };
        }
        next.push(importer);
      }
    }
    frontier = next.sort();
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Local modules named by a bare specifier

/** The workspace packages of the target: package.json `name` -> its directory (built once per walk). */
const WORKSPACES = new WeakMap<readonly WalkedFile[], Map<string, RelPath>>();

function workspacePackages(fs: TargetFs, files: readonly WalkedFile[]): Map<string, RelPath> {
  let map = WORKSPACES.get(files);
  if (map !== undefined) return map;
  map = new Map();
  for (const f of files) {
    if (baseOf(f.path) !== "package.json" || f.path === "package.json") continue;
    const json = readJson(fs, f.path) as { name?: unknown } | null;
    if (json !== null && typeof json === "object" && typeof json.name === "string" && json.name !== "" && !map.has(json.name)) map.set(json.name, dirOf(f.path));
  }
  WORKSPACES.set(files, map);
  return map;
}

/** Condition keys read from an `exports` target object, in order (never `types`: a declaration file). */
const EXPORT_CONDITIONS = ["source", "import", "module", "default", "require"];

/** The target strings of one `exports` value: a string, an array, or condition objects (nested). */
function exportTargetStrings(value: unknown, depth = 0): string[] {
  if (depth > 4) return [];
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap((v) => exportTargetStrings(v, depth + 1));
  if (value === null || typeof value !== "object") return [];
  const obj = value as Record<string, unknown>;
  return EXPORT_CONDITIONS.flatMap((k) => exportTargetStrings(obj[k], depth + 1));
}

/**
 * The targets a package's `exports` gives for the subpath `key` ("." or "./sub"): an exact key, else
 * the one-star patterns ("./dist/*") with the star replaced. A string or a condition object without
 * subpath keys stands for "." only.
 */
function exportTargets(exp: unknown, key: string): string[] {
  if (exp === null || exp === undefined) return [];
  if (typeof exp === "string" || Array.isArray(exp)) return key === "." ? exportTargetStrings(exp) : [];
  if (typeof exp !== "object") return [];
  const map = exp as Record<string, unknown>;
  const keys = Object.keys(map);
  if (!keys.some((k) => k.startsWith("."))) return key === "." ? exportTargetStrings(exp) : [];
  if (Object.prototype.hasOwnProperty.call(map, key)) return exportTargetStrings(map[key]);
  const out: string[] = [];
  // Longest prefix first, as Node orders pattern keys.
  for (const k of keys.filter((x) => x.split("*").length === 2).sort((a, b) => b.indexOf("*") - a.indexOf("*") || (a < b ? -1 : a > b ? 1 : 0))) {
    const star = k.indexOf("*");
    const prefix = k.slice(0, star);
    const suffix = k.slice(star + 1);
    if (key.length < prefix.length + suffix.length || !key.startsWith(prefix) || !key.endsWith(suffix)) continue;
    const middle = key.slice(prefix.length, key.length - suffix.length);
    for (const t of exportTargetStrings(map[k])) out.push(t.split("*").join(middle));
  }
  return out;
}

const BUILT_EXTENSION = /\.(?:d\.[cm]?ts|[cm]?js|jsx)$/;

/**
 * A build-output path of a workspace package mapped to its source: under the package's tsconfig
 * `outDir`, the same path under its `rootDir`, extension dropped so the source extensions are tried
 * (TypeScript's outDir/rootDir rule). Both must be written in that tsconfig.
 */
function sourceForBuildOutput(fs: TargetFs, dir: RelPath, target: string): RelPath | null {
  const json = readJson(fs, inDir(dir, "tsconfig.json")) as { compilerOptions?: { outDir?: unknown; rootDir?: unknown } } | null;
  const opts = json?.compilerOptions;
  if (typeof opts?.outDir !== "string" || typeof opts.rootDir !== "string") return null;
  const norm = (p: string): string => p.replace(/^\.\//, "").replace(/\/+$/, "");
  const outDir = norm(opts.outDir);
  const rootDir = norm(opts.rootDir);
  const rel = norm(target);
  if (outDir === "" || outDir === "." || outDir.startsWith("..") || rootDir.startsWith("..") || !rel.startsWith(`${outDir}/`)) return null;
  const rest = rel.slice(outDir.length + 1).replace(BUILT_EXTENSION, "");
  if (rest === "") return null;
  const source = rootDir === "" || rootDir === "." ? rest : `${rootDir}/${rest}`;
  return safeResolve(fs, inDir(dir, "package.json"), `./${source}`);
}

/**
 * The file a workspace package's entry names: for a subpath, its `exports` key, else the raw path;
 * for the package itself `source`, `module`, `main`, `exports["."]`, else its index file. A target
 * missing from the tree that lies under the package's tsconfig `outDir` is read from `rootDir`.
 */
function packageEntryFile(fs: TargetFs, dir: RelPath, sub: string): RelPath | null {
  const manifest = inDir(dir, "package.json");
  const json = readJson(fs, manifest) as Record<string, unknown> | null;
  const exp = json?.["exports"];
  const resolveTarget = (t: string): RelPath | null => {
    if (t === "" || isRemote(t)) return null;
    const spec = t.startsWith(".") ? t : `./${t}`;
    return safeResolve(fs, manifest, spec) ?? sourceForBuildOutput(fs, dir, spec);
  };
  if (sub !== "") {
    for (const t of exportTargets(exp, `./${sub}`)) {
      const r = resolveTarget(t);
      if (r !== null) return r;
    }
    return resolveTarget(`./${sub}`);
  }
  const fields: unknown[] = [json?.["source"], json?.["module"], json?.["main"], ...exportTargets(exp, ".")];
  for (const f of fields) {
    if (typeof f !== "string" || f === "") continue;
    const r = resolveTarget(f);
    if (r !== null) return r;
  }
  return safeResolve(fs, manifest, "./index") ?? safeResolve(fs, manifest, "./src/index");
}

/**
 * A resolver for bare specifiers that name a module of the target: a tsconfig/jsconfig path alias,
 * else a workspace package (a package.json of the target with that `name`). Packages from the
 * registry resolve to null. Used by the cross-file resolver only, so a named import through a local
 * module that re-exports the SDK (`export * from "<sdk>"`) is traced to the SDK.
 */
export function localModuleResolver(fs: TargetFs, files: readonly WalkedFile[]): (fromFile: RelPath, source: string) => RelPath | null {
  const idx = indexFor(fs, files);
  return (fromFile, source) => {
    if (source.startsWith(".") || source.startsWith("/") || source.startsWith("node:")) return null;
    const viaAlias = resolveSpecifier(idx, fromFile, source);
    if (viaAlias !== null) return viaAlias;
    const parts = source.split("/");
    const nameLen = source.startsWith("@") ? 2 : 1;
    const name = parts.slice(0, nameLen).join("/");
    const dir = workspacePackages(fs, files).get(name);
    if (dir === undefined) return null;
    return packageEntryFile(fs, dir, parts.slice(nameLen).join("/"));
  };
}

/** The files that import `file` (any edge, tests included), in source order, as computeReachability reads the edges. */
export function importingFiles(fs: TargetFs, files: readonly WalkedFile[], file: RelPath): RelPath[] {
  const idx = indexFor(fs, files);
  return idx.walked.has(file) ? importersOf(idx, file).map((i) => i.file) : [];
}

/**
 * Display only (the terminal's Check line): the files outside tests that import
 * `file`, as computeReachability reads the edges, each with the line its specifier is written on and
 * whether the edge loads only when some code runs. Never used to decide anything.
 */
export function importersForDisplay(fs: TargetFs, files: readonly WalkedFile[], file: RelPath): { file: RelPath; line: number | null; lazy: boolean }[] {
  const idx = indexFor(fs, files);
  if (!idx.walked.has(file)) return [];
  const testLike = testLikeOf(files);
  const specsTo = new Map<RelPath, string[]>();
  for (const stem of stemsOf(file)) {
    for (const { file: importer, spec } of segmentIndex(idx).get(stem) ?? []) {
      if (importer === file || resolveSpecifier(idx, importer, spec) !== file) continue;
      specsTo.set(importer, [...(specsTo.get(importer) ?? []), spec]);
    }
  }
  return importersOf(idx, file)
    .filter((i) => !testLike(i.file))
    .map((i) => {
      const lines = (fs.readText(i.file) ?? "").split("\n");
      const specs = specsTo.get(i.file) ?? [];
      const at = lines.findIndex((l) => specs.some((s) => l.includes(`"${s}"`) || l.includes(`'${s}'`) || l.includes(`\`${s}\``)));
      return { file: i.file, line: at === -1 ? null : at + 1, lazy: i.kind === "lazy" };
    });
}
