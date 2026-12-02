// Which names must never appear in the files that will be public, and where they are written. One module
// for the two readers that must agree: the private-terms test (test/language/) and the export of the public
// tree in the private workspace (a dev script that Node runs with the types stripped).
//
// The names are those listed in the private record of withheld material and in the private terms
// list; both live outside this folder, in a folder named after the tool one level down from the
// repository root, so they are found only where they are present (the private workspace and its CI).
//
// A listed name of the form `owner/repo` always counts. A bare name counts unless it is a public
// product name: the id or display name of a vendor the tool knows (every `kb/*.json`, the vendor
// id list and every product of the presence list `kb/presence/list.json`, which the tool
// shows as present without judging it), or one word of such a display name ("Vercel" of "Vercel
// Analytics"), or a word of a judged vendor's package names or ingestion hosts (identityWords),
// compared without regard to case. A product's own name is public, and the knowledge
// base and the report must be able to say it. Names shorter than three characters are not searched
// for. The npm package names and import paths the tool names are public too: they are blanked before
// the search (publicPackagePattern), so a listed name that is also a package name, or part of one,
// is not counted there; it still counts anywhere else in the file.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { VENDOR_IDS } from "../../src/kb/schema.ts";
import { TOOL_NAME } from "../../src/name.ts";
import { vendorName } from "../../src/report/labels.ts";

const SKIP_DIRS = new Set(["node_modules", "dist", ".git"]);

/** The file names of the two private lists, in the private folder. */
export const WITHHELD_FILE = "withheld.json";
export const PRIVATE_TERMS_FILE = "private-terms.json";

/**
 * The private folder: a folder named after the tool one level down from the repository root (beside
 * the package folder) that holds the record of withheld material. Null where there is none (a public copy).
 */
export function privateFolder(packageRoot: string): string | null {
  const root = path.resolve(packageRoot, "..");
  for (const e of readdirSync(root, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    if (!e.isDirectory() || SKIP_DIRS.has(e.name)) continue;
    const dir = path.join(root, e.name, TOOL_NAME);
    if (existsSync(path.join(dir, WITHHELD_FILE))) return dir;
  }
  return null;
}

/** The public product names, lower case: vendor ids, display names and the words of display names. */
export function productNames(kbVendorIds: readonly string[], display: (id: string) => string): Set<string> {
  const out = new Set<string>();
  for (const id of kbVendorIds) {
    out.add(id.toLowerCase());
    const name = display(id).toLowerCase();
    out.add(name);
    for (const w of name.split(/[\s()]+/)) if (w.length > 0) out.add(w);
  }
  return out;
}

/** Whether a listed name is searched for: `owner/repo` always; a bare name unless it is a product name. */
export function countsAsPrivate(name: string, products: ReadonlySet<string>): boolean {
  if (name.includes("/")) return true;
  return !products.has(name.toLowerCase());
}

interface PresenceEntry {
  vendor: string;
  name: string;
  packages: string[];
  imports: string[];
  exports: { specs: string[] }[];
}

/** The presence list's products (none where the list is absent). */
function presenceList(packageRoot: string): PresenceEntry[] {
  const file = path.join(packageRoot, "kb", "presence", "list.json");
  return existsSync(file) ? ((JSON.parse(readFileSync(file, "utf8")) as { vendors?: PresenceEntry[] }).vendors ?? []) : [];
}

/** The vendor ids the tool knows: the id list, the `vendor` of every `kb/*.json` and the presence list's products. */
export function kbVendorIds(packageRoot: string): string[] {
  const dir = path.join(packageRoot, "kb");
  const out = new Set<string>(VENDOR_IDS);
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".json")).sort()) {
    const v = (JSON.parse(readFileSync(path.join(dir, f), "utf8")) as { vendor?: unknown }).vendor;
    if (typeof v === "string") out.add(v);
  }
  for (const e of presenceList(packageRoot)) out.add(e.vendor);
  return [...out].sort();
}

/**
 * The words of a vendor's public identity beyond its names: each package name the knowledge base
 * gives it, its scope and name parts and their pieces between "-", "_" or "."; each ingestion host
 * (a region row's host pattern or hosts, wildcards and ports left out) and its dot-separated labels.
 * Lower case.
 */
export function identityWords(packages: readonly string[], hosts: readonly string[]): Set<string> {
  const out = new Set<string>();
  const add = (w: string) => {
    if (w.length > 0) out.add(w.toLowerCase());
  };
  for (const p of packages) {
    add(p);
    for (const part of p.replace(/^@/, "").split("/")) {
      add(part);
      for (const w of part.split(/[-_.]+/)) add(w);
    }
  }
  for (const h of hosts) {
    for (const host of h.split(/[\s,()]+/)) {
      const bare = host.replace(/^[a-z]+:\/\//i, "").replace(/[/:].*$/, "").replace(/^[*.]+/, "").replace(/[*]/g, "");
      if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(bare)) continue;
      add(bare);
      for (const w of bare.split(".")) add(w);
    }
  }
  return out;
}

