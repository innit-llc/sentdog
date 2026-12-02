// The tool's name. This is the only place the name is written in source: the command name, the
// configuration file name, the suppression word and the output headings are all built from it, so
// renaming the tool is a one-line change here plus package.json (checked by test/name-constant).

export const TOOL_NAME = "sentdog";

/** The configuration file looked for in the target root when `--config` is not given. */
export const CONFIG_FILE_NAME = `${TOOL_NAME}.config.json`;

/** The word that starts a suppression comment: `// <word> SR-001 -- <reason>`. */
export const SUPPRESSION_WORD = `${TOOL_NAME}-ignore`;

/**
 * The tool's version, injected at build time from package.json (esbuild and vitest `define`).
 * The typeof guard only matters when a build script imports this file directly with Node.
 */
declare const __TOOL_VERSION__: string;
export const TOOL_VERSION: string = typeof __TOOL_VERSION__ === "string" ? __TOOL_VERSION__ : "0.0.0-unbuilt";

/** Test mode for the floor invariant: set to "strict", a lost floor finding makes the run exit 2. */
export const INVARIANT_ENV = `${TOOL_NAME.toUpperCase()}_INVARIANT`;

/**
 * Tests and measurement only: the scan worker's heap limit in MB, used instead of the one sized from the
 * machine (src/cli/worker.ts), so a test can give a scan a deliberately small heap.
 */
export const HEAP_LIMIT_ENV = `${TOOL_NAME.toUpperCase()}_HEAP_LIMIT_MB`;
