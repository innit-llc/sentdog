// The key the knowledge base is looked up by.
//
// Contract:
// - defaultsPackage: the package whose code holds the defaults (an internal replay package, an
//   Amplitude internal package), found from KbPackage roles and the lockfile; else the init package.
// - defaultsDate: PostHog `defaults: '<date>'` when written as a literal in the config; null otherwise.
// - delivery comes from the InitSite.
//
// What this file decides, and why:
// - `version` in the key is the version of `defaultsPackage`: the knowledge base writes each
//   default's range in the version numbers of the package that holds it, and a wrapper's own
//   number (a React wrapper at 1.11.3 around an SDK at 1.450.0) read against those ranges would
//   pick a wrong default. The `version` argument is the init package's version.
// - An init package whose KbPackage role is "entry" or "internal" holds its own defaults. For a
//   "wrapper", an "integration" or a package the knowledge base does not list, the defaults
//   package is the vendor's one "entry" package behind it: first from the lockfile's resolved
//   dependencies (through the vendor's own packages, nearest first), else from what the file's
//   package.json chain resolves (peer dependencies are declared there). More than one candidate
//   gives no defaults package and no version, never a pick.
// - The defaults date is read only for vendors whose knowledge base has `defaultsDates`, from the
//   top-level config property that `defaultsDates.option` names. A value that cannot be read (an
//   expression, two possible dates, a spread that may set it) is not "absent": readDefaultsDate
//   says "unresolved", and the key carries null until the contract can say so.
// - A package on its own version line (KbPackage.versionLine "own") holds its own defaults whatever
//   its role, at its own version, and the key says so (`ownLine`): the vendor's other rows are
//   written in other numbers.
// - CDN, snippet and loader deliveries: no defaults package. An unversioned snippet or a latest
//   CDN gives a "latest" version source; the loader script's SDK version is chosen in the
//   vendor's settings, so its version is unknown.

import type { InitSite, KbLookupKey, KbVendor, KnowledgeBase, LockfileIndex, PackageVersion, ResolvedValue, SourceLocation, TargetFs } from "../types.ts";
import { lockfileDetail } from "./lockfile.ts";
import { resolvePackageVersion, versionFromScriptUrl } from "./version.ts";
import { spreadAlternatives } from "../resolve/resolve.ts";
import { integrationCalls } from "../effective/value.ts";

export type DefaultsDateState =
  | { kind: "absent" }
  | { kind: "literal"; value: string; at: SourceLocation }
  | { kind: "unresolved"; at: SourceLocation | null; reason: string };

function literalStrings(v: ResolvedValue): string[] | null {
  if (v.kind === "literal") return typeof v.value === "string" ? [v.value] : null;
  if (v.kind === "one-of") {
    const out: string[] = [];
    for (const o of v.options) {
      const s = literalStrings(o);
      if (s === null) return null;
      out.push(...s);
    }
    return out;
  }
  return null;
}

/** Whether a spread in an object may add `key` (anything but a conditional spread of objects without it may). */
function mayAdd(spread: ResolvedValue, key: string, depth = 0): boolean {
  const alternatives = spreadAlternatives(spread);
  if (alternatives === null || depth > 32) return true;
  return alternatives.some((a) => a !== null && (a.kind === "object" ? a.properties.some((p) => p.key === key) || a.opaque.some((o) => mayAdd(o, key, depth + 1)) : mayAdd(a, key, depth + 1)));
}

/** Whether, and how, an init site sets the vendor's defaults date (PostHog `defaults`). */
export function readDefaultsDate(site: InitSite, vendor: KbVendor | undefined): DefaultsDateState {
  const option = vendor?.defaultsDates?.option;
  if (typeof option !== "string" || option === "") return { kind: "absent" };
  const config = site.config;
  if (config === null) return { kind: "absent" };
  if (config.kind !== "object") {
    return { kind: "unresolved", at: config.origin.at, reason: "the config is not an object literal" };
  }
  const prop = config.properties.find((p) => p.key === option);
  if (prop === undefined) {
    // A conditional spread whose alternatives are objects that do not set the option leaves it unset.
    const open = config.opaque.filter((o) => mayAdd(o, option));
    return open.length > 0 ? { kind: "unresolved", at: open[0]?.origin.at ?? null, reason: `a spread in the config may set ${option}` } : { kind: "absent" };
  }
  if (prop.value.kind === "undefined") return { kind: "absent" };
  const values = literalStrings(prop.value);
  const distinct = values === null ? [] : [...new Set(values)];
  if (distinct.length === 1) return { kind: "literal", value: distinct[0] as string, at: prop.keyAt };
  return {
    kind: "unresolved",
    at: prop.keyAt,
    reason: distinct.length > 1 ? `${option} can take more than one value` : `${option} is not a string literal`,
  };
}

function latest(pkg: string, reason: "unversioned-snippet" | "latest-cdn", location: SourceLocation): PackageVersion {
  return { package: pkg, version: null, range: null, source: { kind: "latest", reason, location } };
}

function nonNpmVersion(site: InitSite, given: PackageVersion | null): PackageVersion | null {
  const fromUrl = site.scriptUrl === null ? null : versionFromScriptUrl(site.scriptUrl, site.location);
  const pkg = given?.package ?? fromUrl?.package ?? site.package ?? `${site.vendor}:snippet`;
  if (site.delivery === "loader-script") {
    return {
      package: pkg,
      version: null,
      range: null,
      source: { kind: "unknown", reason: "the loader script loads the SDK version chosen in the vendor's project settings" },
    };
  }
  if (given !== null && given.source.kind !== "unknown") return given;
  if (site.delivery === "snippet" && (fromUrl === null || fromUrl.source.kind === "latest")) {
    return latest(pkg, "unversioned-snippet", site.location);
  }
  if (fromUrl !== null) return fromUrl;
  if (site.delivery === "cdn-latest") return latest(pkg, "latest-cdn", site.location);
  return given;
}

