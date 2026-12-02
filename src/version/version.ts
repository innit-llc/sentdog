// The version of an SDK package for a given source file.
//
//
// Contract:
// - From the nearest package.json above `fromFile` and the lockfile that covers it (importer
//   matching for workspaces). Exact version when the lockfile says; otherwise a "range" source.
// - versionFromScriptUrl reads the version in a CDN URL; an unversioned or "latest" URL gives a
//   "latest" source (the latest as of the knowledge base's check date).
//
// How the directory walk works (Node's own resolution, read from the lockfiles):
// - From the file's directory up to the target root, the first directory with a lockfile row for
//   the package (the importer at that directory, in a lockfile at or above it; the deepest
//   lockfile first) gives the version.
// - A package.json that declares the package and is not an npm workspace stops the walk with a
//   range: its install is not in any lockfile that was read. (npm hoists workspace installs to the
//   root, so for an npm workspace the walk goes on.) A package.json that does not declare the
//   package is passed, as Node passes it.
// - Without a lockfile row, a range that pins one exact version ("1.2.3") gives that version,
//   unless an override or resolution in a package.json on the way names the package.
// - Two lockfiles in one directory that disagree give an unknown version, never a pick.
// - `range` is the range in the nearest package.json that declares the package. For a CDN URL
//   with only a major version ("/v5/"), `range` is that major ("5.x") and `version` is null.

import type { LockfileIndex, PackageVersion, RelPath, SourceLocation, TargetFs } from "../types.ts";
import { type JsonObject, type JsonValue, isObject } from "./lock-text.ts";
import { LOCKFILE_NAMES, basename, dirname, isWithin, lockfileDetail, readJsonObject, relativeTo } from "./lockfile.ts";
import { exactVersionOf, parseVersion } from "./semver.ts";

const DEP_FIELDS = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"] as const;

function declaredRange(pj: JsonObject, pkg: string): string | null {
  for (const field of DEP_FIELDS) {
    const deps = pj[field];
    if (isObject(deps) && typeof deps[pkg] === "string") return deps[pkg] as string;
  }
  return null;
}

/** True when an overrides / resolutions table in this package.json may change what `pkg` resolves to. */
function overridden(pj: JsonObject, pkg: string): boolean {
  const pnpm = pj.pnpm;
  const tables: (JsonValue | undefined)[] = [pj.overrides, pj.resolutions, isObject(pnpm) ? pnpm.overrides : undefined];
  const mentions = (key: string): boolean =>
    key === pkg || key.startsWith(`${pkg}@`) || key.endsWith(`/${pkg}`) || key.includes(`/${pkg}@`) || key.includes(`>${pkg}`);
  const visit = (t: JsonValue | undefined): boolean => isObject(t) && Object.entries(t).some(([k, v]) => mentions(k) || visit(v));
  return tables.some(visit);
}

/** Number of path segments; the target root ("") is 0. */
const depth = (dir: RelPath): number => (dir === "" ? 0 : dir.split("/").length);

function ancestors(dir: RelPath): RelPath[] {
  const out: RelPath[] = [dir];
  let d = dir;
  while (d !== "") {
    d = dirname(d);
    out.push(d);
  }
  return out;
}

export function resolvePackageVersion(fs: TargetFs, index: LockfileIndex, fromFile: RelPath, packageName: string): PackageVersion {
  const detail = lockfileDetail(index);
  const dirs = ancestors(dirname(fromFile));
  const lockfilesByDepth = [...index.lockfiles].sort((a, b) => depth(b.dir) - depth(a.dir) || (a.dir < b.dir ? -1 : a.dir > b.dir ? 1 : 0));

  // The range from the nearest package.json that declares the package.
  let declaring: { dir: RelPath; packageJson: RelPath; range: string } | null = null;
  for (const d of dirs) {
    const pjPath = d === "" ? "package.json" : `${d}/package.json`;
    const pj = readJsonObject(fs, pjPath);
    const range = pj === null ? null : declaredRange(pj, packageName);
    if (range !== null) {
      declaring = { dir: d, packageJson: pjPath, range };
      break;
    }
  }
  const range = declaring?.range ?? null;

  for (const d of dirs) {
    let found: { lockfile: (typeof index.lockfiles)[number]; versions: { version: string; line: number | null }[] } | null = null;
    let disagree = false;
    for (const lf of lockfilesByDepth) {
      if (!isWithin(lf.dir, d)) continue;
      if (found !== null && lf.dir !== found.lockfile.dir) break; // a deeper lockfile already answered
      const importer = relativeTo(lf.dir, d);
      const rows = index.entries.filter((e) => e.lockfile === lf.file && e.importer === importer && e.package === packageName);
      if (rows.length === 0) continue;
      const versions = rows.map((r) => ({ version: r.version, line: r.line }));
      if (found === null) found = { lockfile: lf, versions };
      else if (found.versions.map((x) => x.version).join() !== versions.map((x) => x.version).join()) disagree = true;
    }
    if (found !== null) {
      const distinct = [...new Set(found.versions.map((v) => v.version))];
      if (disagree || distinct.length !== 1) {
        return {
          package: packageName,
          version: null,
          range,
          source: { kind: "unknown", reason: `lockfiles in ${found.lockfile.dir === "" ? "the target root" : found.lockfile.dir} disagree on the version` },
        };
      }
      const first = found.versions[0] as { version: string; line: number | null };
      return {
        package: packageName,
        version: first.version,
        range,
        source: {
          kind: "lockfile",
          file: found.lockfile.file,
          manager: found.lockfile.manager,
          formatVersion: found.lockfile.formatVersion,
          line: first.line,
        },
      };
    }
    if (declaring !== null && declaring.dir === d) {
      const npmWorkspace =
        detail !== null &&
        index.lockfiles.some(
          (lf) =>
            lf.manager === "npm" &&
            isWithin(lf.dir, d) &&
            detail.importers.some((i) => i.lockfile === lf.file && i.importer === relativeTo(lf.dir, d)),
        );
      if (!npmWorkspace) break;
    }
  }

  if (declaring === null) {
    return {
      package: packageName,
      version: null,
      range: null,
      source: { kind: "unknown", reason: "no package.json above the file declares the package and no lockfile lists it" },
    };
  }
  const unread =
    index.problems
      .filter((p) => LOCKFILE_NAMES[basename(p.file)] !== undefined && isWithin(dirname(p.file), declaring.dir))
      .sort((a, b) => depth(dirname(b.file)) - depth(dirname(a.file)) || (a.file < b.file ? -1 : 1))[0]?.file ?? null;
  let exact = exactVersionOf(declaring.range);
  if (exact !== null) {
    for (const d of dirs) {
      const pj = readJsonObject(fs, d === "" ? "package.json" : `${d}/package.json`);
      if (pj !== null && overridden(pj, packageName)) exact = null;
    }
  }
  return {
    package: packageName,
    version: exact,
    range: declaring.range,
    source: { kind: "range", packageJson: declaring.packageJson, range: declaring.range, unreadLockfile: unread },
  };
}

