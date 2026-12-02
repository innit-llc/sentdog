// Every file under test/ must be tracked by git. A fixture the repository ignores (a .env file, a *.local
// file) or one never added lives only in the working tree it was written in: a green run there proves
// nothing in any other checkout, and the public repository would not hold it.

import { execFileSync } from "node:child_process";

/** The files under `dir` that git does not track, ignored ones included: paths relative to `dir`, sorted. */
export function untrackedUnder(dir: string): string[] {
  // --others without --exclude-standard lists every untracked file, the ignored ones too.
  const out = execFileSync("git", ["ls-files", "--others", "-z", "--", "."], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  return out
    .split("\0")
    .filter((p) => p !== "")
    .sort();
}
