// Version caps as lookupDefault applies them: the certainty a knowledge-base default can support, for versions
// inside, newer than and outside what was verified, for unversioned snippets and latest CDNs, and
// for unverified, prose, delivered-script and dashboard values. The requirements name
// test/certainty/ for the caps as a whole; this file covers the knowledge-base part.

import { describe, expect, it } from "vitest";
import { loadKnowledgeBase } from "../../src/kb/load.ts";
import { lookupDefault, optionsForConcern, shapeHasConcern, vendorOf } from "../../src/kb/lookup.ts";
import type { Delivery, KbDefault, KbLookupKey, KbOption, KnowledgeBase, PackageVersion, VendorId } from "../../src/types.ts";

const row = (range: string, value: unknown, checked: string[], status: KbDefault["status"] = "verified-code", extra: Partial<KbDefault> = {}): KbDefault => ({
  versions: range,
  value,
  checkedVersions: checked,
  status,
  evidence: status === "unverified" ? [] : [{ kind: "doc", url: "https://example.com/", quote: "q", retrieved: "2026-01-02" }],
  appliesTo: { kind: "semver", range },
  ...extra,
});

const option = (id: string, defaults: KbDefault[], type = "boolean"): KbOption => ({
  id,
  concern: "replay.text",
  where: "x",
  type,
  defaults,
  riskyValues: [],
  effect: "",
  dashboard: { canSet: false, precedence: "code only", evidence: [] },
});

const KB: KnowledgeBase = {
  checked: "2026-01-02",
  vendors: [
    {
      vendor: "posthog",
      checked: "2026-01-02",
      packages: [],
      initShapes: [],
      markers: [],
      regions: [],
      keys: [],
      scrubbingHooks: [],
      notVisibleFromCode: [],
      options: [
        option("code", [row(">=1.0.0 <2.0.0", true, ["1.0.0", "1.5.0"]), row(">=2.0.0 <=2.3.0", false, ["2.0.0", "2.3.0"])]),
        option("doc", [row(">=1.0.0 <=2.3.0", true, ["1.0.0", "2.3.0"], "verified-doc")]),
        option("unverified", [row(">=1.0.0 <=2.3.0", true, ["1.0.0", "2.3.0"], "unverified")]),
        option("mixed", [row(">=1.0.0 <=2.3.0", true, ["1.0.0", "2.3.0"]), row(">=2.0.0 <=2.3.0", false, [], "unverified")]),
        option("same", [row(">=1.0.0 <2.0.0", true, ["1.0.0"]), row(">=2.0.0 <=2.3.0", true, ["2.3.0"])]),
        option("prose", [row(">=1.0.0 <=2.3.0", "unset until the dashboard says otherwise", ["2.3.0"])]),
        option("proseMachine", [row(">=1.0.0 <=2.3.0", "unset until the dashboard says otherwise", ["2.3.0"], "verified-code", { machine: null })]),
        option("literal", [row(">=1.0.0 <=2.3.0", "always", ["2.3.0"])], "'always'|'never'"),
        option("open", [row(">=1.0.0", true, ["1.0.0", "1.4.0"])]),
        option("dated", [row(">=1.0.0 <=2.3.0", "false; true when defaults >= '2026-01-01'", ["2.3.0"], "verified-code", { machine: false })]),
        option("delivered", [{ ...row("x", true, []), versions: "served recorder", appliesTo: { kind: "delivered-script", checked: "2026-01-02" } }]),
        option("dashboard", [{ ...row("x", "balanced", [], "verified-doc"), versions: "n/a", appliesTo: { kind: "dashboard" } }], "'balanced'|'strict'"),
      ],
    },
  ],
};

function key(version: string | null, delivery: Delivery = "npm", extra: Partial<KbLookupKey> = {}, vendor: VendorId = "posthog"): KbLookupKey {
  const pv: PackageVersion | null =
    version === null
      ? null
      : { package: "posthog-js", version, range: null, source: { kind: "lockfile", file: "package-lock.json", manager: "npm", formatVersion: "3", line: 1 } };
  return { vendor, defaultsPackage: "posthog-js", version: pv, delivery, defaultsDate: null, ...extra };
}

const latestKey = (): KbLookupKey => ({
  ...key(null, "cdn-latest"),
  version: { package: "posthog-js", version: null, range: null, source: { kind: "latest", reason: "latest-cdn", location: { file: "a.html", startLine: 1, startColumn: 1, endLine: 1, endColumn: 2 } } },
});

