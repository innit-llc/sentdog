// The CLI skeleton: arguments, exit codes, --version, and colour only for a terminal.

import { describe, expect, it } from "vitest";
import { USAGE, parseCommand } from "../../src/cli/args.ts";
import { exitCodeFor } from "../../src/cli/exit.ts";
import { main, type CliIo } from "../../src/cli/main.ts";
import { TOOL_NAME, TOOL_VERSION } from "../../src/name.ts";
import { shouldUseColor } from "../../src/report/style.ts";
import type { Finding, Rule } from "../../src/types.ts";
import { tempDir } from "../harness/tree.ts";

function fakeIo(overrides: Partial<CliIo> = {}): CliIo & { out: string; err: string; written: string[] } {
  const io = {
    out: "",
    err: "",
    written: [] as string[],
    stdout(t: string) {
      io.out += t;
    },
    stderr(t: string) {
      io.err += t;
    },
    cwd: tempDir("cli"),
    env: { NO_COLOR: "1" },
    stdoutIsTTY: false,
    stderrIsTTY: false,
    writeFile(p: string) {
      io.written.push(p);
    },
    now: () => 0,
    ...overrides,
  };
  return io;
}

describe("arguments", () => {
  it("defaults scan to the current folder, pretty output and --fail-on error", () => {
    expect(parseCommand(["scan"])).toEqual({
      name: "scan",
      target: ".",
      format: "pretty",
      out: null,
      failOn: "error",
      config: null,
      baseline: null,
      experimental: false,
      verbose: false,
    });
  });

  it("--fail-on takes the terminal's words and the JSON's; --verbose on scan and inventory", () => {
    const pairs = [["high", "error"], ["medium", "warning"], ["low", "note"], ["error", "error"], ["warning", "warning"], ["note", "note"], ["never", "never"]] as const;
    for (const [given, level] of pairs) expect(parseCommand(["scan", "--fail-on", given])).toMatchObject({ failOn: level });
    expect(parseCommand(["scan", "--verbose"])).toMatchObject({ verbose: true });
    expect(parseCommand(["inventory", "--verbose"])).toMatchObject({ verbose: true });
  });

  it("reads every documented option", () => {
    expect(parseCommand(["scan", "--target", "app", "--format", "sarif", "--out", "r.sarif", "--fail-on", "never", "--config", "c.json", "--baseline", "b.json", "--experimental"])).toMatchObject({
      target: "app",
      format: "sarif",
      out: "r.sarif",
      failOn: "never",
      config: "c.json",
      baseline: "b.json",
      experimental: true,
    });
    expect(parseCommand(["inventory", "--format", "json"])).toMatchObject({ name: "inventory", format: "json" });
    expect(parseCommand(["baseline", "--out", "b.json"])).toMatchObject({ name: "baseline", out: "b.json" });
    expect(parseCommand(["explain", "SR-001"])).toEqual({ name: "explain", ruleId: "SR-001" });
    expect(parseCommand(["kb", "show", "posthog", "--option", "replay.maskAllInputs"])).toEqual({ name: "kb-show", vendor: "posthog", option: "replay.maskAllInputs" });
    expect(parseCommand(["--version"])).toEqual({ name: "version" });
    expect(parseCommand([])).toEqual({ name: "help" });
  });

  it("rejects unknown commands, unknown options, wrong values and misplaced options", () => {
    for (const argv of [["bogus"], ["scan", "--nope"], ["scan", "--format", "xml"], ["scan", "--fail-on", "critical"], ["inventory", "--format", "sarif"], ["baseline"], ["explain"], ["kb", "list"], ["inventory", "--fail-on", "note"], ["scan", "extra"]]) {
      expect(() => parseCommand(argv), argv.join(" ")).toThrow();
    }
  });
});

