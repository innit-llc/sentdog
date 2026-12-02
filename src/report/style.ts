// Terminal colours.
//
// Colour is on only for a terminal, never when NO_COLOR is set to anything non-empty
// (https://no-color.org), and FORCE_COLOR (not "0") turns it on for a non-terminal. TERM=dumb
// turns it off. JSON, SARIF and Markdown never contain colour codes.

export interface Style {
  readonly color: boolean;
  bold(s: string): string;
  dim(s: string): string;
  red(s: string): string;
  yellow(s: string): string;
  cyan(s: string): string;
  green(s: string): string;
}

export function shouldUseColor(env: Readonly<Record<string, string | undefined>>, isTTY: boolean): boolean {
  if (env["NO_COLOR"] !== undefined && env["NO_COLOR"] !== "") return false;
  const force = env["FORCE_COLOR"];
  if (force !== undefined && force !== "" && force !== "0") return true;
  if (env["TERM"] === "dumb") return false;
  return isTTY;
}

function wrap(open: number, close: number): (s: string) => string {
  return (s) => `\u001b[${open}m${s}\u001b[${close}m`;
}

const identity = (s: string): string => s;

export function createStyle(color: boolean): Style {
  if (!color) {
    return { color, bold: identity, dim: identity, red: identity, yellow: identity, cyan: identity, green: identity };
  }
  return {
    color,
    bold: wrap(1, 22),
    dim: wrap(2, 22),
    red: wrap(31, 39),
    yellow: wrap(33, 39),
    cyan: wrap(36, 39),
    green: wrap(32, 39),
  };
}
