// No private term in the files that will be public. The terms are the names listed in the private
// record of withheld material and, when it exists, the private terms list; both live outside this
// folder, so the check runs only where they are present (the private workspace and its CI) and says
// so when they are not. Every file under this folder is read except dependencies and the build.
//
// A listed name of the form `owner/repo` always counts. A bare name counts unless it is a public
// product name: the id or display name of a vendor the tool knows (every `kb/*.json`, the vendor
// id list and every product of the presence list `kb/presence/list.json`, which the tool
// shows as present without judging it), or one word of such a display name ("Vercel" of "Vercel
// Analytics"), compared without regard to case. A product's own name is public, and the knowledge base and the report must be able
// to say it.

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { PACKAGE_ROOT } from "../harness/paths.ts";
import { countsAsPrivate, identityWords, listedTerms, privateFolder, productNames, publicPackagePattern, termPattern, toolProductNames, withoutPackageNames } from "../harness/private-terms.ts";

const SKIP_DIRS = new Set(["node_modules", "dist", ".git"]);

function terms(): string[] | null {
  const folder = privateFolder(PACKAGE_ROOT);
  if (folder === null) return null;
  const { terms, read } = listedTerms(folder, toolProductNames(PACKAGE_ROOT));
  return read.withheld || read.privateTerms ? terms : null;
}

function files(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...files(p));
    else out.push(p);
  }
  return out.sort();
}

describe("which listed names are searched for", () => {
  const products = productNames(["acme-insights", "widgetly"], (id) => (id === "acme-insights" ? "Acme Insights" : "Widgetly"));
  it("an owner/repo name always counts, even when its parts are product names", () => {
    expect(countsAsPrivate("widgetly/widgetly", products)).toBe(true);
    expect(countsAsPrivate("acme/insights-demo", products)).toBe(true);
  });
  it("a bare name equal to a vendor id, a display name or a word of a display name does not count (any case)", () => {
    expect(countsAsPrivate("widgetly", products)).toBe(false);
    expect(countsAsPrivate("Acme-Insights", products)).toBe(false);
    expect(countsAsPrivate("acme insights", products)).toBe(false);
    expect(countsAsPrivate("ACME", products)).toBe(false);
  });
  it("any other bare name counts", () => {
    expect(countsAsPrivate("widgetlyhq", products)).toBe(true);
    expect(countsAsPrivate("acme-labs", products)).toBe(true);
    expect(countsAsPrivate("insightful", products)).toBe(true);
  });
  it("the product names come from the tool's own vendor list", () => {
    const real = toolProductNames(PACKAGE_ROOT);
    expect(real.has("sentry")).toBe(true);
    expect(real.has("datadog-rum")).toBe(true);
    expect(real.has("datadog rum")).toBe(true);
  });
});

describe("a vendor's package names and ingestion hosts are public words", () => {
  const words = identityWords(["@acme-co/widget-sdk", "widgetly-node"], ["ingest.widgetly.io (HTTP :443)", "*.eu.acme-co.net", "events.acme-co.net:8443"]);
  const products = new Set([...productNames(["widgetly"], () => "Widgetly"), ...words]);
  it("a bare name equal to a package, its scope or name, or a piece of one does not count", () => {
    for (const w of ["acme-co", "widget-sdk", "acme", "widgetly-node"]) expect([w, countsAsPrivate(w, products)]).toEqual([w, false]);
  });
  it("a bare name equal to an ingestion host or one of its labels does not count; prose and ports are left out", () => {
    for (const w of ["ingest.widgetly.io", "eu.acme-co.net", "events.acme-co.net", "ingest"]) expect([w, countsAsPrivate(w, products)]).toEqual([w, false]);
    expect(words.has("(http")).toBe(false);
    expect(words.has("8443")).toBe(false);
  });
  it("an owner/repo name still counts, and so does a name that is no such word", () => {
    expect(countsAsPrivate("acme-co/widget-sdk", products)).toBe(true);
    expect(countsAsPrivate("acme-corp", products)).toBe(true);
    expect(countsAsPrivate("widgetly-labs", products)).toBe(true);
  });
  it("the tool's own list holds a judged vendor's package scope and ingestion host", () => {
    const real = toolProductNames(PACKAGE_ROOT);
    expect(real.has("lmnr-ai")).toBe(true);
    expect(real.has("api.lmnr.ai")).toBe(true);
  });
});

describe("no private term in the public folder", () => {
  const list = terms();
  it.skipIf(list === null)("every file is free of every listed name (whole words, any case)", () => {
    const res = (list ?? []).map((t) => ({ t, re: termPattern(t) }));
    const packageRe = publicPackagePattern(PACKAGE_ROOT);
    const hits: string[] = [];
    for (const f of files(PACKAGE_ROOT)) {
      const raw = readFileSync(f, "utf8");
      const text = withoutPackageNames(raw, packageRe);
      for (const { t, re } of res) if (re.test(text)) hits.push(`${path.relative(PACKAGE_ROOT, f)}: a listed name (${t.length} characters)`);
    }
    expect(hits).toEqual([]);
  });
});