describe("exit codes", () => {
  const base: Finding = {
    ruleId: "SR-001",
    title: "t",
    severity: "error",
    certainty: "code",
    vendor: "sentry",
    concern: "replay.text",
    sdk: { package: null, version: null, versionSource: null },
    location: { file: "a.ts", startLine: 1, startColumn: 1, endLine: 1, endColumn: 2 },
    evidence: "",
    effective: null,
    enablement: null,
    gate: null,
    conditions: [],
    reachability: { status: "reached", entry: null, chain: [], reason: null },
    fingerprint: "fp_0",
    message: { facts: [], inferences: [] },
    remediation: "",
    edit: null,
    docs: [],
    destination: { kind: "unknown", region: "unknown", host: null },
    status: "new",
    suppression: null,
  };
  const rules: Rule[] = [{ id: "SR-020", title: "t", concern: "replay.text", experimental: true, severity: "note", looksAt: "", why: "", remediation: "", evaluate: () => [] }];

  it("counts only new code / sdk-default findings at or above --fail-on", () => {
    expect(exitCodeFor([base], "error", rules)).toBe(1);
    expect(exitCodeFor([{ ...base, certainty: "sdk-default" }], "error", rules)).toBe(1);
    expect(exitCodeFor([{ ...base, certainty: "dashboard" }], "error", rules)).toBe(0);
    expect(exitCodeFor([{ ...base, certainty: "vendor-default" }], "note", rules)).toBe(0);
    expect(exitCodeFor([{ ...base, severity: "warning" }], "error", rules)).toBe(0);
    expect(exitCodeFor([{ ...base, severity: "warning" }], "warning", rules)).toBe(1);
    expect(exitCodeFor([{ ...base, severity: "note" }], "note", rules)).toBe(1);
    expect(exitCodeFor([base], "never", rules)).toBe(0);
    expect(exitCodeFor([{ ...base, status: "known" }], "error", rules)).toBe(0);
    expect(exitCodeFor([{ ...base, status: "suppressed" }], "error", rules)).toBe(0);
    expect(exitCodeFor([{ ...base, ruleId: "OW-001", severity: "warning" }], "note", rules)).toBe(0);
    expect(exitCodeFor([{ ...base, ruleId: "SR-020" }], "note", rules)).toBe(0);
    expect(exitCodeFor([], "note", rules)).toBe(0);
  });

  it("returns 2 for a usage error; baseline writes its file and returns 0", () => {
    const io = fakeIo();
    expect(main(["scan", "--nope"], io)).toBe(2);
    expect(io.err).toContain("error:");
    expect(io.err).toContain(USAGE);
    const io2 = fakeIo();
    expect(main(["baseline", "--out", "b.json"], io2)).toBe(0);
    expect(io2.written.map((p) => p.endsWith("b.json"))).toEqual([true]);
    expect(io2.out).toContain(`${TOOL_NAME} baseline: recorded 0 findings in b.json`);
  });

  it("returns 2 when --target is not a directory", () => {
    const io = fakeIo();
    expect(main(["scan", "--target", "does-not-exist"], io)).toBe(2);
    expect(io.err).toContain("--target is not a directory: does-not-exist");
  });
});

describe("--version and colour", () => {
  it("prints the name and version and exits 0", () => {
    const io = fakeIo();
    expect(main(["--version"], io)).toBe(0);
    expect(io.out).toBe(`${TOOL_NAME} ${TOOL_VERSION}\n`);
  });

  it("uses colour only for a terminal, and never with NO_COLOR", () => {
    expect(shouldUseColor({}, true)).toBe(true);
    expect(shouldUseColor({}, false)).toBe(false);
    expect(shouldUseColor({ NO_COLOR: "1" }, true)).toBe(false);
    expect(shouldUseColor({ NO_COLOR: "" }, true)).toBe(true);
    expect(shouldUseColor({ FORCE_COLOR: "1" }, false)).toBe(true);
    expect(shouldUseColor({ FORCE_COLOR: "0" }, true)).toBe(true);
    expect(shouldUseColor({ TERM: "dumb" }, true)).toBe(false);
  });

  it("writes no colour codes to a non-terminal error stream", () => {
    const io = fakeIo({ env: {} });
    main(["bogus"], io);
    expect(io.err).not.toContain("\u001b[");
  });
});
