// Version arithmetic without a dependency. Used by groups (d) and (e).
//
// Contract:
// - parseVersion accepts "x.y.z" with an optional pre-release (and an ignored build suffix, and
//   an optional leading "v"); null for anything else.
// - satisfies understands the ranges the knowledge base writes (">=8.0.0 <=10.57.0", "<7.24.0",
//   "^1.2.0", "~1.2.0", "1.2.x", "*", "a || b", "1.2.3 - 2.0.0") and the ranges package.json files
//   use; it returns null when the range cannot be read, never guesses.
// - Pre-releases (satisfies, the knowledge base's checked ranges): a pre-release version satisfies a
//   set when a comparator in it names the same major.minor.patch with a pre-release (npm's rule), or
//   when it lies between the set's first and last checked versions: the set has a lower and an upper
//   bound and both the pre-release and its release (2.15.0 for 2.15.0-alpha.0) satisfy every
//   comparator. A pre-release of an unchecked release (above an inclusive upper bound, at or above an
//   exclusive one, a new major) or a set without both bounds stays outside, so a version the
//   knowledge base has not seen falls outside rather than inside.
// - satisfiesNpm keeps npm's rule alone, for the ranges package.json files write (which installed
//   version a specifier names).

export interface ParsedVersion {
  major: number;
  minor: number;
  patch: number;
  prerelease: readonly (string | number)[];
}

const IDENT = "[0-9A-Za-z-]+";
const VERSION_RE = new RegExp(
  `^v?(0|[1-9]\\d*)\\.(0|[1-9]\\d*)\\.(0|[1-9]\\d*)(?:-(${IDENT}(?:\\.${IDENT})*))?(?:\\+${IDENT}(?:\\.${IDENT})*)?$`,
);

function toPrerelease(text: string | undefined): (string | number)[] | null {
  if (text === undefined) return [];
  const out: (string | number)[] = [];
  for (const id of text.split(".")) {
    if (/^\d+$/.test(id)) {
      if (id.length > 1 && id.startsWith("0")) return null;
      const n = Number(id);
      if (!Number.isSafeInteger(n)) return null;
      out.push(n);
    } else out.push(id);
  }
  return out;
}

export function parseVersion(version: string): ParsedVersion | null {
  const m = VERSION_RE.exec(version.trim());
  if (m === null) return null;
  const major = Number(m[1]);
  const minor = Number(m[2]);
  const patch = Number(m[3]);
  if (![major, minor, patch].every(Number.isSafeInteger)) return null;
  const prerelease = toPrerelease(m[4]);
  if (prerelease === null) return null;
  return { major, minor, patch, prerelease };
}

function compareIdentifiers(a: string | number, b: string | number): number {
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (typeof a === "number") return -1;
  if (typeof b === "number") return 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

export function compareParsed(a: ParsedVersion, b: ParsedVersion): number {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  if (a.patch !== b.patch) return a.patch - b.patch;
  const pa = a.prerelease;
  const pb = b.prerelease;
  if (pa.length === 0 && pb.length === 0) return 0;
  if (pa.length === 0) return 1;
  if (pb.length === 0) return -1;
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i];
    const y = pb[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const c = compareIdentifiers(x, y);
    if (c !== 0) return c;
  }
  return 0;
}

/**
 * Negative, zero or positive, by semver precedence. Unreadable versions sort after readable ones
 * and among themselves by code-unit order, so the order is total and deterministic.
 */
