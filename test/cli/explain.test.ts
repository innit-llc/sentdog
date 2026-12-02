// `explain` and `kb show`: what each prints, and that unknown names are usage errors.

import { describe, expect, it } from "vitest";
import { renderExplain, renderKbShow } from "../../src/cli/explain.ts";
import { main } from "../../src/cli/main.ts";
import { createStyle } from "../../src/report/style.ts";
import { RULES } from "../../src/rules/index.ts";
import { UsageError } from "../../src/errors.ts";

const plain = createStyle(false);

function io() {
  const out: string[] = [];
  const err: string[] = [];
  return {
    io: { stdout: (t: string) => out.push(t), stderr: (t: string) => err.push(t), cwd: "/", env: {}, stdoutIsTTY: false, stderrIsTTY: false, writeFile: () => undefined, now: () => 0 },
    out,
    err,
  };
}

describe("explain <rule>", () => {
  for (const rule of RULES) {
    it(`${rule.id}: title, what it looks at, why, how to fix, and only English with no statute`, () => {
      const text = renderExplain(rule.id, plain);
      expect(text.split("\n")[0]).toBe(`${rule.id}  ${rule.title}`);
      // A rule with per-vendor fixes gives its neutral sentence and each vendor's own change, never one sentence mixing vendors' options.
      const fix = rule.fix === undefined ? rule.remediation : rule.fix.neutral;
      for (const part of ["What it looks at", "Why it matters", "How to fix", rule.looksAt, rule.why, fix]) expect(text).toContain(part);
      if (rule.fix !== undefined) expect(text).not.toContain(rule.remediation);
      expect(rule.looksAt.length).toBeGreaterThan(20);
      expect(rule.why.length).toBeGreaterThan(20);
      expect(text).not.toMatch(/[\u3000-\u9fff]/);
      expect(text).not.toMatch(/\b(?:Article|Art\.|Section|\u00a7)\s*\d/);
    });
  }

  it("explain names each vendor's own option on its own line", () => {
    const text = renderExplain("SR-001", plain);
    const fixPart = text.slice(text.indexOf("How to fix"), text.indexOf("Vendor documentation"));
    expect(fixPart).toContain("  PostHog: set session_recording.maskTextSelector: '*'");
    expect(fixPart).toContain("  Sentry: set maskAllText: true in the replay integration's options");
    for (const line of fixPart.split("\n").filter((l) => l.startsWith("  PostHog:"))) expect(line).not.toMatch(/maskAllText:/);
  });

  it("takes the id in any case, and an unknown id is a usage error (exit 2) that lists the rules", () => {
    expect(renderExplain("sr-001", plain)).toBe(renderExplain("SR-001", plain));
    expect(() => renderExplain("XX-999", plain)).toThrow(UsageError);
    const r = io();
    expect(main(["explain", "XX-999"], r.io)).toBe(2);
    // Every registered rule is listed, whatever the registry's order.
    const listed = /\(rules: ([^)]*)\)/.exec(r.err.join(""))?.[1]?.split(", ") ?? [];
    expect([...listed].sort()).toEqual(RULES.map((rule) => rule.id).sort());
    const ok = io();
    expect(main(["explain", "SR-001"], ok.io)).toBe(0);
    expect(ok.out.join("")).toContain("Session replay records page text unmasked");
  });
});

describe("kb show <vendor> [--option <id>]", () => {
  it("lists a vendor's packages and options with the status of each default row", () => {
    const text = renderKbShow("sentry", null, plain);
    expect(text).toContain("Sentry (sentry) · knowledge base checked");
    expect(text).toMatch(/replay\.maskAllText {2}replay\.text {2}.*verified-code/);
  });

  it("shows one option's value, version range, status and sources", () => {
    const text = renderKbShow("sentry", "replay.networkCaptureBodies", plain);
    expect(text).toContain(">=7.50.0 <=11.17.0  true  verified-code");
    expect(text).toContain("source: @sentry/replay@11.17.0");
    // The evidence text is printed beside each source (the bundle's size limit, 1 MiB, leaves room for it).
    expect(text).toMatch(/source: @sentry\/replay@11\.17\.0 \S+:\d+\n {6}excerpt: \S/);
    expect(text).toContain("matters only when set: replay.networkDetailAllowUrls");
    expect(text).toContain("who decides: code-only");
  });

  it("an unknown vendor or option is a usage error", () => {
    expect(() => renderKbShow("nope", null, plain)).toThrow(UsageError);
    expect(() => renderKbShow("posthog", "no.such.option", plain)).toThrow(UsageError);
    const r = io();
    expect(main(["kb", "show", "posthog", "--option", "replay.maskAllInputs"], r.io)).toBe(0);
    expect(r.out.join("")).toContain("PostHog replay.maskAllInputs");
  });
});