describe("lookupDefault caps defaults by version", () => {
  it("an exact match of verified code gives sdk-default", () => {
    expect(lookupDefault(KB, key("1.2.0"), "code")).toMatchObject({ found: "exact", value: true, status: "verified-code", matched: ">=1.0.0 <2.0.0", certaintyCap: "sdk-default", checked: "2026-01-02" });
  });

  it("a bisected range covers versions between its checked ones", () => {
    expect(lookupDefault(KB, key("1.7.0"), "code")).toMatchObject({ found: "exact", value: true, certaintyCap: "sdk-default" });
  });

  it("a newer version in the same major gives the last verified value at vendor-default", () => {
    const r = lookupDefault(KB, key("2.5.0"), "code");
    expect(r).toMatchObject({ found: "newer-same-major", value: false, certaintyCap: "vendor-default", checked: "2026-01-02" });
    expect(r.matched).toContain("2.3.0");
  });

  it("another major, or a version below every range, gives none and unresolved", () => {
    expect(lookupDefault(KB, key("3.0.0"), "code")).toMatchObject({ found: "none", value: null, certaintyCap: "unresolved" });
    expect(lookupDefault(KB, key("0.9.0"), "code")).toMatchObject({ found: "none", certaintyCap: "unresolved" });
  });

  it("an unversioned snippet or a latest CDN never gives sdk-default", () => {
    expect(lookupDefault(KB, key(null, "snippet"), "code")).toMatchObject({ found: "latest-unversioned", value: false, certaintyCap: "vendor-default" });
    expect(lookupDefault(KB, latestKey(), "code")).toMatchObject({ found: "latest-unversioned", value: false, certaintyCap: "vendor-default" });
    expect(lookupDefault(KB, key(null, "loader-script"), "code").certaintyCap).toBe("vendor-default");
  });

  it("a value verified from documents only is capped at vendor-default", () => {
    expect(lookupDefault(KB, key("1.2.0"), "doc")).toMatchObject({ found: "exact", status: "verified-doc", certaintyCap: "vendor-default" });
  });

  it("an unverified value is never returned, alone or overlapping a verified one", () => {
    expect(lookupDefault(KB, key("1.2.0"), "unverified")).toMatchObject({ found: "none", value: null, status: null, certaintyCap: "unresolved" });
    expect(lookupDefault(KB, key("2.1.0"), "mixed")).toMatchObject({ found: "none", certaintyCap: "unresolved" });
    expect(lookupDefault(KB, key("1.2.0"), "mixed")).toMatchObject({ found: "exact", value: true });
  });

  it("an unknown version uses the value only when every range agrees, and caps it", () => {
    expect(lookupDefault(KB, key(null), "same")).toMatchObject({ found: "exact", value: true, certaintyCap: "vendor-default" });
    expect(lookupDefault(KB, key(null), "code")).toMatchObject({ found: "none", certaintyCap: "unresolved" });
  });

  it("prose is never read as a value; a machine field or a literal of the type is", () => {
    expect(lookupDefault(KB, key("2.0.0"), "prose")).toMatchObject({ found: "none" });
    expect(lookupDefault(KB, key("2.0.0"), "proseMachine")).toMatchObject({ found: "exact", value: null, certaintyCap: "sdk-default" });
    expect(lookupDefault(KB, key("2.0.0"), "literal")).toMatchObject({ found: "exact", value: "always" });
  });

  it("an open upper bound is not verified above the last checked version", () => {
    expect(lookupDefault(KB, key("1.2.0"), "open")).toMatchObject({ found: "exact", certaintyCap: "sdk-default" });
    expect(lookupDefault(KB, key("1.9.0"), "open")).toMatchObject({ found: "newer-same-major", certaintyCap: "vendor-default" });
  });

  it("a value that depends on the defaults date is used only when no date is set", () => {
    expect(lookupDefault(KB, key("2.0.0"), "dated")).toMatchObject({ found: "exact", value: false });
    expect(lookupDefault(KB, key("2.0.0", "npm", { defaultsDate: "2026-02-01" }), "dated")).toMatchObject({ found: "none" });
  });

  it("delivered-script values apply to any version at vendor-default; dashboard values at dashboard", () => {
    expect(lookupDefault(KB, key("9.9.9"), "delivered")).toMatchObject({ found: "exact", value: true, certaintyCap: "vendor-default", matched: "delivered script checked 2026-01-02" });
    expect(lookupDefault(KB, key(null), "dashboard")).toMatchObject({ found: "exact", value: "balanced", certaintyCap: "dashboard" });
  });

  it("an unknown vendor or option gives none", () => {
    expect(lookupDefault(KB, key("1.0.0", "npm", {}, "sentry"), "code").found).toBe("none");
    expect(lookupDefault(KB, key("1.0.0"), "no-such-option").found).toBe("none");
  });
});

describe("the other queries", () => {
  it("vendorOf and optionsForConcern (sorted by id)", () => {
    expect(vendorOf(KB, "posthog")?.vendor).toBe("posthog");
    expect(vendorOf(KB, "sentry")).toBeNull();
    const ids = optionsForConcern(KB, "posthog", "replay.text").map((o) => o.id);
    expect(ids).toEqual([...ids].sort());
    expect(ids).toHaveLength(12);
    expect(optionsForConcern(KB, "posthog", "pii.ip")).toEqual([]);
  });
});