export function compareVersions(a: string, b: string): number {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (pa !== null && pb !== null) return compareParsed(pa, pb);
  if (pa !== null) return -1;
  if (pb !== null) return 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

// ---------------------------------------------------------------------------------------------
// Ranges

type Op = "<" | "<=" | ">" | ">=" | "=";
interface Comparator {
  op: Op;
  v: ParsedVersion;
}
/** One "||" branch: every comparator must hold. An empty list matches every release version. */
type ComparatorSet = Comparator[];

interface PartialVersion {
  major: number | null;
  minor: number | null;
  patch: number | null;
  prerelease: (string | number)[];
}

const PARTIAL_RE = new RegExp(
  `^v?(\\d+|[xX*])(?:\\.(\\d+|[xX*]))?(?:\\.(\\d+|[xX*]))?(?:-(${IDENT}(?:\\.${IDENT})*))?(?:\\+${IDENT}(?:\\.${IDENT})*)?$`,
);

function parsePartial(text: string): PartialVersion | null {
  if (text === "" || text === "*" || text === "x" || text === "X") {
    return { major: null, minor: null, patch: null, prerelease: [] };
  }
  const m = PARTIAL_RE.exec(text);
  if (m === null) return null;
  const num = (s: string | undefined): number | null | undefined => {
    if (s === undefined || s === "x" || s === "X" || s === "*") return null;
    if (s.length > 1 && s.startsWith("0")) return undefined;
    const n = Number(s);
    return Number.isSafeInteger(n) ? n : undefined;
  };
  const major = num(m[1]);
  const minor = num(m[2]);
  const patch = num(m[3]);
  if (major === undefined || minor === undefined || patch === undefined) return null;
  // "x.2.3" and "1.x.3" are not ranges anyone writes on purpose.
  if (major === null && (minor !== null || patch !== null)) return null;
  if (minor === null && patch !== null) return null;
  const prerelease = toPrerelease(m[4]);
  if (prerelease === null) return null;
  if (prerelease.length > 0 && patch === null) return null;
  return { major, minor, patch, prerelease };
}

const ver = (major: number, minor: number, patch: number, prerelease: (string | number)[] = []): ParsedVersion => ({
  major,
  minor,
  patch,
  prerelease,
});

/** A comparator nothing satisfies ("<0.0.0-0"); never admits a pre-release either. */
const NEVER: Comparator = { op: "<", v: ver(0, 0, 0, [0]) };

function lowerBound(p: PartialVersion): ParsedVersion {
  return ver(p.major ?? 0, p.minor ?? 0, p.patch ?? 0, p.prerelease);
}

/** The exclusive upper bound of a partial version used as a whole ("1.2" means < 1.3.0). */
function partialCeiling(p: PartialVersion): ParsedVersion | null {
  if (p.major === null) return null;
  if (p.minor === null) return ver(p.major + 1, 0, 0);
  if (p.patch === null) return ver(p.major, p.minor + 1, 0);
  return null;
}

function desugar(op: string, p: PartialVersion): ComparatorSet {
  const full = p.patch !== null;
  switch (op) {
    case "":
    case "=": {
      if (full) return [{ op: "=", v: lowerBound(p) }];
      const ceil = partialCeiling(p);
      return ceil === null ? [] : [{ op: ">=", v: lowerBound(p) }, { op: "<", v: ceil }];
    }
    case ">": {
      if (full) return [{ op: ">", v: lowerBound(p) }];
      const ceil = partialCeiling(p);
      return ceil === null ? [NEVER] : [{ op: ">=", v: ceil }];
    }
    case ">=":
      return p.major === null ? [] : [{ op: ">=", v: lowerBound(p) }];
    case "<":
      return p.major === null ? [NEVER] : [{ op: "<", v: lowerBound(p) }];
    case "<=": {
      if (full) return [{ op: "<=", v: lowerBound(p) }];
      const ceil = partialCeiling(p);
      return ceil === null ? [] : [{ op: "<", v: ceil }];
    }
    case "~":
    case "~>": {
      if (p.major === null) return [];
      const ceil = p.minor === null ? ver(p.major + 1, 0, 0) : ver(p.major, p.minor + 1, 0);
      return [{ op: ">=", v: lowerBound(p) }, { op: "<", v: ceil }];
    }
    case "^": {
      if (p.major === null) return [];
      let ceil: ParsedVersion;
      if (p.major > 0 || p.minor === null) ceil = ver(p.major + 1, 0, 0);
      else if (p.minor > 0 || p.patch === null) ceil = ver(0, p.minor + 1, 0);
      else ceil = ver(0, 0, p.patch + 1);
      return [{ op: ">=", v: lowerBound(p) }, { op: "<", v: ceil }];
    }
    default:
      return [NEVER];
  }
}

const COMPARATOR_RE = /^(<=|>=|<|>|=|~>|~|\^)?(.*)$/;

function parseSet(text: string): ComparatorSet | null {
  const trimmed = text.trim();
  // Hyphen range: "1.2.3 - 2.3.4".
  const hyphen = /^(\S+)\s+-\s+(\S+)$/.exec(trimmed);
  if (hyphen !== null) {
    const lo = parsePartial(hyphen[1] ?? "");
    const hi = parsePartial(hyphen[2] ?? "");
    if (lo === null || hi === null) return null;
    const out: ComparatorSet = [];
    if (lo.major !== null) out.push({ op: ">=", v: lowerBound(lo) });
    if (hi.major !== null) {
      if (hi.patch !== null) out.push({ op: "<=", v: lowerBound(hi) });
      else {
        const ceil = partialCeiling(hi);
        if (ceil !== null) out.push({ op: "<", v: ceil });
      }
    }
    return out;
  }
  // Allow a space between an operator and its version (">= 1.2.3").
  const normalized = trimmed.replace(/(<=|>=|<|>|=|~>|~|\^)\s+/g, "$1");
  if (normalized === "") return [];
  const out: ComparatorSet = [];
  for (const token of normalized.split(/\s+/)) {
    const m = COMPARATOR_RE.exec(token);
    if (m === null) return null;
    const p = parsePartial(m[2] ?? "");
    if (p === null) return null;
    out.push(...desugar(m[1] ?? "", p));
  }
  return out;
}

/**
 * Parsed ranges by text. The knowledge base holds a few hundred distinct ranges, read once per
 * option and init; the cache is bounded so a target's own ranges cannot grow it without end. The
 * parsed sets are never mutated.
 */
const RANGE_CACHE = new Map<string, ComparatorSet[] | null>();
const RANGE_CACHE_MAX = 4096;

function parseRange(range: string): ComparatorSet[] | null {
  const hit = RANGE_CACHE.get(range);
  if (hit !== undefined) return hit;
  const parsed = parseRangeUncached(range);
  if (RANGE_CACHE.size >= RANGE_CACHE_MAX) RANGE_CACHE.clear();
  RANGE_CACHE.set(range, parsed);
  return parsed;
}

function parseRangeUncached(range: string): ComparatorSet[] | null {
  if (range.length > 1024) return null;
  const sets: ComparatorSet[] = [];
  for (const part of range.split("||")) {
    const set = parseSet(part);
    if (set === null) return null;
    sets.push(set);
  }
  return sets;
}

function holds(c: Comparator, version: ParsedVersion): boolean {
  const r = compareParsed(version, c.v);
  switch (c.op) {
    case "<":
      return r < 0;
    case "<=":
      return r <= 0;
    case ">":
      return r > 0;
    case ">=":
      return r >= 0;
    case "=":
      return r === 0;
  }
}

function setHolds(set: ComparatorSet, version: ParsedVersion, checked: boolean): boolean {
  if (!set.every((c) => holds(c, version))) return false;
  if (version.prerelease.length === 0) return true;
  const named = set.some(
    (c) =>
      c !== NEVER &&
      c.v.prerelease.length > 0 &&
      c.v.major === version.major &&
      c.v.minor === version.minor &&
      c.v.patch === version.patch,
  );
  return named || (checked && betweenChecked(set, version));
}

/**
 * A pre-release between a checked range's first and last checked versions: the set has a lower and
 * an upper bound, and the release the pre-release leads to also satisfies every comparator (so a
 * pre-release of the last checked version is inside an inclusive bound, and one of an unchecked
 * release or major is outside).
 */
function betweenChecked(set: ComparatorSet, version: ParsedVersion): boolean {
  if (set.includes(NEVER)) return false;
  const lower = set.some((c) => c.op === ">=" || c.op === ">");
  const upper = set.some((c) => c.op === "<=" || c.op === "<");
  if (!lower || !upper) return false;
  const release: ParsedVersion = { major: version.major, minor: version.minor, patch: version.patch, prerelease: [] };
  return set.every((c) => holds(c, release));
}

function satisfiesWith(version: string, range: string, checked: boolean): boolean | null {
  const parsed = parseVersion(version);
  if (parsed === null) return null;
  const sets = parseRange(range);
  if (sets === null) return null;
  return sets.some((set) => setHolds(set, parsed, checked));
}

/** Whether a version is inside a knowledge-base range (pre-releases: see the contract above). */
export function satisfies(version: string, range: string): boolean | null {
  return satisfiesWith(version, range, true);
}

/** npm's reading of a range (a pre-release only where a comparator names its release with a pre-release). */
export function satisfiesNpm(version: string, range: string): boolean | null {
  return satisfiesWith(version, range, false);
}

/** True when the range can be read at all (the same reader as satisfies). */
export function isReadableRange(range: string): boolean {
  return parseRange(range) !== null;
}

/**
 * The version an exact specifier pins ("1.2.3", "=1.2.3", "v1.2.3"), without "v", "=" or a build
 * suffix; null for anything that admits more than one version.
 */
export function exactVersionOf(spec: string): string | null {
  const t = spec.trim().replace(/^=\s*/, "");
  if (parseVersion(t) === null) return null;
  return t.replace(/^v/, "").replace(/\+.*$/, "");
}
