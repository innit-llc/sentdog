// Version arithmetic (used by the lockfile readers here and by the knowledge-base lookup).

import { describe, expect, it } from "vitest";
import { compareVersions, exactVersionOf, isReadableRange, parseVersion, satisfies, satisfiesNpm } from "../../src/version/semver.ts";

describe("parseVersion", () => {
  it("reads x.y.z with a pre-release and ignores build metadata", () => {
    expect(parseVersion("10.57.0")).toEqual({ major: 10, minor: 57, patch: 0, prerelease: [] });
    expect(parseVersion("2.0.0-alpha.20")).toEqual({ major: 2, minor: 0, patch: 0, prerelease: ["alpha", 20] });
    expect(parseVersion("1.2.3+build.7")?.patch).toBe(3);
  });
  it("returns null for anything that is not a version", () => {
    for (const s of ["1.2", "latest", "^1.2.3", "01.2.3", "1.2.3.4", "workspace:*", "", "0.0.0-use local"]) {
      expect(parseVersion(s)).toBeNull();
    }
  });
});

describe("compareVersions", () => {
  it("orders by semver precedence, pre-releases before the release", () => {
    const sorted = ["1.10.0", "1.2.0", "1.2.0-beta.2", "1.2.0-beta.10", "1.2.0-alpha", "0.9.9"].sort(compareVersions);
    expect(sorted).toEqual(["0.9.9", "1.2.0-alpha", "1.2.0-beta.2", "1.2.0-beta.10", "1.2.0", "1.10.0"]);
  });
  it("is a total order: unreadable strings sort after versions, by code unit", () => {
    expect(["b", "2.0.0", "a", "1.0.0"].sort(compareVersions)).toEqual(["1.0.0", "2.0.0", "a", "b"]);
  });
});

describe("satisfies: the ranges the knowledge base writes", () => {
  const cases: [string, string, boolean][] = [
    ["10.57.0", ">=8.0.0 <=10.57.0", true],
    ["10.58.0", ">=8.0.0 <=10.57.0", false],
    ["7.23.9", "<7.24.0", true],
    ["7.24.0", "<7.24.0", false],
    ["7.24.0", ">=7.24.0 <7.29.0", true],
    ["1.454.4", ">=1.100.0 <=1.454.4", true],
    // A version newer than the last verified one is outside the verified range (the version cap decides what follows).
    ["1.460.0", ">=1.100.0 <=1.454.4", false],
    ["2.0.7", ">=2.0.0 <=2.0.6 || 2.0.8", false],
    ["2.0.8", ">=2.0.0 <=2.0.6 || 2.0.8", true],
    ["17.0.0", "16.4.10 - 19.1.3", true],
    ["19.2.0", "16.4.10 - 19.1.3", false],
    ["12.0.0", ">=11.0.0", true],
  ];
  for (const [version, range, expected] of cases) {
    it(`${version} in "${range}" is ${expected}`, () => expect(satisfies(version, range)).toBe(expected));
  }
});

describe("satisfies: package.json ranges", () => {
  const cases: [string, string, boolean][] = [
    ["1.9.9", "^1.2.0", true],
    ["2.0.0", "^1.2.0", false],
    ["0.2.9", "^0.2.3", true],
    ["0.3.0", "^0.2.3", false],
    ["0.0.4", "^0.0.3", false],
    ["1.2.9", "~1.2.0", true],
    ["1.3.0", "~1.2.0", false],
    ["1.2.7", "1.2.x", true],
    ["1.3.0", "1.2", false],
    ["1.99.0", "1", true],
    ["5.0.0", "*", true],
    ["2.0.0", ">1", true],
    ["1.9.0", ">1", false],
    ["1.2.9", "<=1.2", true],
    ["1.3.0", "<=1.2", false],
    ["1.2.3", ">= 1.2.3 < 2", true],
    ["1.2.3", "=1.2.3", true],
    ["1.2.3", "v1.2.3", true],
  ];
  for (const [version, range, expected] of cases) {
    it(`${version} in "${range}" is ${expected}`, () => expect(satisfies(version, range)).toBe(expected));
  }
});

