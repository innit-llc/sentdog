// The destination is the vendor cloud with its region, another host, or unknown; an unverified
// region is "unknown"; a proxy or tunnel wins; only the host is kept (no user info, path or query);
// with nothing in code, the region option's verified default is used.

import { describe, expect, it, vi } from "vitest";
import { computeDestination } from "../../src/effective/effective.ts";
import { kbDefault, kbOf, lookupKey, option, region, site, v, vendor } from "../effective/fakes.ts";

vi.mock("../../src/kb/lookup.ts", async (orig) => (await import("../effective/mocks.ts")).lookupMock(orig));

const kb = kbOf(
  vendor({
    options: [
      option("dsn", "key.embedded", { risky: [{ op: "non-empty" }] }),
      option("tunnel", "transport.proxy", { risky: [{ op: "non-empty" }] }),
      option("apiHost", "transport.region", { risky: [{ op: "non-empty" }], defaults: [kbDefault("*", "https://us.ingest.example.test")] }),
    ],
    regions: [region("o*.ingest.eu.example.test", "EU"), region("us.ingest.example.test | us-assets.example.test", "US"), region("o*.ingest.example.test", "US (inference)", "unverified")],
  }),
);

describe("where the data goes", () => {
  it("a DSN host in a verified region: vendor cloud, EU, host only", () => {
    const d = computeDestination(site({ config: v.obj({ dsn: v.lit("https://public:secret@o12.ingest.eu.example.test/34?x=1") }) }), kb);
    expect(d).toEqual({ kind: "vendor-cloud", region: "EU", host: "o12.ingest.eu.example.test" });
  });

  it("a host whose region is unverified: vendor cloud, region unknown", () => {
    expect(computeDestination(site({ config: v.obj({ dsn: v.lit("https://k@o9.ingest.example.test/1") }) }), kb)).toEqual({ kind: "vendor-cloud", region: "unknown", host: "o9.ingest.example.test" });
  });

  it("any other host: another host, region unknown", () => {
    expect(computeDestination(site({ config: v.obj({ apiHost: v.lit("https://collect.company.test/ingest") }) }), kb)).toEqual({ kind: "other-host", region: "unknown", host: "collect.company.test" });
  });

  it("a tunnel or proxy wins; a relative path is the app's own site", () => {
    const s = site({ config: v.obj({ tunnel: v.lit("/monitoring"), dsn: v.lit("https://k@o12.ingest.eu.example.test/1") }) });
    expect(computeDestination(s, kb)).toEqual({ kind: "other-host", region: "unknown", host: null });
  });

  it("a DSN from the environment: unknown", () => {
    expect(computeDestination(site({ config: v.obj({ dsn: v.env("DSN") }) }), kb)).toEqual({ kind: "unknown", region: "unknown", host: null });
  });

  it("hosts that differ between branches: unknown", () => {
    const s = site({ config: v.obj({ apiHost: v.oneOf([v.lit("https://us.ingest.example.test"), v.lit("https://o1.ingest.eu.example.test")]) }) });
    expect(computeDestination(s, kb).kind).toBe("unknown");
  });

  it("nothing in code: the verified default of the region option", () => {
    expect(computeDestination(site(), kb, lookupKey())).toEqual({ kind: "vendor-cloud", region: "US", host: "us.ingest.example.test" });
    expect(computeDestination(site(), kb)).toEqual({ kind: "unknown", region: "unknown", host: null });
  });
});
