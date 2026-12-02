// The memory a scan uses, checked on the synthetic worst case (5,000 files, every one initialising an
// SDK: every syntax tree is kept for the whole run). Run alone with the timing test (`npm run
// test:timing`, its own CI step), never inside the parallel run. Two limits, both from MEMORY_LIMITS in
// scripts/gen-synthetic.mjs (where the measurement behind them is written): the scan finishes with
// its JavaScript heap capped at MEMORY_LIMITS.heapCapMb (--max-old-space-size, which V8 applies to the scan
// worker too: a heap that grows past it ends the scan with exit 2 and the out-of-memory message), and the
// process's largest resident set (both threads) stays within the running Node.js major's limit (rssLimitFor:
// MEMORY_LIMITS.maxRssMb, or the major's own limit). The measured resident set is printed on every run, with
// the limit and the measurement it comes from.

import { describe, expect, it } from "vitest";
import { BUNDLE_PATH } from "../harness/paths.ts";
// @ts-expect-error a plain .mjs dev script without types
import { MEMORY_LIMITS, generateSynthetic, rssLimitFor } from "../../scripts/gen-synthetic.mjs";

const { heapCapMb: HEAP_CAP_MB } = MEMORY_LIMITS as { heapCapMb: number };
const { limitMb: MAX_RSS_MB, source: MAX_RSS_SOURCE } = (rssLimitFor as () => { limitMb: number; source: string })();

describe("memory on the 5,000-file worst case", () => {
  it(`finishes within a ${HEAP_CAP_MB} MB heap and a ${MAX_RSS_MB} MB resident set (Node ${process.versions.node})`, async () => {
    const { mkdtempSync, readFileSync, rmSync, writeFileSync } = await import("node:fs");
    const os = await import("node:os");
    const nodePath = await import("node:path");
    const { spawnSync } = await import("node:child_process");
    const dir = mkdtempSync(nodePath.join(os.tmpdir(), "memory-"));
    try {
      const tree = nodePath.join(dir, "tree");
      (generateSynthetic as (root: string, o: { sdkShare: number }) => unknown)(tree, { sdkShare: 1 });
      const rssOut = nodePath.join(dir, "rss.txt");
      const preload = nodePath.join(dir, "rss.mjs");
      writeFileSync(preload, `import { writeFileSync } from "node:fs";\nprocess.on("exit", () => writeFileSync(${JSON.stringify(rssOut)}, String(process.resourceUsage().maxRSS)));\n`);
      const r = spawnSync(process.execPath, [`--max-old-space-size=${HEAP_CAP_MB}`, "--import", preload, BUNDLE_PATH, "scan", "--target", tree, "--format", "json"], {
        encoding: "utf8",
        maxBuffer: 1 << 28,
        env: { ...process.env, NO_COLOR: "1" },
      });
      // 0 or 1 (findings at the failing level): the scan finished; 2 is a heap past the cap.
      expect([0, 1], `exit ${r.status} ${r.signal ?? ""} ${r.stderr.slice(-400)}`).toContain(r.status);
      expect(JSON.parse(r.stdout).files.listed).toBe(5002);
      const rssMb = Number(readFileSync(rssOut, "utf8")) / 1024;
      // Written to the process's stdout: the runner keeps a passing test's console.log to itself.
      process.stdout.write(`worst-case resident set ${Math.round(rssMb)} MB on Node ${process.versions.node}; limit ${MAX_RSS_MB} MB (${MAX_RSS_SOURCE})\n`);
      expect(rssMb).toBeLessThanOrEqual(MAX_RSS_MB);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 180000);
});
