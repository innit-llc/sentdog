// A 5,000-file synthetic tree (2% touching an SDK) is scanned within 3 s. A timing test: it runs
// alone, never inside the parallel `npm test` (where other test files load the machine), through
// `npm run test:timing` (also part of `npm run test:lightness`) and in CI as its own step;
// scripts/measure.mjs keeps the median of 3 as the record.

import { describe, expect, it } from "vitest";
import { BUNDLE_PATH } from "../harness/paths.ts";

describe("scanning 5,000 synthetic files", () => {
  it("takes at most 3 s (the same tree scripts/measure.mjs uses; its median of 3 is the record)", async () => {
    const { mkdtempSync, rmSync } = await import("node:fs");
    const os = await import("node:os");
    const nodePath = await import("node:path");
    const { spawnSync } = await import("node:child_process");
    // @ts-expect-error a plain .mjs dev script without types
    const { generateSynthetic } = await import("../../scripts/gen-synthetic.mjs");
    const dir = mkdtempSync(nodePath.join(os.tmpdir(), "scan-time-"));
    try {
      generateSynthetic(dir, { sdkShare: 0.02 });
      const t0 = Date.now();
      const r = spawnSync(process.execPath, [BUNDLE_PATH, "scan", "--target", dir, "--format", "json"], { encoding: "utf8", maxBuffer: 1 << 28 });
      const ms = Date.now() - t0;
      expect(r.status).toBe(0);
      expect(JSON.parse(r.stdout).files.listed).toBe(5002);
      expect(ms).toBeLessThanOrEqual(3000);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60000);
});