describe("satisfiesNpm: pre-releases follow npm's rule (outside unless the range names that tuple)", () => {
  it("excludes a pre-release from a plain range", () => {
    expect(satisfiesNpm("11.0.0-beta.1", ">=10.4.0 <11.0.0")).toBe(false);
    expect(satisfiesNpm("10.80.0-alpha.1", ">=10.4.0 <11.0.0")).toBe(false);
    expect(satisfiesNpm("2.15.0-alpha.0", ">=2.1.0 <=2.15.0")).toBe(false);
    expect(satisfiesNpm("11.0.0-beta.1", ">=11.0.0")).toBe(false);
  });
  it("admits a pre-release when a comparator names the same version with a pre-release", () => {
    expect(satisfiesNpm("2.0.0-alpha.21", ">=2.0.0-alpha.20 <=2.2.2")).toBe(true);
    expect(satisfiesNpm("2.0.0-alpha.19", ">=2.0.0-alpha.20 <=2.2.2")).toBe(false);
  });
});

describe("satisfies: a pre-release between a checked range's first and last checked versions is inside", () => {
  it("admits a pre-release of a checked major between the bounds", () => {
    expect(satisfies("2.15.0-alpha.0", ">=2.1.0 <=2.15.0")).toBe(true);
    expect(satisfies("2.9.0-beta.3", ">=2.1.0 <=2.15.0")).toBe(true);
    expect(satisfies("10.80.0-alpha.1", ">=10.4.0 <11.0.0")).toBe(true);
    expect(satisfies("1.4.0-rc.1", "^1.2.0")).toBe(true);
  });
  it("keeps a newer, an older or an unchecked major's pre-release outside", () => {
    expect(satisfies("2.16.0-alpha.0", ">=2.1.0 <=2.15.0")).toBe(false);
    expect(satisfies("2.1.0-alpha.0", ">=2.1.0 <=2.15.0")).toBe(false);
    expect(satisfies("11.0.0-beta.1", ">=10.4.0 <11.0.0")).toBe(false);
    expect(satisfies("2.15.0-alpha.0", ">=2.1.0 <2.15.0")).toBe(false);
    expect(satisfies("2.15.0-alpha.0", "2.15.0")).toBe(false);
  });
  it("keeps a pre-release outside a range without both bounds", () => {
    expect(satisfies("11.0.0-beta.1", ">=11.0.0")).toBe(false);
    expect(satisfies("12.0.0-beta.1", ">=11.0.0")).toBe(false);
    expect(satisfies("1.0.0-beta.1", "<=2.0.0")).toBe(false);
    expect(satisfies("1.5.0-beta.1", "*")).toBe(false);
  });
  it("still admits a pre-release a comparator names", () => {
    expect(satisfies("2.0.0-alpha.21", ">=2.0.0-alpha.20 <=2.2.2")).toBe(true);
    expect(satisfies("2.0.0-alpha.19", ">=2.0.0-alpha.20 <=2.2.2")).toBe(false);
  });
  it("reads each alternative of a range on its own", () => {
    expect(satisfies("3.2.0-beta.1", ">=1.0.0 <=1.9.0 || >=3.0.0 <=3.4.0")).toBe(true);
    expect(satisfies("2.2.0-beta.1", ">=1.0.0 <=1.9.0 || >=3.0.0 <=3.4.0")).toBe(false);
  });
});

describe("satisfies never guesses", () => {
  it("returns null for ranges it cannot read", () => {
    for (const r of ["9.47.2, 11.17.0", "classic and v5", "CDN recorder served 2026-11-25", "workspace:*", "catalog:", "latest", "npm:other@^1", "x.2.3"]) {
      expect(satisfies("1.0.0", r)).toBeNull();
      expect(isReadableRange(r)).toBe(false);
    }
  });
  it("returns null for a version it cannot read", () => expect(satisfies("next", "*")).toBeNull());
});

describe("exactVersionOf", () => {
  it("gives the pinned version for an exact specifier only", () => {
    expect(exactVersionOf("1.2.3")).toBe("1.2.3");
    expect(exactVersionOf("=1.2.3")).toBe("1.2.3");
    expect(exactVersionOf("v1.2.3")).toBe("1.2.3");
    expect(exactVersionOf("^1.2.3")).toBeNull();
    expect(exactVersionOf("1.2")).toBeNull();
  });
});
