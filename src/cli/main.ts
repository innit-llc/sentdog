// The command line.
//
// Everything the CLI touches outside the process comes through CliIo, so tests run it in-process.
// The only write the tool makes is CliIo.writeFile, for --out and baseline --out. A command that
// reads a target writes only through redactingIo, so no key text reaches any output.

import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { ConfigError, NotImplementedError, UsageError } from "../errors.ts";
import { CONFIG_FILE_NAME, INVARIANT_ENV, TOOL_NAME, TOOL_VERSION } from "../name.ts";
import { defaultConfig, loadConfig } from "../config/config.ts";
import { createTargetFs } from "../io/target-fs.ts";
import { loadKnowledgeBase } from "../kb/load.ts";
import { runInventory, runScanChecked } from "../pipeline.ts";
import { couldSettle, planKeys, planRemote, remoteReport, remoteSetups } from "../remote/plan.ts";
import type { ReadText } from "../remote/key-chain.ts";
import { resolveRemoteSettings, type RemoteGet } from "../remote/fetch.ts";
import type { FloorLoss } from "../floor/floor.ts";
import { applyBaseline, parseBaseline, renderBaseline } from "../report/baseline.ts";
import { renderJson } from "../report/json.ts";
import { renderMarkdown } from "../report/markdown.ts";
import { redactOutput } from "../report/redact.ts";
import { renderPrettyInventory, renderPrettyScan } from "../report/pretty.ts";
import { renderSarif } from "../report/sarif.ts";
import { createStyle, shouldUseColor } from "../report/style.ts";
import { RULES } from "../rules/index.ts";
import type { InventoryReport, RelPath, RemoteSettings, RemoteSetupReport, ResolvedInit, Rule, ScanReport, ToolConfig } from "../types.ts";
import type { TerminalNotes } from "../report/notes.ts";
import { USAGE, parseCommand, type FailOn, type OutputFormat } from "./args.ts";
import { EXIT_OK, EXIT_TOOL_FAILURE, countsForCi, exitCodeFor } from "./exit.ts";
import { renderExplain, renderKbShow } from "./explain.ts";

export interface CliIo {
  stdout(text: string): void;
  stderr(text: string): void;
  cwd: string;
  env: Readonly<Record<string, string | undefined>>;
  stdoutIsTTY: boolean;
  stderrIsTTY: boolean;
  /** The one write the tool makes: --out and baseline --out. */
  writeFile(absPath: string, text: string): void;
  /** Milliseconds, for the elapsed time shown on a terminal only. */
  now(): number;
  /** Called once for each source file a scan reads (the scan worker counts them for its out-of-memory message). */
  fileRead?(): void;
  /** --resolve-remote only: the GET it makes (tests pass their own; absent: the platform's). */
  remoteGet?: RemoteGet;
  /** --resolve-remote only: the time a fetched setting is recorded at (tests pass their own). */
  clock?(): Date;
}

/** Without --resolve-remote: the PostHog setups it could settle, for the closing hint (reads only the scanned files). */
function settleableSetups(inits: readonly ResolvedInit[], tokens: readonly string[], readText: ReadText): ReadonlySet<string> {
  const setups = remoteSetups(inits);
  return new Set(setups.filter((i) => couldSettle(i, setups.length, tokens, readText)).map((i) => i.site.id));
}

/** The project settings fetched before a scan (--resolve-remote), and the keys used, which every output hides. */
interface FetchedRemote {
  settings: RemoteSettings;
  keys: readonly string[];
  report: readonly RemoteSetupReport[];
}

function resolveTarget(io: CliIo, given: string): string {
  const abs = path.resolve(io.cwd, given);
  let isDir = false;
  try {
    isDir = statSync(abs).isDirectory();
  } catch {
    isDir = false;
  }
  if (!isDir) throw new UsageError(`--target is not a directory: ${given}`);
  return abs;
}

