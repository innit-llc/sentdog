// The delivery is part of the key; CDN and snippet deliveries have no defaults package; an
// unversioned snippet or a latest CDN is the latest as of the knowledge base's check date; the
// loader script's SDK version is chosen in the vendor's settings, so it is unknown.

import { afterAll, describe, expect, it } from "vitest";
import type { PackageVersion } from "../../src/types.ts";
import { kbLookupKey } from "../../src/version/kb-key.ts";
import { removeTargets, target } from "./helpers.ts";
import { at, kbOf, site, vendorKb } from "./kb-fixture.ts";

afterAll(removeTargets);

const kb = kbOf(vendorKb("sentry", [["example-sdk", "entry"]]));
const t = target({ "public/index.html": "" });
const key = (over: Parameters<typeof site>[0], version: PackageVersion | null = null) => kbLookupKey(site(over), version, kb, t.fs, t.index);

describe("CDN deliveries", () => {
  it("a versioned CDN URL gives its version and no defaults package", () => {
    expect(key({ vendor: "sentry", delivery: "cdn-versioned", scriptUrl: "https://cdn.example-vendor.com/10.1.0/bundle.min.js" })).toEqual({
      vendor: "sentry",
      defaultsPackage: null,
      version: {
        package: "cdn:cdn.example-vendor.com",
        version: "10.1.0",
        range: null,
        source: { kind: "cdn-url", url: "https://cdn.example-vendor.com/10.1.0/bundle.min.js", location: at },
      },
      delivery: "cdn-versioned",
      defaultsDate: null,
      defaultsDateUnresolved: null,
    });
  });
  it("a latest CDN gives a latest source", () => {
    expect(key({ vendor: "sentry", delivery: "cdn-latest", scriptUrl: "https://cdn.example-vendor.com/libs/example-latest.min.js" }).version?.source).toEqual({
      kind: "latest",
      reason: "latest-cdn",
      location: at,
    });
    expect(key({ vendor: "sentry", delivery: "cdn-latest" }).version?.source).toMatchObject({ kind: "latest", reason: "latest-cdn" });
  });
  it("a version the caller already resolved is kept", () => {
    const given: PackageVersion = { package: "cdn:x", version: "9.0.0", range: null, source: { kind: "cdn-url", url: "https://x.test/9.0.0/a.js", location: at } };
    expect(key({ vendor: "sentry", delivery: "cdn-versioned", scriptUrl: "https://x.test/9.0.0/a.js" }, given).version).toBe(given);
  });
});

describe("snippets and loader scripts", () => {
  it("an unversioned snippet is the latest (reason: unversioned snippet)", () => {
    expect(key({ vendor: "sentry", delivery: "snippet" }).version).toEqual({
      package: "sentry:snippet",
      version: null,
      range: null,
      source: { kind: "latest", reason: "unversioned-snippet", location: at },
    });
    expect(key({ vendor: "sentry", delivery: "snippet", scriptUrl: "https://assets.example-vendor.com/static/array.js" }).version?.source).toMatchObject({
      kind: "latest",
      reason: "unversioned-snippet",
    });
  });
  it("a loader script's version is unknown, whatever its URL says", () => {
    const k = key({ vendor: "sentry", delivery: "loader-script", scriptUrl: "https://loader.example-vendor.com/0123abcd.min.js" });
    expect(k.defaultsPackage).toBeNull();
    expect(k.delivery).toBe("loader-script");
    expect(k.version).toMatchObject({
      version: null,
      source: { kind: "unknown", reason: "the loader script loads the SDK version chosen in the vendor's project settings" },
    });
  });
});
