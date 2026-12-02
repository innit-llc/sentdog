// No public file points into the private workspace's records: no design section, requirement id,
// milestone, agent, check, review round or recorded decision. A file says the fact or the reason in
// words instead. The export of the public tree refuses the same patterns (they are shared through
// test/harness/public-files.ts). The examples below are assembled from parts so that this file does
// not hold what it checks for.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { PACKAGE_ROOT } from "../harness/paths.ts";
import { privateCitations } from "../harness/public-files.ts";

const SKIP_DIRS = new Set(["node_modules", "dist", ".git"]);
const w = (...parts: string[]): string => parts.join("");

/** The files the private workspace's export leaves out (they are never public); none in the public tree. */
function leftOut(): string[] {
  const file = path.join(PACKAGE_ROOT, "public-allowlist.json");
  if (!existsSync(file)) return [];
  const rows = (JSON.parse(readFileSync(file, "utf8")) as { left_out?: { path: string }[] }).left_out ?? [];
  return rows.map((r) => r.path);
}

function files(dir: string, skip: readonly string[]): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(e.name)) continue;
    const p = path.join(dir, e.name);
    const rel = path.relative(PACKAGE_ROOT, p).split(path.sep).join("/");
    if (skip.some((s) => (s.endsWith("/") ? `${rel}/`.startsWith(s) : rel === s))) continue;
    if (e.isDirectory()) out.push(...files(p, skip));
    else out.push(p);
  }
  return out.sort();
}

describe("private citations", () => {
  it("the checker recognises what it forbids", () => {
    for (const s of [
      w("design ", "\u00a7", "8"),
      w("(F", "R-20)"),
      w("N", "R10"),
      w("r", "equirements v1"),
      w("kb-", "corrections item 20"),
      w("at M", "2a"),
      w("as in M", "1."),
      w("M", "1-CONDITIONS 15"),
      w("(M", "2A2e)"),
      w("chec", "k-m0-7"),
      w("agent F", "X2d"),
      w("R", "C1 R5"),
      w("fix", " round 7"),
      w("corpus decis", "ion A12"),
      w("the parent's", " decision"),
      w("see open", "Questions"),
      w("its STATE", " file"),
      w("Own", "er: gro", "up (e)."),
      w("produced by group", " (b)"),
      w("(s1", "a-r9: an app's tsconfig)"),
      w("seen in m2", "a-33"),
      w("m2", "x-14 and"),
      w("s1", "b-n1"),
      w("s2", "-pr1"),
    ]) expect(privateCitations(s).map((c) => c.match), s).not.toEqual([]);
  });

  it("rule ids, path data and ordinary words are not citations", () => {
    for (const s of [
      "SR-001, ER-004 and SR-021",
      '<path d="M0 0L10 10M0,0" />',
      "a $M2 macro, M10 and M2.x",
      "openQuestions is removed at import",
      "the owner of the account decides",
      "a decision tree; review the round trip",
      "the design of the API, section 3 of the README",
      "an s3-bucket, a v8-flag, e2e-12, h264-1 and @scope/m2a-1",
    ]) expect(privateCitations(s), s).toEqual([]);
  });

  it("no public file holds one", () => {
    const hits: string[] = [];
    for (const f of files(PACKAGE_ROOT, leftOut())) {
      for (const c of privateCitations(readFileSync(f, "utf8"))) hits.push(`${path.relative(PACKAGE_ROOT, f)}:${c.line}: ${c.what} (${c.match})`);
    }
    expect(hits).toEqual([]);
  });
});
