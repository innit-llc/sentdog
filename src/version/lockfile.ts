// Lockfile reading.
//
// Contract:
// - Reads npm v1-v3 (package-lock.json, npm-shrinkwrap.json), yarn v1 and berry (yarn.lock),
//   pnpm 5.4-9, the two-document form of 10 and later, lockfile format 13.0 (pnpm-lock.yaml), and
//   bun.lock. bun.lockb is binary: recorded as unread, versions fall back to the range.
// - No YAML library: a line reader for the subset these files use (lock-text.ts).
// - A lockfile that cannot be read goes to `problems` (and so to filesNotRead); never throws.
// - A format this file does not know (npm 4, pnpm 5.3 or 7.0, bun.lock 0, ...) is a problem too:
//   reading it with the nearest known reader could give a wrong version, and a wrong version
//   gives a wrong default at the highest certainty. The range is used instead.
// - Only registry versions become rows: links, workspace packages, git, file and tarball
//   installs, and aliases to another package name are left out (the package under that name is
//   not the one the knowledge base describes).
//
// Beyond the contract (see LockfileDetail): the importers each lockfile knows and every installed
// package with its resolved dependencies, which resolvePackageVersion and kbLookupKey use.

import type { FileNotRead, InstalledPackage, LockfileIndex, PackageManager, RelPath, TargetFs, WalkedFile } from "../types.ts";
import {
  type Block,
  type JsonObject,
  type JsonValue,
  isObject,
  nameOfSpecifier,
  readBlocks,
  readLooseJson,
  splitDocuments,
  splitSpecifiers,
} from "./lock-text.ts";
import { compareVersions, parseVersion, satisfiesNpm } from "./semver.ts";

export type { InstalledPackage } from "../types.ts";

/** LockfileIndex plus what this group's own functions need. Returned by buildLockfileIndex. */
export interface LockfileDetail extends LockfileIndex {
  /** The importers (workspace directories relative to the lockfile, "" for its own) each lockfile knows. Sorted. */
  importers: readonly { lockfile: RelPath; importer: RelPath }[];
  /** Every installed registry package, sorted by lockfile, package, version, line. */
  installed: readonly InstalledPackage[];
}

/** The detail tables, when the index came from buildLockfileIndex; null for a hand-made index. */
export function lockfileDetail(index: LockfileIndex): LockfileDetail | null {
  const d = index as Partial<LockfileDetail>;
  return Array.isArray(d.importers) && Array.isArray(d.installed) ? (index as LockfileDetail) : null;
}

export const LOCKFILE_NAMES: Readonly<Record<string, PackageManager>> = {
  "package-lock.json": "npm",
  "npm-shrinkwrap.json": "npm",
  "yarn.lock": "yarn",
  "pnpm-lock.yaml": "pnpm",
  "bun.lock": "bun",
  "bun.lockb": "bun",
};

export function basename(p: RelPath): string {
  const i = p.lastIndexOf("/");
  return i < 0 ? p : p.slice(i + 1);
}

export function dirname(p: RelPath): RelPath {
  const i = p.lastIndexOf("/");
  return i < 0 ? "" : p.slice(0, i);
}

const joinRel = (a: RelPath, b: RelPath): RelPath => (a === "" ? b : b === "" ? a : `${a}/${b}`);

/** True when `dir` is `base` or inside it (both target-relative). */
export function isWithin(base: RelPath, dir: RelPath): boolean {
  return base === "" || dir === base || dir.startsWith(`${base}/`);
}

export function relativeTo(base: RelPath, dir: RelPath): RelPath {
  return base === "" ? dir : dir === base ? "" : dir.slice(base.length + 1);
}

// ---------------------------------------------------------------------------------------------
// One parsed lockfile

interface Row {
  importer: RelPath;
  package: string;
  version: string;
  line: number | null;
}
interface Node {
  package: string;
  version: string;
  line: number | null;
  deps: { package: string; version: string }[];
}
interface Parsed {
  manager: PackageManager;
  formatVersion: string;
  importers: RelPath[];
  rows: Row[];
  nodes: Node[];
}
type Problem = { reason: FileNotRead["reason"]; detail: string; line: number | null };
type ReadOutcome = Parsed | { problem: Problem };