describe("a shape that lists its concerns", () => {
  it("gives a site of that shape no option of another concern, and leaves other shapes alone", () => {
    const kb = loadKnowledgeBase();
    expect(shapeHasConcern(kb, "posthog", "posthog-node-client", "replay.text")).toBe(false);
    expect(shapeHasConcern(kb, "posthog", "posthog-node-client", "identity.traits")).toBe(true);
    expect(shapeHasConcern(kb, "posthog", "posthog-init", "replay.text")).toBe(true);
    expect(optionsForConcern(kb, "posthog", "replay.text", "posthog-node-client")).toEqual([]);
    expect(optionsForConcern(kb, "posthog", "replay.text", "posthog-init")).toEqual(optionsForConcern(kb, "posthog", "replay.text"));
  });
});

describe("lookups on the shipped knowledge base", () => {
  const kb = loadKnowledgeBase();
  const sentry = (v: string | null, delivery: Delivery = "npm") => ({ ...key(v, delivery, {}, "sentry"), defaultsPackage: "@sentry/browser" });

  it("Sentry masks text by default in the verified lines, capped above the last verified version", () => {
    expect(lookupDefault(kb, sentry("10.0.0"), "replay.maskAllText")).toMatchObject({ found: "exact", value: true, certaintyCap: "sdk-default" });
    expect(lookupDefault(kb, sentry("7.30.0"), "replay.maskAllText")).toMatchObject({ found: "none" });
    expect(lookupDefault(kb, sentry("11.20.0"), "replay.maskAllText")).toMatchObject({ found: "newer-same-major", value: true, certaintyCap: "vendor-default" });
    expect(lookupDefault(kb, sentry("12.0.0"), "replay.maskAllText")).toMatchObject({ found: "none", certaintyCap: "unresolved" });
  });

  it("PostHog leaves text unmasked by default; the snippet is capped at vendor-default", () => {
    expect(lookupDefault(kb, key("1.400.0"), "replay.maskTextSelector")).toMatchObject({ found: "exact", value: null, certaintyCap: "sdk-default" });
    expect(lookupDefault(kb, key(null, "snippet"), "replay.maskTextSelector")).toMatchObject({ found: "latest-unversioned", value: null, certaintyCap: "vendor-default" });
  });
});

describe("version caps with a defaults date that is set but cannot be read", () => {
  it("an option with a date-keyed default gives none, whatever the legacy row says", () => {
    const kb = loadKnowledgeBase();
    const ph = vendorOf(kb, "posthog");
    const dated = ph?.options.find((o) => o.defaults.some((d) => typeof d.value === "string" && /\bdefaults\s*>=/.test(d.value)));
    expect(dated).toBeDefined();
    const unresolved = key("1.300.0", "npm", { defaultsDateUnresolved: { file: "a.ts", startLine: 1, startColumn: 1, endLine: 1, endColumn: 2 } });
    expect(lookupDefault(kb, unresolved, (dated as KbOption).id).found).toBe("none");
  });
});

describe("command words and their promise-returning twins", () => {
  // CK9a B5: a vendor whose global takes `${operation}Async` with the operation's own options (its
  // globalApi lists both) reads the twin as it reads the operation, so `FS("setIdentityAsync", { uid })`
  // carries the user id as `FS("setIdentity", { uid })` does, on the global and on the package export.
  it("every command word whose Async twin the vendor's global takes is a command word with the same data-call rows", () => {
    const missing: string[] = [];
    let twins = 0;
    for (const v of loadKnowledgeBase().vendors) {
      const takes = new Set((v.globalApi ?? []).flatMap((g) => g.commands ?? []));
      const key = (c: { global?: string[]; exported?: { packages: string[]; path: string[] } }): string => `${(c.global ?? []).join(".")}|${JSON.stringify(c.exported ?? null)}`;
      for (const c of v.commands ?? []) {
        const word = c.args[0];
        if (word === undefined || word.endsWith("Async") || !takes.has(`${word}Async`)) continue;
        twins++;
        if (!(v.commands ?? []).some((d) => d.args[0] === `${word}Async` && key(d) === key(c))) missing.push(`${v.vendor} command ${key(c)} ${word}Async`);
      }
      for (const d of v.dataCalls ?? []) {
        if (!takes.has(`${d.method}Async`) || !(v.commands ?? []).some((c) => c.args[0] === d.method)) continue;
        const same = (v.dataCalls ?? []).some((e) => e.method === `${d.method}Async` && e.carries === d.carries && e.argIndex === d.argIndex && JSON.stringify(e.property) === JSON.stringify(d.property) && JSON.stringify(e.global ?? null) === JSON.stringify(d.global ?? null) && JSON.stringify(e.packages ?? null) === JSON.stringify(d.packages ?? null));
        if (!same) missing.push(`${v.vendor} data call ${d.method}Async ${d.carries}`);
      }
    }
    expect(twins).toBeGreaterThan(0);
    expect(missing).toEqual([]);
  });
});
