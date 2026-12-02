// Knowledge-base queries for the later stages.
//
// Contract:
// - lookupDefault caps defaults by version: an exact range match gives the status's certainty
//   ("verified-code" -> sdk-default; "verified-doc" or a delivered-script default -> vendor-default);
//   a version newer than the last verified one in the same major gives the last verified value
//   capped at vendor-default (found "newer-same-major"); another major gives found "none" and
//   certaintyCap "unresolved"; an unversioned snippet or "latest" CDN gives at most vendor-default.
//   An "unverified" default is never returned as a value (found "none").
// - When the version is unknown and every verified range gives the same value, that value is used;
//   otherwise found "none".
//
// Choices where the specification is silent (each keeps high-certainty false alarms at zero):
// - "Last verified" is the highest checked version of the option's verified rows. A row's range
//   never gives "exact" above it, so an open upper bound (">=8.0.0") is never read as verified for
//   versions nobody opened.
// - A row is usable only when it is not unverified and its value is machine-readable (a non-prose
//   value, or a `machine` field). A prose row without `machine`, or an unverified row, that covers
//   the version makes the answer "none": the value there is not known.
// - Unknown version with one agreed value: found "exact", matched = every range joined with " || ",
//   certaintyCap vendor-default (the version may be newer than any verified one).
// - The Loader Script is treated like an unversioned snippet (the dashboard picks the SDK version).
// - A row whose draft value depends on PostHog's `defaults` date ("... when defaults >= '<date>'")
//   is unusable when the key carries a defaults date; without one the legacy value applies.
// - Delivered-script rows apply whatever the package version (the recorder is fetched at run
//   time) and are capped at vendor-default; dashboard rows are capped at dashboard.

import type { Certainty, Concern, KbDefault, KbDefaultLookup, KbKey, KbLookupKey, KbOption, KbVendor, KnowledgeBase, VendorId } from "../types.ts";
import { compareVersions, parseVersion, satisfies } from "../version/semver.ts";

/**
 * A key row's pattern when the key reader may use it: a row that is not unverified, with a pattern
 * written; null otherwise (an unverified row is never used to decide, and its "pattern" may be no
 * pattern at all). The prefilter takes needles from the same rows.
 */
export function usableKeyPattern(k: KbKey): string | null {
  return k.status === "unverified" || k.pattern === null || k.pattern === "" ? null : k.pattern;
}

export function vendorOf(kb: KnowledgeBase, vendor: VendorId): KbVendor | null {
  return kb.vendors.find((v) => v.vendor === vendor) ?? null;
}

/**
 * Answers per knowledge base (the bundled one never changes during a run): the same question is
 * asked once per option, concern and init. Callers never mutate what is returned.
 */
const CONCERN_CACHE = new WeakMap<KnowledgeBase, Map<string, KbOption[]>>();
const DEFAULT_CACHE = new WeakMap<KnowledgeBase, Map<string, KbDefaultLookup>>();

/** The options of a vendor that map to a concern, sorted by id. */
export function optionsForConcern(kb: KnowledgeBase, vendor: VendorId, concern: Concern, shapeId?: string): KbOption[] {
  if (shapeId !== undefined && !shapeHasConcern(kb, vendor, shapeId, concern)) return [];
  let cache = CONCERN_CACHE.get(kb);
  if (cache === undefined) CONCERN_CACHE.set(kb, (cache = new Map()));
  const k = `${vendor}\0${concern}`;
  const hit = cache.get(k);
  if (hit !== undefined) return atShape(hit, shapeId);
  const v = vendorOf(kb, vendor);
  const out = v ? v.options.filter((o) => o.concern === concern).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)) : [];
  cache.set(k, out);
  return atShape(out, shapeId);
}

/** The options that exist at a site of the shape (KbOption.shapes); every option when no shape is named. */
function atShape(options: readonly KbOption[], shapeId: string | undefined): KbOption[] {
  return shapeId === undefined ? options.slice() : options.filter((o) => o.shapes === undefined || o.shapes.includes(shapeId));
}

/**
 * Whether a site of the shape has the concern: false only when the shape's machine match lists its
 * concerns (`InitShapeMatch.concerns`: a server SDK, or a delivery whose config the scan does not read)
 * and this one is not among them.
 */
export function shapeHasConcern(kb: KnowledgeBase, vendor: VendorId, shapeId: string, concern: Concern): boolean {
  const m = vendorOf(kb, vendor)?.initShapes.find((s) => s.id === shapeId)?.match;
  if (m === undefined || m.kind === "jsx" || m.kind === "preload") return true;
  return m.concerns === undefined || m.concerns.includes(concern);
}

const UNREADABLE = Symbol("unreadable");