const isRegistryVersion = (v: unknown): v is string => typeof v === "string" && parseVersion(v) !== null;

function strings(v: JsonValue | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (isObject(v)) for (const [k, x] of Object.entries(v)) if (typeof x === "string") out[k] = x;
  return out;
}

/** Declared dependency names and ranges of a package.json-like object (what an importer installs). */
function declared(o: JsonObject): Record<string, string> {
  return { ...strings(o.optionalDependencies), ...strings(o.devDependencies), ...strings(o.dependencies) };
}

// --- npm ---------------------------------------------------------------------------------------

function readNpm(text: string): ReadOutcome {
  const parsed = readLooseJson(text);
  if (!parsed.ok) return { problem: { reason: "syntax-error", detail: `lockfile syntax error: ${parsed.message}`, line: parsed.line } };
  const root = parsed.value;
  if (!isObject(root)) return { problem: { reason: "syntax-error", detail: "lockfile is not a JSON object", line: 1 } };
  const lv = root.lockfileVersion;
  if (lv === 1) return readNpmV1(root, parsed.lineOf);
  if ((lv === 2 || lv === 3) && isObject(root.packages)) return readNpmPackages(root.packages, String(lv), parsed.lineOf);
  return { problem: { reason: "unsupported-language", detail: `npm lockfile version ${String(lv)} is not read (1 to 3 are)`, line: 1 } };
}

function npmName(key: string): string {
  const i = key.lastIndexOf("node_modules/");
  return key.slice(i + "node_modules/".length);
}

function readNpmPackages(packages: JsonObject, formatVersion: string, lineOf: (o: JsonObject, k: string) => number | null): Parsed {
  const importers: RelPath[] = [""];
  const rows: Row[] = [];
  const nodes: Node[] = [];
  const versionAt = new Map<string, string>();
  for (const [key, entry] of Object.entries(packages)) {
    if (!isObject(entry) || key === "" || !key.includes("node_modules/")) {
      if (key !== "" && isObject(entry) && entry.link !== true) importers.push(key);
      continue;
    }
    if (entry.link === true) continue;
    const name = npmName(key);
    if (typeof entry.name === "string" && entry.name !== name) continue; // alias to another package
    if (!isRegistryVersion(entry.version)) continue;
    versionAt.set(key, entry.version);
  }
  for (const [key, version] of versionAt) {
    const entry = packages[key] as JsonObject;
    const name = npmName(key);
    const first = key.indexOf("node_modules/");
    const importer = first === 0 ? "" : key.slice(0, first - 1);
    const nested = key.slice(first + "node_modules/".length).includes("/node_modules/");
    const line = lineOf(packages, key);
    if (!nested) rows.push({ importer, package: name, version, line });
    const deps: Node["deps"] = [];
    const wanted = { ...strings(entry.peerDependencies), ...declared(entry) };
    for (const dep of Object.keys(wanted)) {
      // Node's resolution: <dir>/node_modules/<dep> for the package's own directory and every parent.
      const segments = key.split("/");
      for (let n = segments.length; n >= 0; n--) {
        if (n > 0 && segments[n - 1] === "node_modules") continue;
        const candidate = joinRel(segments.slice(0, n).join("/"), `node_modules/${dep}`);
        const found = versionAt.get(candidate);
        if (found !== undefined) {
          deps.push({ package: dep, version: found });
          break;
        }
        if (packages[candidate] !== undefined) break; // present but not a registry version
      }
    }
    nodes.push({ package: name, version, line, deps });
  }
  return { manager: "npm", formatVersion, importers, rows, nodes };
}

