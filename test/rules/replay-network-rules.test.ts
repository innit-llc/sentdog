// SR-005 and SR-006 (rule author group a2): what the fixtures cannot state. The fixture markers name
// a rule, a certainty and a line; these tests check SR-006's severity (error for a credential header
// named in code, warning when every header is attached, note otherwise), the facts both rules add
// (URL breadth, forbidden header names), and that a hit is dropped only when the option that decides
// it is proven in the init's own file.

import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { defaultConfig } from "../../src/config/config.ts";
import { runScan } from "../../src/pipeline.ts";
import type { Finding } from "../../src/types.ts";
import { materialise, type Fixture } from "../harness/fixtures.ts";
import { FIXTURES_ROOT } from "../harness/paths.ts";
import { tempDir, writeTree } from "../harness/tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function scanFixture(rel: string): Finding[] {
  const [group, subject, name] = rel.split("/") as [string, string, string];
  const f: Omit<Fixture, "abs"> = { rel, group, subject, name: { kind: "hit", slug: "", variant: null, ext: "html" }, isDir: false };
  const target = materialise(FIXTURES_ROOT, f);
  dirs.push(target);
  return [...runScan({ target, config: defaultConfig(), experimental: false }).findings];
}

const SENTRY = { "@sentry/browser": "11.17.0" };

function scanTree(files: Record<string, string>): Finding[] {
  const root = tempDir("replay-network");
  dirs.push(root);
  writeTree(root, {
    "package.json": JSON.stringify({ name: "app", version: "1.0.0", main: "src/main.js", dependencies: SENTRY }),
    "package-lock.json": JSON.stringify({ name: "app", lockfileVersion: 3, packages: { "": { name: "app", dependencies: SENTRY }, "node_modules/@sentry/browser": { version: "11.17.0" } } }),
    ...files,
  });
  return [...runScan({ target: root, config: defaultConfig(), experimental: false }).findings];
}

function only(findings: readonly Finding[], ruleId: string): Finding {
  const of = findings.filter((f) => f.ruleId === ruleId);
  expect(of).toHaveLength(1);
  return of[0] as Finding;
}

const INIT = (replayConfig: string): string =>
  `import * as Sentry from "@sentry/browser";\nSentry.init({ dsn: "https://public@o1.ingest.example.io/1", replaysSessionSampleRate: 0.2, integrations: [Sentry.replayIntegration(${replayConfig})] });\n`;

describe("SR-006 severity", () => {
  it("error when code names a credential header, with or without an x- prefix", () => {
    for (const rel of ["SR-006/sentry/hit-credential-header.html", "SR-006/sentry/hit-credential-header.mut-rename.html"]) {
      const f = only(scanFixture(rel), "SR-006");
      expect([f.severity, f.certainty]).toEqual(["error", "code"]);
      expect(f.message.facts.some((t) => t.includes("names a credential header to attach"))).toBe(true);
      expect(f.message.inferences).toContainEqual({ text: "Whether the app sends credentials in request headers is not visible from code", certainty: "unresolved" });
    }
  });

  it("a credential header waiting for its allow list stays an error, at most unresolved", () => {
    const f = only(scanFixture("SR-006/sentry/hit-headers-without-allow-urls.html"), "SR-006");
    expect([f.severity, f.certainty]).toEqual(["error", "unresolved"]);
  });

  it("warning when every header is attached", () => {
    const f = only(scanFixture("SR-006/posthog/hit-record-headers.html"), "SR-006");
    expect(f.severity).toBe("warning");
    expect(f.message.facts.some((t) => t.includes("turns header capture on for every header"))).toBe(true);
  });

  it("note for named headers that carry no credential by their name; Set-Cookie is said, never counted", () => {
    const f = only(scanFixture("SR-006/sentry/hit-named-headers.html"), "SR-006");
    expect([f.severity, f.certainty]).toEqual(["note", "code"]);
    expect(f.message.facts.some((t) => t.startsWith('"Set-Cookie"') && t.includes("forbidden header name"))).toBe(true);
    expect(f.message.inferences.some((i) => i.text.includes("not visible from code"))).toBe(false);
  });

  it("a looser credential-like name is a guess from names and does not raise the severity", () => {
    const findings = scanTree({
      "src/main.js": INIT('{ networkDetailAllowUrls: ["/api/"], networkCaptureBodies: false, networkRequestHeaders: ["X-Auth-Token"] }'),
    });
    const f = only(findings, "SR-006");
    expect(f.severity).toBe("note");
    expect(f.message.inferences).toContainEqual({ text: '"X-Auth-Token" at src/main.js:2 may carry a credential', certainty: "heuristic" });
  });
});

describe("SR-006 cookie headers (Fetch Standard forbidden header names)", () => {
  it("a header list naming only Cookie and Set-Cookie in the init's own file is not reported", () => {
    expect(scanFixture("SR-006/sentry/ok-cookie-headers-only.html")).toEqual([]);
  });

  it("only one of the two header lists written, naming Cookie: not reported (the other keeps its empty default)", () => {
    expect(scanTree({ "src/main.js": INIT('{ networkDetailAllowUrls: ["/api/"], networkCaptureBodies: false, networkRequestHeaders: ["cookie"] }') })).toEqual([]);
  });

  it("a cookie-only list that comes from another file is reported: presence is decided per file", () => {
    const findings = scanTree({
      "src/headers.js": 'export const kept = ["Cookie"];\n',
      "src/main.js": `import { kept } from "./headers.js";\n${INIT('{ networkDetailAllowUrls: ["/api/"], networkCaptureBodies: false, networkRequestHeaders: kept }')}`,
    });
    expect(only(findings, "SR-006").severity).toBe("note");
  });
});

describe("SR-005", () => {
  it("says an allow list entry that matches every request, and caps a hit whose body option is not proven off", () => {
    const f = only(scanFixture("SR-005/sentry/hit-capture-bodies-unread.html"), "SR-005");
    expect(f.certainty).toBe("unresolved");
    expect(f.message.facts.some((t) => t.includes('includes "", which matches every request URL'))).toBe(true);
    expect(f.message.inferences.some((i) => i.certainty === "unresolved" && i.text.includes("replay.networkCaptureBodies") && i.text.includes("could not be told, and it decides whether replay.networkDetailAllowUrls"))).toBe(true);
  });

  it("says an allow list of the page's own origin", () => {
    const f = only(scanTree({ "src/main.js": INIT("{ networkDetailAllowUrls: [window.location.origin] }") }), "SR-005");
    expect(f.certainty).toBe("code");
    expect(f.message.facts.some((t) => t.includes("window.location.origin, which matches every request to the page's own origin"))).toBe(true);
  });

  it("body capture written off in the init's own file: nothing; written off in another file: at most unresolved", () => {
    expect(scanTree({ "src/main.js": INIT('{ networkDetailAllowUrls: ["/api/"], networkCaptureBodies: false }') })).toEqual([]);
    const findings = scanTree({
      "src/flags.js": "export const withBodies = false;\n",
      "src/main.js": `import { withBodies } from "./flags.js";\n${INIT('{ networkDetailAllowUrls: ["/api/"], networkCaptureBodies: withBodies }')}`,
    });
    expect(only(findings, "SR-005").certainty).toBe("unresolved");
  });
});
