// Command-line arguments.
//
// Uses node:util parseArgs in strict mode: an unknown option, a missing value or a wrong value is a
// UsageError (exit 2).

import { parseArgs } from "node:util";
import { UsageError } from "../errors.ts";
import { TOOL_NAME } from "../name.ts";
import type { Severity } from "../types.ts";

export type OutputFormat = "pretty" | "json" | "sarif" | "md";
export type FailOn = Severity | "never";

export type Command =
  | { name: "help" }
  | { name: "version" }
  | {
      name: "scan";
      target: string;
      format: OutputFormat;
      out: string | null;
      failOn: FailOn;
      config: string | null;
      baseline: string | null;
      experimental: boolean;
      /** --verbose: the reasoning under each finding and the lists the terminal otherwise counts (display only). */
      verbose: boolean;
      /** --resolve-remote: GET the PostHog replay settings with the public project key. Present only when given. */
      resolveRemote?: true;
      /** --posthog-token <key>, repeatable: project keys to GET the settings with. Present only when given. */
      posthogTokens?: readonly string[];
    }
  | { name: "baseline"; target: string; out: string; config: string | null }
  | { name: "inventory"; target: string; format: "pretty" | "json"; out: string | null; config: string | null; verbose: boolean }
  | { name: "explain"; ruleId: string }
  | { name: "kb-show"; vendor: string; option: string | null };

export const USAGE = [
  `Usage:`,
  `  ${TOOL_NAME} scan [--target <dir>] [--format pretty|json|sarif|md] [--out <file>]`,
  `       [--fail-on high|medium|low|never] [--config <file>] [--baseline <file>] [--experimental] [--verbose]`,
  `       [--resolve-remote] [--posthog-token <key>]...`,
  `  ${TOOL_NAME} baseline [--target <dir>] --out <file>`,
  `  ${TOOL_NAME} inventory [--target <dir>] [--format pretty|json] [--out <file>] [--verbose]`,
  `  ${TOOL_NAME} explain <rule>`,
  `  ${TOOL_NAME} kb show <vendor> [--option <id>]`,
  `  ${TOOL_NAME} --version`,
  ``,
  `--fail-on also accepts error, warning and note (the same as high, medium and low).`,
  `Exit codes: 0 nothing that fails CI, 1 findings that fail CI, 2 the tool could not run.`,
  ``,
].join("\n");

/** The terminal's severity words and the JSON's both name a --fail-on level. */
const FAIL_ON_SPELLINGS: Readonly<Record<"high" | "medium" | "low" | FailOn, FailOn>> = {
  high: "error",
  medium: "warning",
  low: "note",
  error: "error",
  warning: "warning",
  note: "note",
  never: "never",
};

function oneOf<T extends string>(flag: string, value: string | undefined, allowed: readonly T[], fallback: T): T {
  if (value === undefined) return fallback;
  if ((allowed as readonly string[]).includes(value)) return value as T;
  throw new UsageError(`--${flag} must be one of ${allowed.join(", ")} (got "${value}")`);
}

function noExtra(positionals: readonly string[], expected: number, command: string): void {
  if (positionals.length > expected) {
    throw new UsageError(`unexpected argument for ${command}: "${positionals[expected]}"`);
  }
}

export function parseCommand(argv: readonly string[]): Command {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: true,
      options: {
        target: { type: "string" },
        format: { type: "string" },
        out: { type: "string" },
        "fail-on": { type: "string" },
        config: { type: "string" },
        baseline: { type: "string" },
        experimental: { type: "boolean" },
        verbose: { type: "boolean" },
        "resolve-remote": { type: "boolean" },
        "posthog-token": { type: "string", multiple: true },
        option: { type: "string" },
        version: { type: "boolean", short: "v" },
        help: { type: "boolean", short: "h" },
      },
    });
  } catch (err) {
    throw new UsageError(err instanceof Error ? err.message : String(err));
  }
  const { values: v, positionals: pos } = parsed;
  if (v.version) return { name: "version" };
  if (v.help || pos.length === 0) return { name: "help" };

  const command = pos[0];
  const target = v.target ?? ".";
  const config = v.config ?? null;
  const only = (allowed: readonly string[]): void => {
    for (const key of Object.keys(v)) {
      if (!allowed.includes(key)) throw new UsageError(`--${key} does not apply to "${command}"`);
    }
  };

  switch (command) {
    case "scan":
      only(["target", "format", "out", "fail-on", "config", "baseline", "experimental", "verbose", "resolve-remote", "posthog-token"]);
      noExtra(pos, 1, "scan");
      for (const t of v["posthog-token"] ?? []) if (!/^phc_[A-Za-z0-9_-]+$/.test(t)) throw new UsageError("--posthog-token takes a PostHog project key (phc_...)");
      return {
        name: "scan",
        target,
        format: oneOf("format", v.format, ["pretty", "json", "sarif", "md"] as const, "pretty"),
        out: v.out ?? null,
        failOn: FAIL_ON_SPELLINGS[oneOf("fail-on", v["fail-on"], ["high", "medium", "low", "never", "error", "warning", "note"] as const, "error")],
        config,
        baseline: v.baseline ?? null,
        experimental: v.experimental ?? false,
        verbose: v.verbose ?? false,
        ...(v["resolve-remote"] === true ? { resolveRemote: true as const } : {}),
        ...((v["posthog-token"] ?? []).length > 0 ? { posthogTokens: [...new Set(v["posthog-token"])].sort() } : {}),
      };
    case "baseline":
      only(["target", "out", "config"]);
      noExtra(pos, 1, "baseline");
      if (v.out === undefined) throw new UsageError("baseline needs --out <file>");
      return { name: "baseline", target, out: v.out, config };
    case "inventory":
      only(["target", "format", "out", "config", "verbose"]);
      noExtra(pos, 1, "inventory");
      return {
        name: "inventory",
        target,
        format: oneOf("format", v.format, ["pretty", "json"] as const, "pretty"),
        out: v.out ?? null,
        config,
        verbose: v.verbose ?? false,
      };
    case "explain": {
      only([]);
      noExtra(pos, 2, "explain");
      const ruleId = pos[1];
      if (ruleId === undefined) throw new UsageError("explain needs a rule id, e.g. SR-001");
      return { name: "explain", ruleId };
    }
    case "kb": {
      only(["option"]);
      if (pos[1] !== "show") throw new UsageError(`unknown kb command "${pos[1] ?? ""}" (expected "kb show <vendor>")`);
      noExtra(pos, 3, "kb show");
      const vendor = pos[2];
      if (vendor === undefined) throw new UsageError("kb show needs a vendor, e.g. sentry");
      return { name: "kb-show", vendor, option: v.option ?? null };
    }
    default:
      throw new UsageError(`unknown command "${command}"`);
  }
}