/** The vendor's one entry package behind a wrapper or integration, with its version; null when not exactly one. */
function entryBehind(
  site: InitSite & { package: string },
  initVersion: PackageVersion,
  vendor: KbVendor,
  fs: TargetFs,
  index: LockfileIndex,
): PackageVersion | null {
  // A package on its own version line is never the entry behind another package (its numbers are its own).
  const entries = new Set(vendor.packages.filter((p) => p.role === "entry" && p.versionLine !== "own").map((p) => p.name));
  const own = new Set(vendor.packages.map((p) => p.name));
  const detail = lockfileDetail(index);
  const src = initVersion.source;
  if (detail !== null && src.kind === "lockfile" && initVersion.version !== null) {
    const lf = index.lockfiles.find((l) => l.file === src.file);
    const nodesOf = (pkg: string, version: string) =>
      detail.installed.filter((n) => n.lockfile === src.file && n.package === pkg && n.version === version);
    let frontier = nodesOf(site.package, initVersion.version);
    const seen = new Set<string>([`${site.package}@${initVersion.version}`]);
    for (let depth = 0; depth < 4 && frontier.length > 0 && lf !== undefined; depth++) {
      const found = new Map<string, { package: string; version: string; line: number | null }>();
      const next: typeof frontier = [];
      for (const n of frontier) {
        for (const d of n.dependencies) {
          const id = `${d.package}@${d.version}`;
          if (entries.has(d.package)) found.set(id, { ...d, line: nodesOf(d.package, d.version)[0]?.line ?? null });
          else if (own.has(d.package) && !seen.has(id)) {
            seen.add(id);
            next.push(...nodesOf(d.package, d.version));
          }
        }
      }
      if (found.size > 1) return null;
      const hit = [...found.values()][0];
      if (hit !== undefined) {
        return {
          package: hit.package,
          version: hit.version,
          range: resolvePackageVersion(fs, index, site.location.file, hit.package).range,
          source: { kind: "lockfile", file: lf.file, manager: lf.manager, formatVersion: lf.formatVersion, line: hit.line },
        };
      }
      frontier = next;
    }
  }
  // Peer dependencies, or a lockfile without the wrapper: what the file's own package.json chain resolves.
  const resolved = [...entries]
    .sort()
    .map((e) => resolvePackageVersion(fs, index, site.location.file, e))
    .filter((pv) => pv.source.kind === "lockfile" || pv.source.kind === "range");
  return resolved.length === 1 ? (resolved[0] as PackageVersion) : null;
}

export function kbLookupKey(
  site: InitSite,
  version: PackageVersion | null,
  kb: KnowledgeBase,
  fs: TargetFs,
  index: LockfileIndex,
): KbLookupKey {
  const key = siteKey(site, version, kb, fs, index);
  const vendor = kb.vendors.find((v) => v.vendor === site.vendor);
  if (vendor === undefined || site.delivery !== "npm" || site.package === null) return key;
  // An integration taken from its own package whose defaults sit behind another entry package.
  const integrations: Record<string, KbLookupKey> = {};
  for (const shape of vendor.initShapes) {
    const m = shape.match;
    if (shape.id === site.shapeId || m === undefined || (m.kind !== "call" && m.kind !== "new") || m.role !== "integration") continue;
    const packages = [...new Set(integrationCalls(site, shape).map((c) => c.callee.module))].filter(
      (p): p is string => p !== null && vendor.packages.some((x) => x.name === p && x.role === "integration"),
    );
    if (packages.length !== 1) continue;
    const own = siteKey({ ...site, package: packages[0] as string, shapeId: shape.id }, null, kb, fs, index);
    if (own.defaultsPackage === null || (own.version?.version ?? null) === null) continue;
    if (own.defaultsPackage === key.defaultsPackage && own.version?.version === key.version?.version) continue;
    integrations[shape.id] = own;
  }
  return Object.keys(integrations).length === 0 ? key : { ...key, integrations };
}

function siteKey(
  site: InitSite,
  version: PackageVersion | null,
  kb: KnowledgeBase,
  fs: TargetFs,
  index: LockfileIndex,
): KbLookupKey {
  const vendor = kb.vendors.find((v) => v.vendor === site.vendor);
  const dd = readDefaultsDate(site, vendor);
  const base = {
    vendor: site.vendor,
    delivery: site.delivery,
    defaultsDate: dd.kind === "literal" ? dd.value : null,
    defaultsDateUnresolved: dd.kind === "unresolved" ? (dd.at ?? site.location) : null,
  };
  if (site.delivery !== "npm" || site.package === null) {
    return { ...base, defaultsPackage: null, version: nonNpmVersion(site, version) };
  }
  const npmSite = site as InitSite & { package: string };
  const initVersion = version ?? resolvePackageVersion(fs, index, site.location.file, npmSite.package);
  const own = vendor?.packages.find((p) => p.name === npmSite.package);
  // A package on its own version line holds the rows that name it, read at its own version.
  if (own?.versionLine === "own") return { ...base, defaultsPackage: npmSite.package, version: initVersion, initVersion, ownLine: true };
  const role = own?.role;
  if (role === "entry" || role === "internal") return { ...base, defaultsPackage: npmSite.package, version: initVersion, initVersion };
  const entry = vendor === undefined ? null : entryBehind(npmSite, initVersion, vendor, fs, index);
  return { ...base, defaultsPackage: entry?.package ?? null, version: entry, initVersion };
}