function readConfig(io: CliIo, targetAbs: string, given: string | null): ToolConfig {
  if (given === null && !existsSync(path.join(targetAbs, CONFIG_FILE_NAME))) return defaultConfig();
  return loadConfig(createTargetFs(targetAbs), given === null ? null : path.resolve(io.cwd, given));
}

/** What the terminal report needs besides the report (display only; never in JSON). */
interface TerminalExtras {
  verbose: boolean;
  remoteSettleable?: ReadonlySet<string>;
  inits?: readonly ResolvedInit[];
  notes?: TerminalNotes;
}

/** What SARIF and Markdown need besides the report: the rules that ran, the files for line hashes, the baseline. */
interface ScanExtras extends TerminalExtras {
  rules: readonly Rule[];
  readBytes(file: RelPath): Uint8Array | null;
  baseline: boolean;
}

function renderPretty(report: ScanReport, color: boolean, elapsedMs: number | null, failOn: FailOn, extras: TerminalExtras): string {
  return renderPrettyScan(report, { color, elapsedMs }, { failOn, rules: RULES, verbose: extras.verbose, ...(extras.remoteSettleable === undefined ? {} : { remoteSettleable: extras.remoteSettleable }), ...(extras.inits === undefined ? {} : { inits: extras.inits }), ...(extras.notes === undefined ? {} : { notes: extras.notes }) });
}

function renderScan(report: ScanReport, format: OutputFormat, color: boolean, elapsedMs: number | null, failOn: FailOn, extras: ScanExtras): string {
  switch (format) {
    case "pretty":
      return renderPretty(report, color, elapsedMs, failOn, extras);
    case "json":
      return renderJson(report);
    case "sarif":
      return renderSarif(report, { rules: extras.rules, readBytes: extras.readBytes, baseline: extras.baseline });
    case "md":
      return renderMarkdown(report, {
        terminal: renderPretty(report, false, null, failOn, extras),
        failing: report.findings.filter((f) => countsForCi(f, failOn, RULES)).length,
        exitCode: exitCodeFor(report.findings, failOn, RULES),
      });
  }
}

/** Reads `--baseline <file>`, a path the user names (like --config, it may be outside the target). */
function readBaseline(io: CliIo, given: string): ReadonlyMap<string, number> {
  const abs = path.resolve(io.cwd, given);
  let text: string;
  try {
    text = readFileSync(abs, "utf8");
  } catch {
    throw new ConfigError(given, null, "cannot read the baseline file");
  }
  return parseBaseline(text, given);
}

function renderInventory(report: InventoryReport, format: "pretty" | "json", color: boolean, elapsedMs: number | null, verbose: boolean): string {
  return format === "json" ? renderJson(report) : renderPrettyInventory(report, { color, elapsedMs }, { verbose, kb: loadKnowledgeBase() });
}

/**
 * The writes of a command that read a target: every text, to stdout, stderr or a file, passes through
 * one redaction (redactOutput) with the knowledge base's key patterns, URL passwords and the run's
 * assigned key values. One place for every format and every command, so no output can skip it.
 */
function redactingIo(io: CliIo, secrets: readonly string[] | undefined): CliIo {
  const kb = loadKnowledgeBase();
  const hide = (text: string): string => redactOutput(text, kb, secrets ?? []);
  return { ...io, stdout: (text) => io.stdout(hide(text)), stderr: (text) => io.stderr(hide(text)), writeFile: (absPath, text) => io.writeFile(absPath, hide(text)) };
}

/**
 * The command line, with `--resolve-remote` (or `"resolveRemote": true` in the configuration file):
 * the scan's setups are read once to find the PostHog project keys, their replay settings are fetched
 * (src/remote/fetch.ts, the only network the tool uses), and the scan runs with them. Without the
 * feature this is main() itself and nothing is fetched.
 */
