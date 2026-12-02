// The tool's name is written once, in src/name.ts. Everything else imports it. package.json cannot
// import, so it is checked to agree instead. Fixtures are inputs and may contain the name
// (suppression comments), so they are not searched.

import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { TOOL_NAME } from "../src/name.ts";
import { PACKAGE_ROOT } from "./harness/paths.ts";

const SEARCHED = ["src", "scripts", "test"];
const NOT_SEARCHED = new Set(["src/name.ts", "test/fixtures"]);

function filesUnder(rel: string): string[] {
  const abs = path.join(PACKAGE_ROOT, rel);
  if (NOT_SEARCHED.has(rel)) return [];
  if (statSync(abs).isDirectory()) return readdirSync(abs).sort().flatMap((n) => filesUnder(`${rel}/${n}`));
  return [rel];
}

/** Lines that write the name literally (any case). */
export function nameOccurrences(text: string, name: string): number[] {
  const re = new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
  return text.split("\n").flatMap((line, i) => (re.test(line) ? [i + 1] : []));
}

describe("one name constant", () => {
  it("the detector finds the name in any case (self-test)", () => {
    expect(nameOccurrences(`a\nconst n = "${TOOL_NAME.toUpperCase()}";\nb`, TOOL_NAME)).toEqual([2]);
    expect(nameOccurrences("nothing here", TOOL_NAME)).toEqual([]);
  });

  it("no source, script or test file writes the name except src/name.ts", () => {
    const files = SEARCHED.flatMap(filesUnder);
    expect(files.length).toBeGreaterThan(10);
    const hits = files.flatMap((f) =>
      nameOccurrences(readFileSync(path.join(PACKAGE_ROOT, f), "utf8"), TOOL_NAME).map((line) => `${f}:${line}`),
    );
    expect(hits).toEqual([]);
  });

  it("package.json agrees with the constant", () => {
    const pkg = JSON.parse(readFileSync(path.join(PACKAGE_ROOT, "package.json"), "utf8"));
    expect(pkg.name).toBe(TOOL_NAME);
    expect(Object.keys(pkg.bin)).toEqual([TOOL_NAME]);
    expect(pkg.bin[TOOL_NAME]).toBe(`dist/${TOOL_NAME}.mjs`);
    expect(pkg.files).toEqual([`dist/${TOOL_NAME}.mjs`, "THIRD-PARTY-NOTICES.txt"]);
  });
});