function readNpmV1(root: JsonObject, lineOf: (o: JsonObject, k: string) => number | null): Parsed {
  const rows: Row[] = [];
  const nodes: Node[] = [];
  const visit = (deps: JsonObject, chain: JsonObject[], top: boolean): void => {
    for (const [name, entry] of Object.entries(deps)) {
      if (!isObject(entry)) continue;
      const nestedDeps = isObject(entry.dependencies) ? entry.dependencies : null;
      let version: string | null = null;
      const written: JsonValue | undefined = entry.version;
      if (typeof written === "string" && parseVersion(written) !== null) version = written;
      else if (typeof written === "string" && written.startsWith("npm:")) {
        const spec = written.slice(4);
        if (nameOfSpecifier(spec) === name && isRegistryVersion(spec.slice(name.length + 1))) version = spec.slice(name.length + 1);
      }
      if (version !== null) {
        const line = lineOf(deps, name);
        if (top) rows.push({ importer: "", package: name, version, line });
        const resolved: Node["deps"] = [];
        const scopes = nestedDeps === null ? [...chain] : [nestedDeps, ...chain];
        for (const dep of Object.keys(strings(entry.requires))) {
          for (const scope of scopes) {
            const hit = scope[dep];
            if (isObject(hit)) {
              if (isRegistryVersion(hit.version)) resolved.push({ package: dep, version: hit.version });
              break;
            }
          }
        }
        nodes.push({ package: name, version, line, deps: resolved });
      }
      if (nestedDeps !== null) visit(nestedDeps, [nestedDeps, ...chain], false);
    }
  };
  if (isObject(root.dependencies)) visit(root.dependencies, [root.dependencies], true);
  return { manager: "npm", formatVersion: "1", importers: [""], rows, nodes };
}

// --- yarn ---------------------------------------------------------------------------------------

interface YarnEntry {
  specs: string[];
  version: string | null;
  /** Name from `resolution` (berry), else from the first specifier. */
  name: string | null;
  line: number;
  deps: Record<string, string>;
  soft: boolean;
  resolution: string | null;
}

function yarnEntries(root: Block): YarnEntry[] {
  const out: YarnEntry[] = [];
  for (const [header, block] of root.children) {
    if (header === "__metadata") continue;
    const specs = splitSpecifiers(header);
    const resolution = block.children.get("resolution")?.value ?? null;
    const first = specs[0] ?? "";
    const specName = nameOfSpecifier(first);
    let name = resolution !== null ? nameOfSpecifier(resolution) : specName;
    if (resolution === null && specName !== null) {
      // yarn v1 alias "local@npm:real@^1": the entry is the real package.
      const range = first.slice(specName.length + 1);
      const inner = range.startsWith("npm:") ? nameOfSpecifier(range.slice(4)) : null;
      if (inner !== null) name = inner;
    }
    const deps: Record<string, string> = {};
    for (const section of ["dependencies", "optionalDependencies"]) {
      for (const [dep, b] of block.children.get(section)?.children ?? []) if (b.value !== null) deps[dep] = b.value;
    }
    // Workspace, portal and link entries (linkType: soft) are not registry installs.
    const soft = block.children.get("linkType")?.value === "soft" || specs.some((x) => /@(workspace|portal|link):/.test(x));
    out.push({ specs, version: soft ? null : (block.children.get("version")?.value ?? null), name, line: block.line, deps, soft, resolution });
  }
  return out;
}

