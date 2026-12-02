// The bundled knowledge base: every imported vendor, sorted, with the newest date a row was checked, loaded
// from static imports (no file read, no fetch at run time).

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadKnowledgeBase } from "../../src/kb/load.ts";
import { validateKbVendor } from "../../src/kb/schema.ts";
import { PACKAGE_ROOT } from "../harness/paths.ts";

describe("loadKnowledgeBase", () => {
  const kb = loadKnowledgeBase();

  it("holds every file in kb/, sorted by vendor id", () => {
    const files = readdirSync(path.join(PACKAGE_ROOT, "kb")).filter((f) => f.endsWith(".json")).map((f) => f.replace(/\.json$/, "")).sort();
    const ids = kb.vendors.map((v) => v.vendor);
    expect(ids).toEqual(files);
    expect(ids).toEqual([...ids].sort());
  });

  it("gives the newest date a row was checked: a vendor's check date, or a date a row's evidence was checked or retrieved", () => {
    const dates: string[] = [];
    const visit = (o: unknown, key: string | null): void => {
      if (typeof o === "string" && (key === "checked" || key === "retrieved") && /^\d{4}-\d{2}-\d{2}$/.test(o)) dates.push(o);
      else if (Array.isArray(o)) for (const x of o) visit(x, null);
      else if (o !== null && typeof o === "object") for (const [k, v] of Object.entries(o)) visit(v, k);
    };
    for (const f of readdirSync(path.join(PACKAGE_ROOT, "kb")).filter((x) => x.endsWith(".json"))) visit(JSON.parse(readFileSync(path.join(PACKAGE_ROOT, "kb", f), "utf8")), null);
    const newest = dates.sort().at(-1);
    expect(newest).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(kb.checked).toBe(newest);
    // Newer than every vendor's own check date when a later row was checked after it (the drafts' dates stay as written).
    expect(kb.checked >= [...kb.vendors.map((v) => v.checked)].sort().at(-1)!).toBe(true);
  });

  it("returns the same object every time and the files as written", () => {
    expect(loadKnowledgeBase()).toBe(kb);
    const sentry = JSON.parse(readFileSync(path.join(PACKAGE_ROOT, "kb", "sentry.json"), "utf8"));
    expect(kb.vendors.find((v) => v.vendor === "sentry")).toEqual(sentry);
    for (const v of kb.vendors) expect(validateKbVendor(v)).toEqual([]);
  });

  it("is imported statically, not read from disk", () => {
    const source = readFileSync(path.join(PACKAGE_ROOT, "src", "kb", "load.ts"), "utf8");
    expect(source).not.toMatch(/node:fs|readFile|fetch\(/);
    expect(source.match(/from "\.\.\/\.\.\/kb\/[a-z-]+\.json" with \{ type: "json" \}/g)).toHaveLength(88);
  });
});