export function mainWithRemote(argv: readonly string[], io: CliIo): number | Promise<number> {
  let target: string;
  let config: ToolConfig;
  let tokens: readonly string[];
  try {
    const cmd = parseCommand(argv);
    if (cmd.name !== "scan") return main(argv, io);
    target = resolveTarget(io, cmd.target);
    config = readConfig(io, target, cmd.config);
    if (cmd.resolveRemote !== true && config.resolveRemote?.value !== true) return main(argv, io);
    tokens = cmd.posthogTokens ?? [];
  } catch {
    // main() reports the same error.
    return main(argv, io);
  }
  return (async (): Promise<number> => {
    let fetched: FetchedRemote;
    try {
      const found = runInventory({ target, config, experimental: config.experimental });
      const plans = planRemote(found.report.inits, tokens, io.env, (f) => found.fs.readText(f));
      const settings = await resolveRemoteSettings(plans, { ...(io.remoteGet === undefined ? {} : { get: io.remoteGet }), ...(io.clock === undefined ? {} : { now: io.clock }) });
      fetched = { settings, keys: [...new Set([...planKeys(plans), ...tokens])], report: remoteReport(plans, settings) };
    } catch (err) {
      io.stderr(toolErrorText(err, createStyle(shouldUseColor(io.env, io.stderrIsTTY))));
      return EXIT_TOOL_FAILURE;
    }
    return main(argv, io, fetched);
  })();
}

export function main(argv: readonly string[], io: CliIo, fetched: FetchedRemote | null = null): number {
  const errStyle = createStyle(shouldUseColor(io.env, io.stderrIsTTY));
  const started = io.now();
  try {
    const cmd = parseCommand(argv);
    const color = shouldUseColor(io.env, io.stdoutIsTTY);
    const elapsed = (): number | null => (io.stdoutIsTTY ? io.now() - started : null);
    switch (cmd.name) {
      case "help":
        io.stdout(USAGE);
        return EXIT_OK;
      case "version":
        io.stdout(`${TOOL_NAME} ${TOOL_VERSION}\n`);
        return EXIT_OK;
      case "scan": {
        const target = resolveTarget(io, cmd.target);
        const config = readConfig(io, target, cmd.config);
        const recorded = cmd.baseline === null ? null : readBaseline(io, cmd.baseline);
        const experimental = cmd.experimental || config.experimental;
        const run = runScanChecked({ target, config: fetched === null ? config : { ...config, remote: fetched.settings }, experimental, ...progress(io) });
        const { floorLosses, inits, notes } = run;
        const out = redactingIo(io, fetched === null ? run.secrets : [...(run.secrets ?? []), ...fetched.keys]);
        const scanned: ScanReport = fetched === null ? run.report : { ...run.report, remote: fetched.report };
        const report: ScanReport = recorded === null ? scanned : { ...scanned, findings: applyBaseline(scanned.findings, recorded) };
        const files = createTargetFs(target);
        const extras: ScanExtras = {
          verbose: cmd.verbose,
          ...(fetched === null && inits !== undefined ? { remoteSettleable: settleableSetups(inits, cmd.posthogTokens ?? [], (f) => files.readText(f)) } : {}),
          ...(inits === undefined ? {} : { inits }),
          ...(notes === undefined ? {} : { notes }),
          rules: RULES.filter((r) => experimental || !r.experimental),
          readBytes: (file) => files.readBytes(file),
          baseline: recorded !== null,
        };
        if (cmd.out !== null) {
          out.writeFile(path.resolve(io.cwd, cmd.out), renderScan(report, cmd.format, false, null, cmd.failOn, extras));
          if (cmd.format !== "pretty") out.stdout(renderScan(report, "pretty", color, elapsed(), cmd.failOn, extras));
        } else {
          out.stdout(renderScan(report, cmd.format, cmd.format === "pretty" && color, cmd.format === "pretty" ? elapsed() : null, cmd.failOn, extras));
        }
        if (floorLosses.length > 0 && failOnLosses(out, errStyle, floorLosses)) return EXIT_TOOL_FAILURE;
        return exitCodeFor(report.findings, cmd.failOn, RULES);
      }
      case "inventory": {
        const target = resolveTarget(io, cmd.target);
        const config = readConfig(io, target, cmd.config);
        const { report, floorLosses, secrets } = runInventory({ target, config, experimental: config.experimental, ...progress(io) });
        const out = redactingIo(io, secrets);
        if (cmd.out !== null) {
          out.writeFile(path.resolve(io.cwd, cmd.out), renderInventory(report, cmd.format, false, null, cmd.verbose));
          if (cmd.format !== "pretty") out.stdout(renderInventory(report, "pretty", color, elapsed(), cmd.verbose));
        } else {
          out.stdout(renderInventory(report, cmd.format, cmd.format === "pretty" && color, cmd.format === "pretty" ? elapsed() : null, cmd.verbose));
        }
        if (floorLosses.length > 0 && failOnLosses(out, errStyle, floorLosses)) return EXIT_TOOL_FAILURE;
        return EXIT_OK;
      }
      case "baseline": {
        const target = resolveTarget(io, cmd.target);
        const config = readConfig(io, target, cmd.config);
        const { report, floorLosses, secrets } = runScanChecked({ target, config, experimental: config.experimental, ...progress(io) });
        const out = redactingIo(io, secrets);
        const text = renderBaseline(report);
        out.writeFile(path.resolve(io.cwd, cmd.out), text);
        const recorded = report.findings.filter((f) => f.status === "new").length;
        const suppressed = report.findings.length - recorded;
        out.stdout(`${TOOL_NAME} baseline: recorded ${recorded} finding${recorded === 1 ? "" : "s"} in ${cmd.out}${suppressed > 0 ? ` (${suppressed} suppressed by a comment, not recorded)` : ""}\nUse it with: ${TOOL_NAME} scan --baseline ${cmd.out}\n`);
        if (floorLosses.length > 0 && failOnLosses(out, errStyle, floorLosses)) return EXIT_TOOL_FAILURE;
        return EXIT_OK;
      }
      case "explain":
        io.stdout(renderExplain(cmd.ruleId, createStyle(color)));
        return EXIT_OK;
      case "kb-show":
        io.stdout(renderKbShow(cmd.vendor, cmd.option, createStyle(color)));
        return EXIT_OK;
    }
  } catch (err) {
    io.stderr(toolErrorText(err, errStyle));
    return EXIT_TOOL_FAILURE;
  }
}

