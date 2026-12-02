// `scan` prints the terminal report to stdout; --format json|sarif|md; --out writes the chosen
// format and stdout then shows the terminal report. Colour only on a terminal and never with
// NO_COLOR; the elapsed time only on a terminal. The terminal report: groups by certainty and CI effect, at
// most five lines per finding, severity
// words high/medium/low, counts with the flag that lists them, a three-line summary. Under
// --verbose: facts and inferences are written apart, and every inference carries its certainty label.

import { describe, expect, it, vi } from "vitest";
import { main } from "../../src/cli/main.ts";
import { renderJson } from "../../src/report/json.ts";
import { SUPPRESSION_WORD, TOOL_NAME } from "../../src/name.ts";
import { current, fakeIo, finding, sampleScan } from "./reports.ts";

vi.mock("../../src/pipeline.ts", async () => (await import("./reports.ts")).pipelineMock());

const ESC = "\u001b[";

describe("scan output", () => {
  it("prints the terminal report to stdout by default, without colour or time when piped", () => {
    current.scan = sampleScan();
    const io = fakeIo();
    main(["scan", "--target", "."], io);
    expect(io.out).toContain("knowledge base checked 2026-11-25");
    expect(io.out).toContain("1,284 files, 37 read as code");
    expect(io.out).toContain("offline");
    expect(io.out).not.toContain(ESC);
    expect(io.out).not.toMatch(/\d\.\d s/);
    expect(io.written).toEqual([]);
  });

  it("on a terminal: colour and the elapsed time; NO_COLOR turns colour off", () => {
    const tty = fakeIo({ stdoutIsTTY: true });
    main(["scan", "--target", "."], tty);
    expect(tty.out).toContain(ESC);
    expect(tty.out.replace(/\u001b\[\d+m/g, "")).toMatch(/ · \d+\.\d s · /);
    const noColor = fakeIo({ stdoutIsTTY: true, env: { NO_COLOR: "1" } });
    main(["scan", "--target", "."], noColor);
    expect(noColor.out).not.toContain(ESC);
  });

  it("--format json prints the JSON report and nothing else", () => {
    const io = fakeIo({ stdoutIsTTY: true });
    main(["scan", "--target", ".", "--format", "json"], io);
    expect(io.out).toBe(renderJson(current.scan));
    expect(JSON.parse(io.out).findings[0].ruleId).toBe("SR-001");
  });

  it("--out writes the chosen format; stdout shows the terminal report", () => {
    const io = fakeIo();
    main(["scan", "--target", ".", "--format", "json", "--out", "report.json"], io);
    expect(io.written.map((w) => w.path.endsWith("report.json"))).toEqual([true]);
    expect(io.written[0]?.text).toBe(renderJson(current.scan));
    expect(io.out).toContain("Fail CI (1)");
    const pretty = fakeIo({ stdoutIsTTY: true });
    main(["scan", "--target", ".", "--out", "report.txt"], pretty);
    expect(pretty.out).toBe("");
    expect(pretty.written[0]?.text).not.toContain(ESC);
  });

  it("R1, R2 (round 3 layout): a finding that fails CI: title, path on its own line, code, what is sent, fix, how to accept it; the reasoning only with --verbose", () => {
    const io = fakeIo();
    main(["scan", "--target", "."], io);
    const lines = io.out.split("\n");
    const at = lines.indexOf("Fail CI (1)");
    expect(at).toBeGreaterThan(0);
    expect(lines.slice(at + 1, at + 8)).toEqual([
      "\u2716 high    Sentry: Session replay records page text unmasked  set in code · SR-001",
      "  src/monitoring.ts:16",
      "  maskAllText: false,",
      "  Sends the text shown on recorded pages (names, messages, account details) to Sentry.",
      "  Fix: Remove the option, or unmask only reviewed elements.",
      `  If this is intended: add // ${SUPPRESSION_WORD} SR-001 -- <reason> on the line above`,
      "",
    ]);
    expect(io.out).not.toContain("maskAllText is false at src/monitoring.ts:16");
    expect(io.out).not.toContain("Recording happens only if");
  });

  it("under --verbose: the facts from code and the inferences are separate lines; an inference carries its label", () => {
    const io = fakeIo();
    main(["scan", "--target", ".", "--verbose"], io);
    const lines = io.out.split("\n");
    expect(lines).toContain("  How the scan got here:");
    expect(lines).toContain("    maskAllText is false at src/monitoring.ts:16");
    expect(lines).toContain("    Recording happens only if the project's replay toggle is on [depends on dashboard]");
    expect(io.out.trimEnd().split("\n").at(-1)).toBe(`Details: --format json · rules: ${TOOL_NAME} explain <ID>`);
  });

  it("a finding not proven from code is under To check, states the condition, and says what decides it", () => {
    const enablement = { sdk: "enabled" as const, replay: "dashboard-dependent" as const, startsAtLoad: true, provenance: [] };
    const dash = finding({ severity: "warning", certainty: "dashboard", ruleId: "SR-003", title: "Session replay records images and media", enablement, location: { ...finding().location, startLine: 20 } });
    current.scan = sampleScan([dash]);
    const io = fakeIo();
    main(["scan", "--target", "."], io);
    const lines = io.out.split("\n");
    const at = lines.indexOf("To check (1) · not proven from code; never fails CI");
    expect(at).toBeGreaterThan(0);
    // The title of a finding not proven from code does not assert the outcome (rule checkTitle).
    expect(lines[at + 1]).toBe("? medium  Sentry: Session replay may record images and media  depends on dashboard · SR-003");
    expect(lines[at + 4]).toMatch(/^  Sends, if replay is on: the images and media on recorded pages/);
    expect(lines[at + 5]).toBe("  Unclear because: session replay is turned on or off in the Sentry project settings, which the scan cannot see; the code neither turns recording on nor off.");
    // A call tied to no init (enablement null) says so, never naming another site as its init.
    current.scan = sampleScan([finding({ certainty: "unresolved", ruleId: "ID-002", title: "Direct identifiers are attached to the user profile", concern: "identity.traits" })]);
    const untied = fakeIo();
    main(["scan", "--target", "."], untied);
    expect(untied.out).toContain("  Sends, if Sentry is set up for this code: direct identifiers");
    expect(untied.out).toContain("  Unclear because: the scan could not tie this code to a Sentry setup call found in this project; that setup decides whether it is sent.");
    expect(io.out).not.toContain("Fail CI (");
  });

  it("shows files not read, what code cannot show, and the totals", () => {
    current.scan = sampleScan([finding(), finding({ severity: "warning", certainty: "dashboard", ruleId: "SR-003", location: { ...finding().location, startLine: 20 } })]);
    const io = fakeIo();
    main(["scan", "--target", "."], io);
    expect(io.out).toContain("\nFiles not read: src/legacy/widget.js (syntax error at 12:7)\n");
    expect(io.out).not.toContain("Server-side data scrubbing settings");
    expect(io.out.split("\n")[1]).toBe("1 finding fails CI (1 high) · 1 to check · exit 1");
    expect(io.out.trimEnd().split("\n").slice(-3)).toEqual([
      "1 finding fails CI (1 high) · 1 to check · exit 1",
      "To check: 1 depends on dashboard · 2 settings outside the code, in vendor dashboards and servers (list: --verbose)",
      `Details: --verbose or --format json · rules: ${TOOL_NAME} explain <ID>`,
    ]);
    const verbose = fakeIo();
    main(["scan", "--target", ".", "--verbose"], verbose);
    expect(verbose.out).toContain("Settings outside the code, in vendor dashboards and servers:\n  Sentry\n    - Server-side data scrubbing settings\n    - Whether a relay forwards the data\n");
  });

  it("with no findings it says so", () => {
    current.scan = sampleScan([]);
    const io = fakeIo();
    main(["scan", "--target", "."], io);
    expect(io.out).toContain("No findings.");
    // A clean result still says what was not read and what code cannot see.
    expect(io.out).toContain("Files not read: src/legacy/widget.js (syntax error at 12:7)");
    expect(io.out.trimEnd().split("\n").slice(-3, -1)).toEqual(["Nothing fails CI · exit 0", "2 settings outside the code, in vendor dashboards and servers (list: --verbose)"]);
  });
});
