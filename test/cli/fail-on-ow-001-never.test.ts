// OW-001 never counts for the exit code in the first release, whatever --fail-on says.
import { describe, expect, it, vi } from "vitest";
import { main } from "../../src/cli/main.ts";
import { current, fakeIo, finding, sampleScan } from "./reports.ts";

vi.mock("../../src/pipeline.ts", async () => (await import("./reports.ts")).pipelineMock());

describe("OW-001", () => {
  it("does not fail CI at any level, and the totals line agrees", () => {
    current.scan = sampleScan([finding({ ruleId: "OW-001", severity: "warning", certainty: "code", concern: "own.payload" })]);
    for (const level of ["error", "warning", "note"]) {
      const io = fakeIo();
      expect(main(["scan", "--target", ".", "--fail-on", level], io), level).toBe(0);
      expect(io.out).not.toContain("Fails CI (");
      expect(io.out).toContain("set in code · not counted in this release");
      expect(io.out.trimEnd().split("\n").at(-3)).toMatch(/^Nothing fails CI .* exit 0$/);
    }
  });
});
