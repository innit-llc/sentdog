// (npm run test:rule-vendor-free): rule files name no vendor, and the registry is well formed.
// Adding a vendor needs only the knowledge base, init shapes, the combination code and fixtures.

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadKnowledgeBase } from "../../src/kb/load.ts";
import { vendorName } from "../../src/report/labels.ts";
import { RULES } from "../../src/rules/index.ts";
import { CONCERNS } from "../../src/types.ts";
import { PACKAGE_ROOT } from "../harness/paths.ts";

const RULES_DIR = path.join(PACKAGE_ROOT, "src", "rules");
const kb = loadKnowledgeBase();

/** Every word that names a vendor: ids, display names, package names and their scopes, global roots. */
function vendorWords(): string[] {
  const out = new Set<string>();
  for (const v of kb.vendors) {
    out.add(v.vendor);
    out.add(vendorName(v.vendor));
    for (const p of v.packages) out.add(p.name.replace(/^cdn:/, ""));
    for (const s of v.initShapes) for (const m of s.importFrom) out.add(m);
  }
  for (const w of ["sentry", "posthog", "datadog", "mixpanel", "amplitude", "segment", "logrocket", "openreplay", "highlight", "rrweb", "smartlook", "statsig", "fullstory", "hotjar", "clarity", "heap"]) out.add(w);
  return [...out].filter((w) => w.length >= 4).sort();
}

describe("rule files name no vendor", () => {
  const files = readdirSync(RULES_DIR).filter((f) => f.endsWith(".ts")).sort();
  const words = vendorWords();
  for (const f of files) {
    it(f, () => {
      // A method call (`.split(`) is code, not a mention: a vendor whose name is also a method name
      // (Split) is named only where the word is not called as a method.
      const text = readFileSync(path.join(RULES_DIR, f), "utf8").toLowerCase().replace(/\.[a-z_$][a-z0-9_$]*\(/g, ".(");
      const found = words.filter((w) => new RegExp(`(?<![a-z0-9])${w.toLowerCase().replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}(?![a-z0-9])`).test(text));
      expect(found).toEqual([]);
    });
  }
});

describe("the registry", () => {
  it("is sorted by id, ids are unique and well formed, and every rule file is registered once", () => {
    const ids = RULES.map((r) => r.id);
    expect([...ids].sort()).toEqual(ids);
    expect(new Set(ids).size).toBe(ids.length);
    for (const r of RULES) {
      expect(r.id).toMatch(/^(SR|AC|ID|ER|CN|SH|RG|OW|AI)-\d{3}$/);
      expect(CONCERNS).toContain(r.concern);
      expect(["error", "warning", "note"]).toContain(r.severity);
      for (const t of [r.title, r.looksAt, r.why, r.remediation]) expect(t.trim()).not.toBe("");
    }
    const ruleFiles = readdirSync(RULES_DIR).filter((f) => /^[A-Z]{2}-\d{3}\.ts$/.test(f)).map((f) => f.replace(/\.ts$/, "")).sort();
    expect(ruleFiles).toEqual(ids);
  });
});