/** The stderr text for an error that ends a command with exit code 2 (also used for a failed --out write made after a scan worker). */
export function toolErrorText(err: unknown, errStyle: ReturnType<typeof createStyle>): string {
  if (err instanceof UsageError) return `${errStyle.red("error:")} ${err.message}\n\n${USAGE}`;
  if (err instanceof NotImplementedError) return `${errStyle.yellow(`${TOOL_NAME}:`)} this part is not built yet: ${err.stage}\n`;
  if (err instanceof ConfigError) {
    const where = err.line === null ? err.file : `${err.file}:${err.line}`;
    return `${errStyle.red("error:")} ${where}: ${err.message}\n`;
  }
  const message = err instanceof Error ? err.message : String(err);
  return `${errStyle.red("internal error:")} ${message}\n`;
}

function progress(io: CliIo): { onFileRead?: () => void } {
  const fileRead = io.fileRead;
  return fileRead === undefined ? {} : { onFileRead: () => fileRead() };
}

/**
 * A setting found in its own file that the cross-file reading lost. The
 * setting is still reported, as its file shows it; this is a defect of the scan, so it is said on
 * stderr every time, and in test mode (INVARIANT_ENV set to "strict") the run fails with exit code 2.
 */
function failOnLosses(io: CliIo, style: ReturnType<typeof createStyle>, losses: readonly FloorLoss[]): boolean {
  const where = losses.map((v) => `${v.location.file}:${v.location.startLine} (${v.concerns.join(", ")})`).join("; ");
  io.stderr(`${style.yellow("internal check:")} ${losses.length} setting(s) found in their own file were missing from the cross-file reading and are reported as their file shows them: ${where}. Please report this.\n`);
  return io.env[INVARIANT_ENV] === "strict";
}
