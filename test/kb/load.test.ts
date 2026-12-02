// The bundled knowledge base: every imported vendor, sorted, with the oldest check date, loaded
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

  it("gives the oldest vendor check date", () => {
    expect(kb.checked).toBe([...kb.vendors.map((v) => v.checked)].sort()[0]);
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
