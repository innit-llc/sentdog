// The version in a CDN URL; an unversioned or "latest" URL is the latest as of the knowledge base's
// check date (a "latest" source, which the lookup never treats as sdk-default).

import { describe, expect, it } from "vitest";
import { versionFromScriptUrl } from "../../src/version/version.ts";
import { loc } from "./helpers.ts";

const at = loc("public/index.html", 3);
const v = (url: string) => versionFromScriptUrl(url, at);

describe("versioned CDN URLs", () => {
  it("reads a version path segment", () => {
    expect(v("https://cdn.example-vendor.com/10.1.0/bundle.min.js")).toEqual({
      package: "cdn:cdn.example-vendor.com",
      version: "10.1.0",
      range: null,
      source: { kind: "cdn-url", url: "https://cdn.example-vendor.com/10.1.0/bundle.min.js", location: at },
    });
    expect(v("//static.example-vendor.io/v7.6.0/index.js")?.version).toBe("7.6.0");
  });
  it("reads a version in the file name", () => {
    expect(v("https://cdn.example-vendor.com/libs/example-browser-2.11.1-min.js.gz")?.version).toBe("2.11.1");
    expect(v("https://cdn.example-vendor.com/libs/example-8.21.11-min.gz.js")?.version).toBe("8.21.11");
  });
  it("reads npm CDNs by package name", () => {
    expect(v("https://cdn.jsdelivr.net/npm/example-sdk@2.5.1/dist/index.js")).toMatchObject({ package: "example-sdk", version: "2.5.1" });
    expect(v("https://unpkg.com/@example/scoped@3.1.0/dist/x.js")).toMatchObject({ package: "@example/scoped", version: "3.1.0" });
    expect(v("https://unpkg.com/example-sdk@^2/dist/x.js")).toMatchObject({ package: "example-sdk", version: null, range: "^2" });
  });
  it("gives only a major for a major-only path, never the overall latest", () => {
    expect(v("https://agent.example-vendor.com/us1/v5/example-rum.js")).toMatchObject({ version: null, range: "5.x", source: { kind: "cdn-url" } });
    expect(v("https://agent.example-vendor.com/example-rum-v4.js")).toMatchObject({ version: null, range: "4.x" });
  });
  it("does not pick when two versions appear", () => {
    expect(v("https://cdn.example-vendor.com/1.2.3/example-2.0.0.js")).toMatchObject({ version: null, range: null, source: { kind: "cdn-url" } });
  });
});

describe("unversioned and latest URLs", () => {
  for (const url of [
    "https://cdn.example-vendor.com/libs/example-2-latest.min.js",
    "https://assets.example-vendor.com/static/array.js",
    "https://cdn.example-vendor.com/Example.min.js?v=1.2.3",
    "https://unpkg.com/example-sdk",
    "https://cdn.jsdelivr.net/npm/example-sdk@latest/dist/index.js",
  ]) {
    it(`${url} is the latest`, () => expect(v(url)?.source).toEqual({ kind: "latest", reason: "latest-cdn", location: at }));
  }
  it("returns null for what is not an http(s) URL", () => {
    expect(v("data:text/javascript,1")).toBeNull();
    expect(v("not a url")).toBeNull();
  });
});
