// the feedback widget's screen capture is a default that applies to
// everyone who adds the widget, listed in the vendor header and never reported as a finding.

import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { defaultConfig } from "../../src/config/config.ts";
import { runScan } from "../../src/pipeline.ts";
import { tempDir, writeTree } from "../harness/tree.ts";
import { judgedVendors } from "../../src/report/assemble.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function scan(integrations: string): { listed: readonly string[]; findings: string[] } {
  const root = tempDir("header-items");
  dirs.push(root);
  const deps = { "@sentry/browser": "11.17.0" };
  writeTree(root, {
    "package.json": JSON.stringify({ name: "app", version: "1.0.0", dependencies: deps }),
    "package-lock.json": JSON.stringify({ name: "app", lockfileVersion: 3, packages: { "": { name: "app", dependencies: deps }, "node_modules/@sentry/browser": { version: "11.17.0" } } }),
    "index.html": `<script type="module">\nimport * as Sentry from "@sentry/browser";\nSentry.init({ dsn: "https://public@o1.ingest.example.io/1", replaysSessionSampleRate: 0.1, integrations: [${integrations}] });\n</script>\n`,
  });
  const report = runScan({ target: root, config: defaultConfig(), experimental: false });
  return { listed: judgedVendors(report.vendors).find((v) => v.vendor === "sentry")?.listedDefaults ?? [], findings: report.findings.map((f) => f.ruleId) };
}

describe("the feedback screen capture is a header item", () => {
  it("with the feedback widget: listed in the header, no replay finding", () => {
    const r = scan("Sentry.replayIntegration(), Sentry.feedbackIntegration()");
    expect(r.listed).toContain("feedback can attach a screen capture [SDK default]");
    expect(r.findings).toEqual([]);
  });

  it("without it, or with the capture switched off: not listed", () => {
    expect(scan("Sentry.replayIntegration()").listed.join(" ")).not.toContain("screen capture");
    expect(scan("Sentry.replayIntegration(), Sentry.feedbackIntegration({ enableScreenshot: false })").listed.join(" ")).not.toContain("screen capture");
  });
});

// Braze collects every device property (browser, OS, resolution, language, time zone, user agent)
// unless devicePropertyAllowlist is written: a default listed in the header, never a finding.
function brazeScan(options: string): { listed: readonly string[]; findings: string[] } {
  const root = tempDir("header-items");
  dirs.push(root);
  const deps = { "@braze/web-sdk": "6.13.0" };
  writeTree(root, {
    "package.json": JSON.stringify({ name: "app", version: "1.0.0", dependencies: deps }),
    "package-lock.json": JSON.stringify({ name: "app", lockfileVersion: 3, packages: { "": { name: "app", dependencies: deps }, "node_modules/@braze/web-sdk": { version: "6.13.0" } } }),
    "index.html": `<script type="module">\nimport * as braze from "@braze/web-sdk";\nbraze.initialize("fixture-key", { baseUrl: "sdk.iad-01.braze.com"${options} });\n</script>\n`,
  });
  const report = runScan({ target: root, config: defaultConfig(), experimental: false });
  return { listed: judgedVendors(report.vendors).find((v) => v.vendor === "braze")?.listedDefaults ?? [], findings: report.findings.map((f) => f.ruleId) };
}

describe("Braze's device properties are a header item", () => {
  it("with no allow list written: listed in the header, no finding", () => {
    const r = brazeScan("");
    expect(r.listed).toContain("default personal-data collection is on [SDK default]");
    expect(r.findings).toEqual([]);
  });

  it("with an allow list written (empty or not): not listed, and a written list is no finding", () => {
    for (const list of [", devicePropertyAllowlist: []", ', devicePropertyAllowlist: ["os", "language"]']) {
      const r = brazeScan(list);
      expect(r.listed.join(" ")).not.toContain("default personal-data collection");
      expect(r.findings).toEqual([]);
    }
  });
});

// A scan of one page with one package at one version (the header tests below).
function pageScan(pkg: string, version: string, html: string, vendor: string, files: Record<string, string> = {}): { listed: readonly string[]; findings: string[] } {
  const root = tempDir("header-items");
  dirs.push(root);
  const deps: Record<string, string> = pkg === "" ? {} : { [pkg]: version };
  writeTree(root, {
    "package.json": JSON.stringify({ name: "app", version: "1.0.0", dependencies: deps }),
    "package-lock.json": JSON.stringify({ name: "app", lockfileVersion: 3, packages: { "": { name: "app", dependencies: deps }, ...(pkg === "" ? {} : { [`node_modules/${pkg}`]: { version } }) } }),
    ...files,
    ...(html === "" ? {} : { "index.html": html }),
  });
  const report = runScan({ target: root, config: defaultConfig(), experimental: false });
  return { listed: judgedVendors(report.vendors).find((v) => v.vendor === vendor)?.listedDefaults ?? [], findings: report.findings.map((f) => f.ruleId) };
}

