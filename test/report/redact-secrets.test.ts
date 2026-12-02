// Secret-shaped strings are replaced in every evidence line, from the knowledge base's secret keys
// (by pattern and by prefix) and the password part of any URL; public keys stay.

import { describe, expect, it } from "vitest";
import { redactEvidence } from "../../src/report/redact.ts";
import { keyPatternProblem } from "../../src/kb/schema.ts";
import { loadKnowledgeBase } from "../../src/kb/load.ts";
import { kbOf, vendor } from "../effective/fakes.ts";

const kb = kbOf(
  vendor({
    keys: [
      { name: "personal key", pattern: "^sk_[A-Za-z0-9]{40}$", publicByDesign: false, status: "unverified", evidence: [] },
      { name: "project key", pattern: "pk_[A-Za-z0-9]{20,}", publicByDesign: true, status: "verified-doc", evidence: [] },
    ],
  }),
);

describe("redaction", () => {
  it("replaces a secret key of the expected length, keeping its prefix", () => {
    const key = `sk_${"a1".repeat(20)}`;
    expect(redactEvidence(`  init("${key}")`, kb)).toBe(`  init("sk_<redacted>")`);
  });

  it("also replaces a secret key of an unexpected length (the lengths are not verified)", () => {
    expect(redactEvidence(`token: "sk_abcdefgh12"`, kb)).toBe(`token: "sk_<redacted>"`);
  });

  it("replaces the password part of a URL (the secret of an old DSN)", () => {
    expect(redactEvidence(`dsn: "https://publickey:secretpart@o1.ingest.example.test/2"`, kb)).toBe(`dsn: "https://publickey:<redacted>@o1.ingest.example.test/2"`);
  });

  it("leaves public keys and ordinary text alone", () => {
    const line = `init("pk_abcdefghijklmnopqrstuvwxyz", { api_host: "https://eu.example.test" })`;
    expect(redactEvidence(line, kb)).toBe(line);
  });
});

describe("no knowledge-base pattern changes a line that holds no secret", () => {
  const built = loadKnowledgeBase();
  const plain = [
    `Sentry.init({ dsn: process.env.SENTRY_DSN, replaysSessionSampleRate: 0.1, integrations: [replayIntegration({ maskAllText: false })] });`,
    `posthog.init(token, { api_host: "https://eu.i.posthog.com", session_recording: { maskAllInputs: false } });`,
    `amplitude.init(API_KEY, { defaultTracking: true });`,
    `  const x = 1;`,
    ``,
  ];
  const keys = built.vendors.flatMap((v) => v.keys.map((k) => ({ vendor: v.vendor, k })));
  it("the built knowledge base has keys, and none has an empty or zero-width pattern", () => {
    expect(keys.length).toBeGreaterThan(5);
    for (const { vendor: id, k } of keys) expect([id, k.name, k.pattern === null || (k.pattern !== "" && keyPatternProblem(k.pattern) === null)]).toEqual([id, k.name, true]);
  });
  for (const { vendor: id, k } of keys) {
    it(`${id} "${k.name}": plain lines unchanged as the knowledge base marks it; marked secret, a mask only where the pattern matches text`, () => {
      expect(plain.map((line) => redactEvidence(line, kbOf(vendor({ keys: [k] }))))).toEqual(plain);
      if (k.pattern === null) return;
      const one = kbOf(vendor({ keys: [{ ...k, publicByDesign: false }] }));
      const source = k.pattern.replace(/^\^/, "").replace(/\$$/, "");
      for (const line of plain) {
        const out = redactEvidence(line, one);
        const matches = [...line.matchAll(new RegExp(source, "g"))].filter((m) => m[0].length > 0).length;
        expect([line, out.split("<redacted>").length - 1 <= matches]).toEqual([line, true]);
        // A pattern with a literal prefix (phx_, phs_) never touches a line without that prefix.
        const prefix = /^[A-Za-z0-9]+[_-]/.exec(source)?.[0] ?? "";
        if (prefix.length >= 3 && !line.includes(prefix)) expect(out).toBe(line);
      }
    });
  }
  it("the whole built knowledge base: plain lines unchanged", () => {
    for (const line of plain) expect(redactEvidence(line, built)).toBe(line);
  });
  it("an empty or zero-width pattern that reached the bundle anyway is skipped (never a mask between characters)", () => {
    for (const pattern of ["", "(?:)", "a*", "\\b", "(?=Sentry)"]) {
      const bad = kbOf(vendor({ keys: [{ name: "bad", pattern, publicByDesign: false, status: "verified-doc", evidence: [] }] }));
      for (const line of plain) expect([pattern, redactEvidence(line, bad)]).toEqual([pattern, line]);
    }
  });
});