/** Glob of a workspaces entry ("packages/*", "apps/**") -> RegExp over directory paths. */
function workspaceGlob(pattern: string): RegExp | null {
  let p = pattern.trim().replace(/^\.\//, "").replace(/\/+$/, "");
  if (p === "" || p.startsWith("!")) return null;
  let re = "";
  for (let i = 0; i < p.length; i++) {
    const c = p[i] as string;
    if (c === "*" && p[i + 1] === "*") {
      re += ".*";
      i++;
    } else if (c === "*") re += "[^/]*";
    else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
}

function readYarn(text: string, fs: TargetFs, file: RelPath, packageJsons: readonly RelPath[]): ReadOutcome {
  const doc = splitDocuments(text)[0] ?? { firstLine: 1, text: "" };
  const root = readBlocks(doc, "yarn");
  const meta = root.children.get("__metadata");
  const berry = meta !== undefined;
  const formatVersion = berry ? (meta.children.get("version")?.value ?? "") : "1";
  if (!berry && !/^# yarn lockfile v1\s*$/m.test(text)) {
    return { problem: { reason: "unsupported-language", detail: "yarn.lock without a v1 header or berry metadata is not read", line: 1 } };
  }
  if (berry && !/^\d+$/.test(formatVersion)) {
    return { problem: { reason: "syntax-error", detail: "yarn.lock berry metadata has no readable version", line: meta.line } };
  }
  const entries = yarnEntries(root);
  const bySpec = new Map<string, YarnEntry>();
  for (const e of entries) for (const s of e.specs) bySpec.set(s, e);
  const lookup = (dep: string, range: string): YarnEntry | null =>
    bySpec.get(`${dep}@${range}`) ?? (berry ? bySpec.get(`${dep}@npm:${range}`) ?? null : null);
  const versionFor = (dep: string, range: string): { version: string; line: number } | null => {
    const e = lookup(dep, range);
    if (e === null || e.name !== dep || !isRegistryVersion(e.version)) return null;
    return { version: e.version, line: e.line };
  };

  const rows: Row[] = [];
  const importers: RelPath[] = [];
  const dir = dirname(file);
  if (berry) {
    for (const e of entries) {
      // The resolution names the workspace's path; a specifier may be a range ("shared@workspace:^").
      const ws = e.resolution !== null && e.resolution.includes("@workspace:") ? e.resolution : undefined;
      if (ws === undefined) continue;
      const wsPath = ws.slice(ws.indexOf("@workspace:") + "@workspace:".length).replace(/^\.\/?/, "").replace(/\/+$/, "");
      importers.push(wsPath);
      for (const [dep, range] of Object.entries(e.deps)) {
        const hit = versionFor(dep, range);
        if (hit !== null) rows.push({ importer: wsPath, package: dep, version: hit.version, line: hit.line });
      }
    }
  } else {
    // yarn v1 does not name the workspaces: read them from the root package.json beside the lockfile.
    const rootPj = readJsonObject(fs, joinRel(dir, "package.json"));
    if (rootPj !== null) {
      const ws = rootPj.workspaces;
      const patterns = Array.isArray(ws) ? ws : isObject(ws) && Array.isArray(ws.packages) ? ws.packages : [];
      const globs = patterns.flatMap((p) => (typeof p === "string" ? [workspaceGlob(p)] : [])).filter((g): g is RegExp => g !== null);
      const dirs = new Set<RelPath>([""]);
      for (const pj of packageJsons) {
        const d = dirname(pj);
        if (d !== dir && isWithin(dir, d) && globs.some((g) => g.test(relativeTo(dir, d)))) dirs.add(relativeTo(dir, d));
      }
      for (const importer of [...dirs].sort()) {
        const pj = importer === "" ? rootPj : readJsonObject(fs, joinRel(joinRel(dir, importer), "package.json"));
        if (pj === null) continue;
        importers.push(importer);
        for (const [dep, range] of Object.entries(declared(pj))) {
          const hit = versionFor(dep, range);
          if (hit !== null) rows.push({ importer, package: dep, version: hit.version, line: hit.line });
        }
      }
    }
  }
  const nodes: Node[] = [];
  for (const e of entries) {
    if (e.name === null || !isRegistryVersion(e.version)) continue;
    const deps: Node["deps"] = [];
    for (const [dep, range] of Object.entries(e.deps)) {
      const hit = versionFor(dep, range);
      if (hit !== null) deps.push({ package: dep, version: hit.version });
    }
    nodes.push({ package: e.name, version: e.version, line: e.line, deps });
  }
  return { manager: "yarn", formatVersion, importers, rows, nodes };
}

// --- pnpm ---------------------------------------------------------------------------------------

type PnpmStyle = "5" | "6";

/** A pnpm version reference -> { name?, version } without peer suffixes; null for links and non-registry installs. */
function pnpmRef(ref: string, style: PnpmStyle): { name: string | null; version: string } | null {
  let r = ref.trim();
  if (r.startsWith("link:") || r.startsWith("file:") || r.startsWith("workspace:")) return null;
  if (style === "5") {
    if (r.startsWith("/")) {
      const key = pnpmKey(r, style);
      return key === null ? null : { name: key.name, version: key.version };
    }
    r = r.replace(/_.*$/, "");
  } else {
    r = r.replace(/\(.*$/, "").replace(/^\//, "");
    const at = r.indexOf("@", r.startsWith("@") ? 1 : 0);
    if (at > 0) {
      const name = r.slice(0, at);
      const version = r.slice(at + 1);
      return isRegistryVersion(version) ? { name, version } : null;
    }
  }
  return isRegistryVersion(r) ? { name: null, version: r } : null;
}

/** A key of `packages:` / `snapshots:` -> name and version; null for other registries and non-registry keys. */
function pnpmKey(key: string, style: PnpmStyle): { name: string; version: string } | null {
  let k = key.trim();
  if (style === "5") {
    if (!k.startsWith("/")) return null;
    const seg = k.slice(1).split("/");
    const scoped = (seg[0] ?? "").startsWith("@");
    const name = scoped ? `${seg[0]}/${seg[1]}` : (seg[0] ?? "");
    const version = (scoped ? seg[2] : seg[1])?.replace(/_.*$/, "") ?? "";
    if (seg.length !== (scoped ? 3 : 2)) return null;
    return isRegistryVersion(version) ? { name, version } : null;
  }
  k = k.replace(/^\//, "").replace(/\(.*$/, "");
  const at = k.indexOf("@", k.startsWith("@") ? 1 : 0);
  if (at <= 0) return null;
  const version = k.slice(at + 1);
  return isRegistryVersion(version) ? { name: k.slice(0, at), version } : null;
}

const PNPM_SECTIONS = ["dependencies", "devDependencies", "optionalDependencies"];

function pnpmYamlDoc(root: Block, lv: string, firstDocLine: number): Parsed {
  const style: PnpmStyle = lv.startsWith("5.") ? "5" : "6";
  const rows: Row[] = [];
  const importers: RelPath[] = [];
  const importerBlocks: [RelPath, Block][] = [];
  const imp = root.children.get("importers");
  if (imp !== undefined) {
    for (const [path, block] of imp.children) importerBlocks.push([path === "." ? "" : path.replace(/^\.\//, ""), block]);
  } else importerBlocks.push(["", root]);
  for (const [importer, block] of importerBlocks) {
    importers.push(importer);
    for (const section of PNPM_SECTIONS) {
      for (const [dep, b] of block.children.get(section)?.children ?? []) {
        const ref = b.value ?? b.children.get("version")?.value ?? null;
        if (ref === null) continue;
        const parsed = pnpmRef(ref, style);
        if (parsed === null || (parsed.name !== null && parsed.name !== dep)) continue;
        rows.push({ importer, package: dep, version: parsed.version, line: b.line });
      }
    }
  }
  const nodes = new Map<string, Node>();
  for (const sectionName of ["packages", "snapshots"]) {
    for (const [key, block] of root.children.get(sectionName)?.children ?? []) {
      const parsed = pnpmKey(key, style);
      if (parsed === null) continue;
      const id = `${parsed.name}@${parsed.version}@${key}`;
      const node = nodes.get(id) ?? { package: parsed.name, version: parsed.version, line: block.line, deps: [] };
      for (const section of ["dependencies", "optionalDependencies"]) {
        for (const [dep, b] of block.children.get(section)?.children ?? []) {
          const ref = b.value === null ? null : pnpmRef(b.value, style);
          if (ref !== null && (ref.name === null || ref.name === dep)) node.deps.push({ package: dep, version: ref.version });
        }
      }
      nodes.set(id, node);
    }
  }
  void firstDocLine;
  return { manager: "pnpm", formatVersion: lv, importers, rows, nodes: [...nodes.values()] };
}

function pnpmJsonDoc(root: JsonObject, lv: string, lineOf: (o: JsonObject, k: string) => number | null): Parsed {
  const packages = isObject(root.packages) ? root.packages : (Object.create(null) as JsonObject);
  const versionsOf = new Map<string, { version: string; key: string }[]>();
  const nodes: Node[] = [];
  for (const [key, entry] of Object.entries(packages)) {
    const parsed = pnpmKey(key, "6");
    if (parsed === null) continue;
    const list = versionsOf.get(parsed.name) ?? [];
    list.push({ version: parsed.version, key });
    versionsOf.set(parsed.name, list);
    const deps: Node["deps"] = [];
    if (isObject(entry)) {
      for (const [dep, ref] of Object.entries({ ...strings(entry.optionalDependencies), ...strings(entry.dependencies) })) {
        const r = pnpmRef(ref, "6");
        if (r !== null && (r.name === null || r.name === dep)) deps.push({ package: dep, version: r.version });
      }
    }
    nodes.push({ package: parsed.name, version: parsed.version, line: lineOf(packages, key), deps });
  }
  const settings = isObject(root.settings) ? root.settings : null;
  const catalogs = settings !== null && isObject(settings.catalogs) ? settings.catalogs : isObject(root.catalogs) ? root.catalogs : null;
  const installedVersion = (dep: string, version: string): { key: string } | null =>
    (versionsOf.get(dep) ?? []).find((x) => x.version === version) ?? null;

  const resolve = (dep: string, spec: JsonValue): { version: string; key: string } | null => {
    if (isObject(spec)) {
      const r = typeof spec.version === "string" ? pnpmRef(spec.version, "6") : null;
      if (r === null || (r.name !== null && r.name !== dep)) return null;
      const hit = installedVersion(dep, r.version);
      return hit === null ? null : { version: r.version, key: hit.key };
    }
    if (typeof spec !== "string") return null;
    if (spec.startsWith("catalog:")) {
      const catalog = catalogs?.[spec.slice("catalog:".length) || "default"];
      const entry = isObject(catalog) ? catalog[dep] : undefined;
      const ref = typeof entry === "string" ? entry : isObject(entry) && typeof entry.version === "string" ? entry.version : null;
      const r = ref === null ? null : pnpmRef(ref.replace(/^npm:/, ""), "6");
      if (r === null || (r.name !== null && r.name !== dep)) return null;
      const hit = installedVersion(dep, r.version);
      return hit === null ? null : { version: r.version, key: hit.key };
    }
    // A plain specifier: the one installed version of the package that satisfies it, if exactly one.
    const candidates = (versionsOf.get(dep) ?? []).filter((x) => satisfiesNpm(x.version, spec) === true);
    const distinct = [...new Set(candidates.map((c) => c.version))];
    return distinct.length === 1 ? (candidates[0] ?? null) : null;
  };

  const rows: Row[] = [];
  const importers: RelPath[] = [];
  const projects = isObject(root.projects) ? root.projects : isObject(root.importers) ? root.importers : null;
  for (const [path, project] of Object.entries(projects ?? {})) {
    if (!isObject(project)) continue;
    const importer = path === "." ? "" : path.replace(/^\.\//, "");
    importers.push(importer);
    for (const section of PNPM_SECTIONS) {
      const deps = project[section];
      if (!isObject(deps)) continue;
      for (const [dep, spec] of Object.entries(deps)) {
        const hit = resolve(dep, spec);
        if (hit !== null) rows.push({ importer, package: dep, version: hit.version, line: lineOf(deps, dep) });
      }
    }
  }
  return { manager: "pnpm", formatVersion: lv, importers, rows, nodes };
}

const PNPM_ENV_SECTIONS = new Set(["configDependencies", "packageManagerDependencies"]);

function readPnpm(text: string): ReadOutcome {
  const docs = splitDocuments(text);
  let main: ReadOutcome | null = null;
  let lastProblem: Problem | null = null;
  for (const doc of docs) {
    if (doc.text.trimStart().startsWith("{")) {
      const parsed = readLooseJson(doc.text, doc.firstLine - 1);
      if (!parsed.ok) {
        lastProblem = { reason: "syntax-error", detail: `lockfile syntax error: ${parsed.message}`, line: parsed.line };
        continue;
      }
      if (!isObject(parsed.value)) continue;
      const lv = parsed.value.lockfileVersion;
      const lvs = typeof lv === "number" ? lv.toFixed(1) : typeof lv === "string" ? lv : "";
      if (!/^13\.\d+$/.test(lvs)) {
        lastProblem = { reason: "unsupported-language", detail: `pnpm lockfile format ${lvs || "(none)"} is not read`, line: doc.firstLine };
        continue;
      }
      main = pnpmJsonDoc(parsed.value, lvs, parsed.lineOf);
      continue;
    }
    const root = readBlocks(doc);
    const lv = root.children.get("lockfileVersion")?.value ?? null;
    if (lv === null) continue;
    // pnpm 10 and later: an environment document (pnpm itself, config dependencies) comes first.
    const importers = root.children.get("importers");
    const sectionKeys = importers === undefined ? [] : [...importers.children.values()].flatMap((b) => [...b.children.keys()]);
    const isEnv = sectionKeys.length > 0 && sectionKeys.every((k) => PNPM_ENV_SECTIONS.has(k));
    if (isEnv) continue;
    if (lv !== "5.4" && !/^6\.\d+$/.test(lv) && !/^9\.\d+$/.test(lv)) {
      lastProblem = {
        reason: "unsupported-language",
        detail: `pnpm lockfile format ${lv} is not read (5.4, 6.x, 9.x and 13.x are)`,
        line: root.children.get("lockfileVersion")?.line ?? doc.firstLine,
      };
      continue;
    }
    main = pnpmYamlDoc(root, lv, doc.firstLine);
  }
  if (main !== null) return main;
  return { problem: lastProblem ?? { reason: "syntax-error", detail: "pnpm lockfile has no lockfileVersion", line: 1 } };
}

// --- bun ----------------------------------------------------------------------------------------

/** "@a/b/c/@d/e" -> ["@a/b", "c", "@d/e"]: the package names of a bun.lock packages key. */
function bunSegments(key: string): string[] {
  const parts = key.split("/");
  const out: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i] as string;
    if (p.startsWith("@") && i + 1 < parts.length) {
      out.push(`${p}/${parts[i + 1]}`);
      i++;
    } else out.push(p);
  }
  return out;
}

function readBun(text: string): ReadOutcome {
  const parsed = readLooseJson(text);
  if (!parsed.ok) return { problem: { reason: "syntax-error", detail: `lockfile syntax error: ${parsed.message}`, line: parsed.line } };
  const root = parsed.value;
  if (!isObject(root)) return { problem: { reason: "syntax-error", detail: "lockfile is not an object", line: 1 } };
  if (root.lockfileVersion !== 1) {
    return { problem: { reason: "unsupported-language", detail: `bun.lock version ${String(root.lockfileVersion)} is not read (1 is)`, line: 1 } };
  }
  const packages = isObject(root.packages) ? root.packages : (Object.create(null) as JsonObject);
  const installedAt = new Map<string, { name: string; version: string }>();
  for (const [key, entry] of Object.entries(packages)) {
    if (!Array.isArray(entry) || typeof entry[0] !== "string") continue;
    const spec = entry[0];
    const at = spec.lastIndexOf("@");
    if (at <= 0) continue;
    const name = spec.slice(0, at);
    const version = spec.slice(at + 1);
    const segs = bunSegments(key);
    if (name !== segs[segs.length - 1] || !isRegistryVersion(version)) continue;
    installedAt.set(key, { name, version });
  }
  const resolveFrom = (segs: string[], dep: string): { version: string; key: string } | null => {
    for (let n = segs.length; n >= 0; n--) {
      const key = [...segs.slice(0, n), dep].join("/");
      const hit = installedAt.get(key);
      if (hit !== undefined) return { version: hit.version, key };
      if (packages[key] !== undefined) return null;
    }
    return null;
  };
  const nodes: Node[] = [];
  for (const [key, hit] of installedAt) {
    const entry = packages[key] as JsonValue[];
    const meta = entry.find((x, i) => i > 0 && isObject(x));
    const deps: Node["deps"] = [];
    if (isObject(meta)) {
      for (const dep of Object.keys({ ...strings(meta.peerDependencies), ...declared(meta) })) {
        const r = resolveFrom(bunSegments(key), dep);
        if (r !== null) deps.push({ package: dep, version: r.version });
      }
    }
    nodes.push({ package: hit.name, version: hit.version, line: parsed.lineOf(packages, key), deps });
  }
  const rows: Row[] = [];
  const importers: RelPath[] = [];
  const workspaces = isObject(root.workspaces) ? root.workspaces : (Object.create(null) as JsonObject);
  for (const [path, ws] of Object.entries(workspaces)) {
    if (!isObject(ws)) continue;
    importers.push(path);
    const wsName = typeof ws.name === "string" ? ws.name : null;
    for (const dep of Object.keys(declared(ws))) {
      const scope = path === "" || wsName === null ? [] : bunSegments(wsName);
      const r = resolveFrom(scope, dep);
      if (r !== null) rows.push({ importer: path, package: dep, version: r.version, line: parsed.lineOf(packages, r.key) });
    }
  }
  return { manager: "bun", formatVersion: "bun-1", importers, rows, nodes };
}

// ---------------------------------------------------------------------------------------------

const jsonCache = new WeakMap<TargetFs, Map<RelPath, JsonObject | null>>();

/** A JSON object file read through the target boundary (cached per TargetFs); null when absent or unreadable. */
export function readJsonObject(fs: TargetFs, path: RelPath): JsonObject | null {
  let cache = jsonCache.get(fs);
  if (cache === undefined) {
    cache = new Map();
    jsonCache.set(fs, cache);
  }
  if (cache.has(path)) return cache.get(path) ?? null;
  const text = fs.exists(path) ? fs.readText(path) : null;
  let value: JsonObject | null = null;
  if (text !== null) {
    const parsed = readLooseJson(text);
    if (parsed.ok && isObject(parsed.value)) value = parsed.value;
  }
  cache.set(path, value);
  return value;
}

export function buildLockfileIndex(fs: TargetFs, files: readonly WalkedFile[]): LockfileIndex {
  const lockfiles: { dir: RelPath; file: RelPath; manager: PackageManager; formatVersion: string }[] = [];
  const entries: { lockfile: RelPath; importer: RelPath; package: string; version: string; line: number | null }[] = [];
  const problems: FileNotRead[] = [];
  const importers: { lockfile: RelPath; importer: RelPath }[] = [];
  const installed: InstalledPackage[] = [];
  const packageJsons = files.filter((f) => basename(f.path) === "package.json").map((f) => f.path);

  for (const f of files) {
    const name = basename(f.path);
    const manager = LOCKFILE_NAMES[name];
    if (manager === undefined) continue;
    const problem = (p: Problem): void => {
      problems.push({ file: f.path, reason: p.reason, detail: p.detail, line: p.line, column: null });
    };
    if (name === "bun.lockb") {
      problem({ reason: "unsupported-language", detail: "bun.lockb is a binary lockfile and is not read; versions come from the package.json range", line: null });
      continue;
    }
    const text = fs.readText(f.path);
    if (text === null) {
      const reason = fs.refusal(f.path) ?? "unreadable";
      problem({ reason, detail: reason === "not-utf8" ? "lockfile is not UTF-8 text" : "lockfile could not be read", line: null });
      continue;
    }
    let outcome: ReadOutcome;
    try {
      if (manager === "npm") outcome = readNpm(text);
      else if (manager === "yarn") outcome = readYarn(text, fs, f.path, packageJsons);
      else if (manager === "pnpm") outcome = readPnpm(text);
      else outcome = readBun(text);
    } catch {
      outcome = { problem: { reason: "syntax-error", detail: "lockfile could not be parsed", line: null } };
    }
    if ("problem" in outcome) {
      problem(outcome.problem);
      continue;
    }
    lockfiles.push({ dir: dirname(f.path), file: f.path, manager: outcome.manager, formatVersion: outcome.formatVersion });
    const seenRows = new Set<string>();
    for (const r of outcome.rows) {
      const k = `${r.importer}\0${r.package}\0${r.version}`;
      if (seenRows.has(k)) continue;
      seenRows.add(k);
      entries.push({ lockfile: f.path, ...r });
    }
    for (const imp of new Set(outcome.importers)) importers.push({ lockfile: f.path, importer: imp });
    for (const n of outcome.nodes) {
      const deps = [...new Map(n.deps.map((d) => [`${d.package}\0${d.version}`, d])).values()].sort(
        (a, b) => cmp(a.package, b.package) || compareVersions(a.version, b.version),
      );
      installed.push({ lockfile: f.path, package: n.package, version: n.version, line: n.line, dependencies: deps });
    }
  }

  lockfiles.sort((a, b) => cmp(a.dir, b.dir) || cmp(a.file, b.file));
  entries.sort(
    (a, b) => cmp(a.lockfile, b.lockfile) || cmp(a.importer, b.importer) || cmp(a.package, b.package) || compareVersions(a.version, b.version),
  );
  problems.sort((a, b) => cmp(a.file, b.file) || (a.line ?? 0) - (b.line ?? 0));
  importers.sort((a, b) => cmp(a.lockfile, b.lockfile) || cmp(a.importer, b.importer));
  installed.sort(
    (a, b) =>
      cmp(a.lockfile, b.lockfile) || cmp(a.package, b.package) || compareVersions(a.version, b.version) || (a.line ?? 0) - (b.line ?? 0),
  );
  const detail: LockfileDetail = { lockfiles, entries, problems, importers, installed };
  return detail;
}

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