// Gleap attaches the last console entries to every ticket from the moment the SDK loads: a default
// listed in the header, never a finding (a disableConsoleLogOverwrite() call stops it only from where it runs).
describe("Gleap's console log is a header item", () => {
  it("listed in the header, no ER-005 finding", () => {
    const r = pageScan("gleap", "19.9.1", `<script type="module">\nimport Gleap from "gleap";\nGleap.initialize("fixture-project");\n</script>\n`, "gleap");
    expect(r.listed).toContain("replays keep console output [SDK default]");
    expect(r.findings.filter((f) => f === "ER-005")).toEqual([]);
  });
});

// Pendo's agent sends element text with captured events unless excludeAllText is set (in the init or
// in the subscription): the default is a header line; a written false stays an AC-001 finding.
describe("Pendo's default element text is a header item", () => {
  const page = (options: string): string =>
    `<script src="https://cdn.pendo.io/agent/static/00000000-0000-4000-8000-000000000000/pendo.js"></script>\n<script>\npendo.initialize({ visitor: { id: "fixture-visitor" }${options} });\n</script>\n`;
  it("with nothing written: listed in the header, no finding", () => {
    const r = pageScan("", "", page(""), "pendo");
    expect(r.listed.some((l) => l.startsWith("events carry element text ["))).toBe(true);
    expect(r.findings.filter((f) => f === "AC-001")).toEqual([]);
  });
  it("with a value written: not listed; a written false is AC-001", () => {
    const off = pageScan("", "", page(", excludeAllText: true"), "pendo");
    expect(off.listed.join(" ")).not.toContain("element text");
    expect(off.findings.filter((f) => f === "AC-001")).toEqual([]);
    const on = pageScan("", "", page(", excludeAllText: false"), "pendo");
    expect(on.listed.join(" ")).not.toContain("element text");
    expect(on.findings.filter((f) => f === "AC-001")).toEqual(["AC-001"]);
  });
});

// Mux Data keeps its viewer identifiers in cookies and ignores Do Not Track unless the options say
// otherwise: both defaults are header lines, never findings.
describe("Mux Data's cookies and Do Not Track are header items", () => {
  const page = (options: string): string => `<script type="module">\nimport mux from "mux-embed";\nmux.monitor("#player", { data: { env_key: "fixture-env" }${options} });\n</script>\n`;
  it("with nothing written: both listed, no finding", () => {
    const r = pageScan("mux-embed", "5.19.0", page(""), "mux-data");
    expect(r.listed).toContain("identifiers are kept in cookies or storage [SDK default]");
    expect(r.listed).toContain("browser opt-out signals are ignored [SDK default]");
    expect(r.findings).toEqual([]);
  });
  it("with both written: neither listed", () => {
    const r = pageScan("mux-embed", "5.19.0", page(", disableCookies: true, respectDoNotTrack: true"), "mux-data");
    expect(r.listed.join(" ")).not.toContain("cookies");
    expect(r.listed.join(" ")).not.toContain("opt-out");
    expect(r.findings).toEqual([]);
  });
});

describe("Datadog React Native's touch positions are a header item of their own (no rule, no concern)", () => {
  const app = (options: string): Record<string, string> => ({
    "App.tsx": `import { SessionReplay, TouchPrivacyLevel } from "@datadog/mobile-react-native-session-replay";\nSessionReplay.enable({ replaySampleRate: 20${options} });\n`,
  });
  const scanApp = (options: string) => pageScan("@datadog/mobile-react-native-session-replay", "3.13.0", "", "datadog-react-native", app(options));
  it("shows a value written in code that records touches, and reports nothing for it", () => {
    const r = scanApp(", touchPrivacyLevel: TouchPrivacyLevel.SHOW");
    expect(r.listed.filter((l) => l.startsWith("replays record touch positions ["))).toHaveLength(1);
    expect(r.findings).toEqual([]);
  });
  it("does not list the default (HIDE) or a written HIDE", () => {
    for (const options of ["", ', touchPrivacyLevel: "HIDE"']) {
      const r = scanApp(options);
      expect(r.listed.join(" ")).not.toContain("touch positions");
      expect(r.findings).toEqual([]);
    }
  });
});

describe("Umami's tracker is read from its script tag's attributes", () => {
  const page = (attrs: string, body = ""): string =>
    `<!doctype html>\n<html>\n<head>\n<script defer src="/stats/script.js" data-website-id="00000000-0000-4000-8000-000000000000"${attrs}></script>\n</head>\n<body>${body}</body>\n</html>\n`;
  it("lists the tracker's defaults for a script tag on any host", () => {
    const r = pageScan("", "", page(""), "umami");
    expect(r.listed.filter((l) => /opt-out|query|URL/i.test(l)).length).toBe(2);
    expect(r.findings).toEqual([]);
  });
  it("reads data-do-not-track and data-exclude-search", () => {
    const r = pageScan("", "", page(' data-do-not-track="true" data-exclude-search="true"'), "umami");
    expect(r.listed.filter((l) => /opt-out|query|URL/i.test(l))).toEqual([]);
  });
  it("is not this tracker without the attribute", () => {
    const html = `<!doctype html>\n<html>\n<head>\n<script defer src="/stats/script.js"></script>\n</head>\n<body></body>\n</html>\n`;
    const root = tempDir("header-items");
    dirs.push(root);
    writeTree(root, { "index.html": html });
    const report = runScan({ target: root, config: defaultConfig(), experimental: false });
    expect(report.vendors.map((v) => v.vendor)).toEqual([]);
  });
});
