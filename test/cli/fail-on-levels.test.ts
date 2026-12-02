// --fail-on error|warning|note|never (default error; the terminal's high|medium|low are the same
// levels). Only findings whose certainty is code or sdk-default and that are neither suppressed nor in
// the baseline count; the summary's first line counts the same findings as the exit code and names it.

import { describe, expect, it, vi } from "vitest";
import { main } from "../../src/cli/main.ts";
import { current, fakeIo, finding, sampleScan } from "./reports.ts";

vi.mock("../../src/pipeline.ts", async () => (await import("./reports.ts")).pipelineMock());

/**
 * The verdict (fails CI, the other groups, suppressed, the exit code): the line under the header,
 * printed again at the bottom; `second` is the line after the bottom copy.
 */
function run(args: string[]): { code: number; totals: string; second: string } {
  const io = fakeIo();
  const code = main(["scan", "--target", ".", ...args], io);
  const lines = io.out.trimEnd().split("\n");
  const top = lines[1] ?? "";
  const bottom = lines.lastIndexOf(top);
  expect(bottom, "the verdict is printed at the top and again at the bottom").toBeGreaterThan(1);
  return { code, totals: top, second: lines[bottom + 1] ?? "" };
}

describe("--fail-on", () => {
  it("default error: an error set in code fails; a warning does not", () => {
    current.scan = sampleScan([finding()]);
    expect(run([])).toMatchObject({ code: 1, totals: "1 finding fails CI (1 high) · exit 1" });
    current.scan = sampleScan([finding({ severity: "warning", certainty: "sdk-default" })]);
    expect(run([])).toMatchObject({ code: 0, totals: "Nothing fails CI · 1 below the CI threshold · exit 0" });
  });

  it("--fail-on warning counts warnings and errors; --fail-on note counts notes too", () => {
    current.scan = sampleScan([finding({ severity: "warning", certainty: "sdk-default" })]);
    expect(run(["--fail-on", "warning"])).toMatchObject({ code: 1, totals: "1 finding fails CI (1 medium) · exit 1" });
    expect(run(["--fail-on", "medium"])).toMatchObject({ code: 1, totals: "1 finding fails CI (1 medium) · exit 1" });
    current.scan = sampleScan([finding({ severity: "note" })]);
    expect(run(["--fail-on", "warning"]).code).toBe(0);
    expect(run(["--fail-on", "note"]).code).toBe(1);
    expect(run(["--fail-on", "low"]).code).toBe(1);
  });

  it("--fail-on never always gives 0", () => {
    current.scan = sampleScan([finding()]);
    expect(run(["--fail-on", "never"])).toMatchObject({ code: 0, totals: "Nothing fails CI · 1 below the CI threshold · exit 0" });
  });

  it("findings that depend on the dashboard, a vendor default or an unresolved value never fail CI", () => {
    for (const certainty of ["vendor-default", "dashboard", "unresolved", "heuristic"] as const) {
      current.scan = sampleScan([finding({ certainty })]);
      expect(run(["--fail-on", "note"]).code, certainty).toBe(0);
    }
  });

  it("a finding in the baseline or suppressed does not count", () => {
    current.scan = sampleScan([finding({ status: "known" })]);
    expect(run([]).code).toBe(0);
    current.scan = { ...sampleScan([finding({ status: "suppressed" })]), suppressed: { count: 1, invalid: [] } };
    const suppressed = run([]);
    expect(suppressed).toMatchObject({ code: 0, totals: "Nothing fails CI · 1 suppressed · exit 0" });
  });
});