/** The package names and ingestion hosts of every judged vendor (`kb/*.json`): see identityWords. */
function kbIdentityWords(packageRoot: string): Set<string> {
  const dir = path.join(packageRoot, "kb");
  const packages: string[] = [];
  const hosts: string[] = [];
  if (!existsSync(dir)) return new Set();
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".json")).sort()) {
    const v = JSON.parse(readFileSync(path.join(dir, f), "utf8")) as { packages?: { name?: unknown }[]; regions?: { hostPattern?: unknown; hosts?: unknown[] }[] };
    for (const p of v.packages ?? []) if (typeof p.name === "string") packages.push(p.name);
    for (const r of v.regions ?? []) for (const h of [r.hostPattern, ...(r.hosts ?? [])]) if (typeof h === "string") hosts.push(h);
  }
  return identityWords(packages, hosts);
}

/**
 * The tool's own public product names (see productNames): the knowledge base's display name, else the
 * presence list's; and the words of a judged vendor's packages and ingestion hosts (identityWords).
 */
export function toolProductNames(packageRoot: string): Set<string> {
  const presence = new Map(presenceList(packageRoot).map((e) => [e.vendor, e.name]));
  const out = productNames(kbVendorIds(packageRoot), (id) => presence.get(id) ?? vendorName(id as never));
  for (const w of kbIdentityWords(packageRoot)) out.add(w);
  return out;
}

/**
 * The npm package names and import paths the tool names (every `kb/*.json` and the presence list, four
 * characters or more), longest first.
 */
export function publicPackageNames(packageRoot: string): string[] {
  const out = new Set<string>();
  const dir = path.join(packageRoot, "kb");
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".json"))) {
    const v = JSON.parse(readFileSync(path.join(dir, f), "utf8")) as { packages?: { name?: unknown }[]; initShapes?: { importFrom?: unknown[] }[] };
    for (const p of v.packages ?? []) if (typeof p.name === "string") out.add(p.name);
    for (const sh of v.initShapes ?? []) for (const x of sh.importFrom ?? []) if (typeof x === "string") out.add(x);
  }
  for (const e of presenceList(packageRoot)) for (const x of [...e.packages, ...e.imports, ...e.exports.flatMap((y) => y.specs)]) out.add(x);
  return [...out].filter((n) => n.length >= 4 && /^(?:@[\w.-]+\/)?[\w.-]+(?:\/[\w.-]+)*$/.test(n)).sort((a, b) => b.length - a.length || (a < b ? -1 : 1));
}

/** One pattern for every public package name (publicPackageNames) as a whole word; null when there is none. */
export function publicPackagePattern(packageRoot: string): RegExp | null {
  const packages = publicPackageNames(packageRoot);
  return packages.length === 0 ? null : new RegExp(`(?<![A-Za-z0-9_-])(?:${packages.map(escape).join("|")})(?![A-Za-z0-9_-])`, "gi");
}

/** A text with every public package name replaced by one space (lines are kept). */
export function withoutPackageNames(text: string, packages: RegExp | null): string {
  return packages === null ? text : text.replace(packages, " ");
}

export interface ListedTerms {
  /** The names searched for, sorted and without repeats. */
  terms: string[];
  /** Which of the two lists were found and read. */
  read: { withheld: boolean; privateTerms: boolean };
}

/**
 * The names searched for, from the two lists in `folder`: every `names` entry of the withheld record
 * and every `terms` entry of the private terms list, kept when it is a string of three or more
 * characters that counts as private (countsAsPrivate).
 */
export function listedTerms(folder: string, products: ReadonlySet<string>): ListedTerms {
  const out: unknown[] = [];
  const withheld = path.join(folder, WITHHELD_FILE);
  const list = path.join(folder, PRIVATE_TERMS_FILE);
  const read = { withheld: existsSync(withheld), privateTerms: existsSync(list) };
  if (read.withheld) for (const e of (JSON.parse(readFileSync(withheld, "utf8")) as { entries?: { names?: unknown[] }[] }).entries ?? []) out.push(...(e.names ?? []));
  if (read.privateTerms) out.push(...((JSON.parse(readFileSync(list, "utf8")) as { terms?: unknown[] }).terms ?? []));
  const terms = [...new Set(out.filter((t): t is string => typeof t === "string" && t.length >= 3 && countsAsPrivate(t, products)))].sort();
  return { terms, read };
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

/** A listed name as a whole word in any case: not preceded or followed by a letter, digit, "_" or "-". */
export function termPattern(term: string): RegExp {
  return new RegExp(`(?<![A-Za-z0-9_-])${escape(term)}(?![A-Za-z0-9_-])`, "i");
}

/** The listed names a text holds (as whole words, any case), in the order of `terms`. */
export function termsIn(text: string, terms: readonly string[]): string[] {
  return terms.filter((t) => termPattern(t).test(text));
}
