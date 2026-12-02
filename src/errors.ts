// Errors that decide the exit code. Anything that is not one of these and escapes to the command
// line is a tool failure (exit 2) and is reported as such.

/** A stage that a component agent has not implemented yet. The CLI reports it and exits 2. */
export class NotImplementedError extends Error {
  readonly stage: string;
  constructor(stage: string) {
    super(`not implemented: ${stage}`);
    this.name = "NotImplementedError";
    this.stage = stage;
  }
}

/** Wrong command-line arguments. Exit 2, with the usage line. */
export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UsageError";
  }
}

/** An invalid configuration file (unknown key, wrong type, unreadable). Exit 2. */
export class ConfigError extends Error {
  readonly file: string;
  readonly line: number | null;
  constructor(file: string, line: number | null, message: string) {
    super(message);
    this.name = "ConfigError";
    this.file = file;
    this.line = line;
  }
}

export function notImplemented(stage: string): never {
  throw new NotImplementedError(stage);
}