// ---------------------------------------------------------------------------------------------
// CDN URLs

/** Hosts that serve npm packages by name: the package and its version are in the path. */
const NPM_CDNS: Readonly<Record<string, (path: string) => string | null>> = {
  "cdn.jsdelivr.net": (p) => (p.startsWith("/npm/") ? p.slice(5) : null),
  "fastly.jsdelivr.net": (p) => (p.startsWith("/npm/") ? p.slice(5) : null),
  "unpkg.com": (p) => p.slice(1),
  "esm.sh": (p) => p.slice(1).replace(/^v\d+\//, ""),
  "cdn.skypack.dev": (p) => p.slice(1),
  "ga.jspm.io": (p) => (p.startsWith("/npm:") ? p.slice(5) : null),
};

const FULL_VERSION = /^v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z]+(?:\.[0-9A-Za-z]+)*)?)$/;
const FILE_VERSION = /(?:^|[-_@])v?(\d+\.\d+\.\d+)(?=[-_.]|$)/g;
const FILE_MAJOR = /(?:^|[-_])v(\d+)(?=[-_.])/g;

function npmCdnVersion(spec: string, url: string, location: SourceLocation): PackageVersion | null {
  const parts = spec.split("/");
  const scoped = (parts[0] ?? "").startsWith("@");
  const head = scoped ? `${parts[0]}/${parts[1] ?? ""}` : (parts[0] ?? "");
  const at = head.indexOf("@", scoped ? 1 : 0);
  const name = at < 0 ? head : head.slice(0, at);
  if (name === "" || name.endsWith("/")) return null;
  const tag = at < 0 ? null : head.slice(at + 1);
  if (tag === null || tag === "" || tag === "latest") {
    return { package: name, version: null, range: null, source: { kind: "latest", reason: "latest-cdn", location } };
  }
  const exact = parseVersion(tag) !== null ? tag.replace(/^v/, "") : null;
  return { package: name, version: exact, range: exact === null ? tag : null, source: { kind: "cdn-url", url, location } };
}

export function versionFromScriptUrl(url: string, location: SourceLocation): PackageVersion | null {
  let u: URL;
  try {
    u = new URL(url.trim().startsWith("//") ? `https:${url.trim()}` : url.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const host = u.hostname.toLowerCase();
  let path: string;
  try {
    path = decodeURIComponent(u.pathname);
  } catch {
    path = u.pathname;
  }
  const npm = NPM_CDNS[host];
  if (npm !== undefined) {
    const spec = npm(path);
    return spec === null ? null : npmCdnVersion(spec, url, location);
  }
  // A vendor's own CDN. The query string is not read (cache busters look like versions).
  const pkg = `cdn:${host}`;
  const segments = path.split("/").filter((s) => s !== "");
  if (segments.some((s) => /latest/i.test(s))) {
    return { package: pkg, version: null, range: null, source: { kind: "latest", reason: "latest-cdn", location } };
  }
  const full = new Set<string>();
  const majors = new Set<string>();
  segments.forEach((seg, i) => {
    const whole = FULL_VERSION.exec(seg);
    if (whole !== null) full.add(whole[1] as string);
    else if (/^v\d+$/.test(seg)) majors.add(seg.slice(1));
    if (i === segments.length - 1 && whole === null) {
      for (const m of seg.matchAll(FILE_VERSION)) full.add(m[1] as string);
      for (const m of seg.matchAll(FILE_MAJOR)) majors.add(m[1] as string);
    }
  });
  if (full.size === 1) {
    return { package: pkg, version: [...full][0] as string, range: null, source: { kind: "cdn-url", url, location } };
  }
  if (full.size > 1) return { package: pkg, version: null, range: null, source: { kind: "cdn-url", url, location } };
  if (majors.size === 1) {
    return { package: pkg, version: null, range: `${[...majors][0]}.x`, source: { kind: "cdn-url", url, location } };
  }
  if (majors.size > 1) return { package: pkg, version: null, range: null, source: { kind: "cdn-url", url, location } };
  return { package: pkg, version: null, range: null, source: { kind: "latest", reason: "latest-cdn", location } };
}
