// The resident-set limits of the memory test (test/timing/memory.test.ts), per Node.js major: each limit
// names the measurement it comes from, and the heap cap is one for every major.

import { describe, expect, it } from "vitest";
// @ts-expect-error a plain .mjs dev script without types
import { MEMORY_LIMITS, RSS_LIMIT_SOURCES, rssLimitFor } from "../../scripts/gen-synthetic.mjs";

type Limit = { limitMb: number; source: string };
const limitFor = rssLimitFor as (major?: number) => Limit;
const limits = MEMORY_LIMITS as { heapCapMb: number; maxRssMb: number; maxRssMbByMajor: Record<string, number> };

describe("the memory test's limits per Node.js major", () => {
  it("Node 24 has its own resident-set limit, above the 1,764 MB its CI job measured, with that measurement as its source", () => {
    const l = limitFor(24);
    expect(l.limitMb).toBeGreaterThan(1764);
    expect(l.source).toMatch(/1,764 MB/);
    expect(l.source).toMatch(/24\.22\.3/);
  });

  it("a major without a limit of its own uses the measured default, and the heap cap is the same for every major", () => {
    expect(limitFor(22)).toEqual({ limitMb: limits.maxRssMb, source: (RSS_LIMIT_SOURCES as Record<string, string>)["default"] });
    expect(limitFor(26).limitMb).toBe(limits.maxRssMb);
    expect(limits.heapCapMb).toBe(1536);
    for (const major of Object.keys(limits.maxRssMbByMajor)) expect((RSS_LIMIT_SOURCES as Record<string, string>)[major], `source for Node ${major}`).toBeTruthy();
  });

  it("the running major's limit is the one rssLimitFor gives without an argument", () => {
    expect(limitFor()).toEqual(limitFor(Number(process.versions.node.split(".")[0])));
  });
});
