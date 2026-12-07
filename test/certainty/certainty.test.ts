// A finding is as certain as its weakest part; only code and sdk-default can fail CI; a default
// beyond the verified range keeps the cap lookupDefault gives (vendor-default) and its check date;
// no verified default leaves the setting undecided.

import { describe, expect, it, vi } from "vitest";
import { asStrongAsCode, canFailCi, weakest } from "../../src/effective/certainty.ts";
import { computeEffective, computeEnablement } from "../../src/effective/effective.ts";
import { CERTAINTY_ORDER, type KbDefaultLookup } from "../../src/types.ts";
import { config, kbDefault, kbOf, lookupKey, option, site, vendor } from "../effective/fakes.ts";

const answer: { next: Partial<KbDefaultLookup> } = { next: {} };

vi.mock("../../src/kb/lookup.ts", async (orig) => {
  const f = await import("../effective/fakes.ts");
  return {
    ...(await orig<object>()),
    vendorOf: f.vendorOf,
    optionsForConcern: f.optionsForConcern,
    lookupDefault: (_kb: unknown, key: { vendor: string }, optionId: string) => ({ vendor: key.vendor, optionId, found: "none", value: null, status: null, matched: null, checked: "2026-11-25", certaintyCap: "unresolved", ...answer.next }),
  };
});

describe("certainty arithmetic", () => {
  it("weakest picks the weakest part, strongest first", () => {
    expect(weakest("code")).toBe("code");
    expect(weakest("code", "sdk-default")).toBe("sdk-default");
    expect(weakest("dashboard", "code", "vendor-default")).toBe("dashboard");
    expect(weakest("heuristic", "unresolved")).toBe("heuristic");
    for (const c of CERTAINTY_ORDER) expect(weakest("code", c)).toBe(c);
  });

  it("only code, remote and sdk-default can fail CI; remote ranks just below code", () => {
    // "remote": a project setting fetched with --resolve-remote, shown with the time it was fetched. It
    // is read as a declared dashboard value is, which counts as strong as code.
    expect(CERTAINTY_ORDER.filter(canFailCi)).toEqual(["code", "remote", "sdk-default"]);
    expect(weakest("remote", "code")).toBe("remote");
    expect(weakest("remote", "sdk-default")).toBe("sdk-default");
    expect(weakest("remote", "dashboard")).toBe("dashboard");
    expect(CERTAINTY_ORDER.filter(asStrongAsCode)).toEqual(["code", "remote"]);
  });
});

describe("defaults are capped by the knowledge base lookup", () => {
  const kb = kbOf(vendor({ options: [option("ip", "pii.ip", { risky: [{ op: "equals", value: true }], defaults: [kbDefault(">=1.0.0 <=2.3.0", true)] })] }));
  const settingFor = () => {
    const s = site();
    return computeEffective(s, lookupKey("2.9.0"), kb, config(), computeEnablement(s, lookupKey("2.9.0"), kb, config())).find((e) => e.concern === "pii.ip");
  };

  it("a version newer than the last verified one, same major: the last value, at most vendor-default, with the check date", () => {
    answer.next = { found: "newer-same-major", value: true, status: "verified-code", matched: ">=1.0.0 <=2.3.0", certaintyCap: "vendor-default" };
    const s = settingFor();
    expect([s?.state, s?.certainty, s?.decidedBy.winner]).toEqual(["exposed", "vendor-default", "vendor-default"]);
    expect(s?.provenance).toEqual([{ kind: "kb-default", vendor: "acme", optionId: "ip", matched: ">=1.0.0 <=2.3.0", status: "verified-code", checked: "2026-11-25", value: true }]);
  });

  it("an unversioned snippet or a latest CDN: never sdk-default", () => {
    answer.next = { found: "latest-unversioned", value: true, status: "verified-code", matched: ">=1.0.0 <=2.3.0", certaintyCap: "vendor-default" };
    expect(settingFor()?.certainty).toBe("vendor-default");
  });

  it("another major version: no value, could not resolve", () => {
    answer.next = { found: "none", certaintyCap: "unresolved" };
    expect([settingFor()?.state, settingFor()?.certainty]).toEqual(["unknown", "unresolved"]);
  });

  it("a default is never stronger than sdk-default, even if a lookup said code", () => {
    answer.next = { found: "exact", value: true, status: "verified-code", matched: "*", certaintyCap: "code" };
    expect(settingFor()?.certainty).toBe("sdk-default");
  });
});