/**
 * Whether a semver row is one of the package that holds the defaults (KbAppliesTo `packages`); a row for other packages, or any package-restricted row when the package is not known, is not.
 * A package on its own version line (`ownLine`, KbLookupKey.ownLine) takes only the rows that name it.
 */
export function rowOfPackage(row: KbDefault, defaultsPackage: string | null, ownLine = false): boolean {
  const pkgs = row.appliesTo?.kind === "semver" ? row.appliesTo.packages : undefined;
  if (pkgs === undefined) return !ownLine;
  return defaultsPackage !== null && pkgs.includes(defaultsPackage);
}

/** The value a row decides with, or UNREADABLE for prose without a machine field. */
export function machineValue(row: KbDefault, type: string): unknown {
  if ("machine" in row && row.machine !== undefined) return row.machine;
  if (typeof row.value === "string") {
    const literal = type.includes(`'${row.value}'`) || type.includes(`"${row.value}"`) || (/^https?:\/\/\S+$/.test(row.value) && /\bstring\b/.test(type));
    if (!literal) return UNREADABLE;
  }
  return row.value;
}

function dateKeyed(row: KbDefault): boolean {
  return typeof row.value === "string" && /\bdefaults\s*>=/.test(row.value);
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function lookupDefault(kb: KnowledgeBase, key: KbLookupKey, optionId: string): KbDefaultLookup {
  let cache = DEFAULT_CACHE.get(kb);
  if (cache === undefined) DEFAULT_CACHE.set(kb, (cache = new Map()));
  // Every field lookupUncached reads from the key.
  const k = JSON.stringify([key.vendor, key.defaultsPackage, key.version?.version ?? null, key.version?.source.kind ?? null, key.delivery, key.defaultsDate, key.defaultsDateUnresolved != null, key.ownLine === true, optionId]);
  const hit = cache.get(k);
  if (hit !== undefined) return hit;
  const out = lookupUncached(kb, key, optionId);
  cache.set(k, out);
  return out;
}

function lookupUncached(kb: KnowledgeBase, key: KbLookupKey, optionId: string): KbDefaultLookup {
  const v = vendorOf(kb, key.vendor);
  const checked = v?.checked ?? kb.checked;
  const none = (certaintyCap: Certainty = "unresolved"): KbDefaultLookup => ({
    vendor: key.vendor,
    optionId,
    found: "none",
    value: null,
    status: null,
    matched: null,
    checked,
    certaintyCap,
  });
  const opt = v?.options.find((o) => o.id === optionId);
  if (!v || !opt) return none();

  // A `defaults` date that is set but cannot be read decides every row of an option that has a
  // date-keyed row (the legacy row applies only when no date is set), so none of them is used.
  if (key.defaultsDateUnresolved != null && opt.defaults.some(dateKeyed)) return none();
  const usable = (r: KbDefault) =>
    r.status !== "unverified" && machineValue(r, opt.type) !== UNREADABLE && !(key.defaultsDate !== null && dateKeyed(r));
  const answer = (rows: KbDefault[], found: KbDefaultLookup["found"], matched: string, capFor: (r: KbDefault) => Certainty): KbDefaultLookup => {
    if (rows.length === 0 || !rows.every(usable)) return none();
    const values = rows.map((r) => machineValue(r, opt.type));
    if (!values.every((x) => same(x, values[0]))) return none();
    const caps = rows.map(capFor);
    const cap = caps.includes("dashboard") ? "dashboard" : caps.includes("vendor-default") ? "vendor-default" : "sdk-default";
    const status = rows.some((r) => r.status === "verified-doc") ? "verified-doc" : "verified-code";
    const appended = rows.every((r) => r.appended === true) ? { appended: true as const } : {};
    return { vendor: key.vendor, optionId, found, value: values[0], status, matched, checked, certaintyCap: cap, ...appended };
  };
  const statusCap = (r: KbDefault): Certainty => (r.status === "verified-code" ? "sdk-default" : "vendor-default");

  // Defaults that do not depend on the package version.
  const delivered = opt.defaults.filter((r) => r.appliesTo?.kind === "delivered-script");
  if (delivered.length > 0) {
    const a = delivered[0]?.appliesTo;
    return answer(delivered, "exact", `delivered script checked ${a && a.kind === "delivered-script" ? a.checked : checked}`, () => "vendor-default");
  }
  const dashboard = opt.defaults.filter((r) => r.appliesTo?.kind === "dashboard");
  if (dashboard.length > 0) return answer(dashboard, "exact", "dashboard default", () => "dashboard");

  const rows = opt.defaults.filter((r) => r.appliesTo?.kind === "semver" && rowOfPackage(r, key.defaultsPackage, key.ownLine === true));
  const rangeOf = (r: KbDefault) => (r.appliesTo && r.appliesTo.kind === "semver" ? r.appliesTo.range : "");
  let lastVerified: string | null = null;
  for (const r of rows) {
    if (r.status === "unverified") continue;
    for (const cv of r.checkedVersions) {
      if (!parseVersion(cv) || satisfies(cv, rangeOf(r)) !== true) continue;
      if (lastVerified === null || compareVersions(cv, lastVerified) > 0) lastVerified = cv;
    }
  }
  const containing = (ver: string) => rows.filter((r) => satisfies(ver, rangeOf(r)) === true);

  const unversioned =
    key.delivery === "snippet" || key.delivery === "cdn-latest" || key.delivery === "loader-script" || key.version?.source.kind === "latest";
  if (unversioned) {
    if (lastVerified === null) return none();
    const r = answer(containing(lastVerified), "latest-unversioned", "", () => "vendor-default");
    return r.found === "none" ? r : { ...r, matched: `${rangeOf(containing(lastVerified)[0] as KbDefault)} (latest checked ${lastVerified})` };
  }

  const version = key.version?.version ?? null;
  if (version !== null && parseVersion(version)) {
    if (lastVerified !== null && compareVersions(version, lastVerified) > 0) {
      if (parseVersion(version)?.major !== parseVersion(lastVerified)?.major) return none();
      const r = answer(containing(lastVerified), "newer-same-major", "", () => "vendor-default");
      return r.found === "none" ? r : { ...r, matched: `${rangeOf(containing(lastVerified)[0] as KbDefault)} (last verified ${lastVerified})` };
    }
    const hits = containing(version);
    return answer(hits, "exact", hits.map(rangeOf).join(" || "), statusCap);
  }

  // Version unknown: the value is used only when every range gives the same one.
  return answer(rows, "exact", rows.map(rangeOf).join(" || "), () => "vendor-default");
}

/** A key pattern without its leading `^` and trailing `$`, to find the key inside a longer text. */
export function unanchoredKeySource(pattern: string): string {
  return pattern.replace(/^\^/, "").replace(/(?<!\\)\$$/, "");
}

/**
 * The loose form of a key the knowledge base marks as not public by design (`publicByDesign: false`):
 * the pattern's whole literal prefix (one or more runs of letters or digits, each then `_` or `-`, 3
 * characters or more) followed by 8 or more key characters. The lengths in such patterns are inferred
 * from examples, not verified, so a secret key of another length is still found (facts, SH-003) and
 * still hidden (redaction): one implementation for both. Null for a public key or a pattern
 * without such a prefix. Where the knowledge base verifies the key's issued part (KbKey.issuedPart),
 * a text found only by the loose form lacks that shape and is a placeholder (issuedPartState in
 * src/rules/core.ts), unless the vendor also accepts other shapes. The whole prefix, not its first run: Langfuse's `sk-lf-` cut to `sk-`
 * matched any `sk-` in text (`mask-unless-allowlisted`) and every OpenAI key.
 */
export function looseSecretKeySource(key: Pick<KbKey, "pattern" | "publicByDesign">): { source: string; prefix: string } | null {
  if (key.publicByDesign !== false || key.pattern === null) return null;
  const prefix = /^(?:[A-Za-z0-9]+[_-])+/.exec(unanchoredKeySource(key.pattern))?.[0] ?? "";
  if (prefix.length < 3) return null;
  return { source: `${prefix.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&")}[A-Za-z0-9_-]{8,}`, prefix };
}

/**
 * The knowledge-base export path that a resolved import path is (null: none). A path through the
 * module's `default` (`const { default: Sentry } = await import("@sentry/nextjs")`, `import S from`
 * a CommonJS build) is the module itself under CommonJS interop, so it also matches the path without
 * `default` when the shape names no path through `default` of its own (a module whose default
 * export is an instance, as posthog-js's, names that path and is matched as written). Run 1 defect.
 */
export function exportPathMatch(paths: readonly (readonly string[])[], path: readonly string[]): readonly string[] | null {
  const same = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);
  const exact = paths.find((p) => same(p, path));
  if (exact !== undefined) return exact;
  if (path[0] !== "default" || path.length < 2 || paths.some((p) => p[0] === "default")) return null;
  return paths.find((p) => same(p, path.slice(1))) ?? null;
}

/**
 * The named constants vendor packages export (KbVendor.packageConstants), as a lookup for the
 * resolver: (import source, export name, member) to the value, or undefined. A subpath of a listed
 * package counts as the package.
 */
export function packageConstantLookup(kb: KnowledgeBase): (source: string, exportName: string, member: string) => string | number | boolean | undefined {
  const rows = kb.vendors.flatMap((v) => v.packageConstants ?? []);
  return (source, exportName, member) => {
    for (const r of rows) {
      if (r.export !== exportName || !r.packages.some((p) => source === p || source.startsWith(`${p}/`))) continue;
      if (Object.prototype.hasOwnProperty.call(r.members, member)) return r.members[member];
    }
    return undefined;
  };
}
