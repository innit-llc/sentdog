// Every file the tests read under test/ (the fixtures above all) is tracked by git, so a green run never
// rests on a file that exists only in one working tree.

import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { PACKAGE_ROOT } from "./harness/paths.ts";
import { tempDir } from "./harness/tree.ts";
import { untrackedUnder } from "./harness/tracked.ts";

function gitIn(dir: string, ...args: string[]): void {
  execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args], { cwd: dir, stdio: "pipe" });
}

function put(root: string, rel: string, text: string): void {
  const abs = path.join(root, ...rel.split("/"));
  mkdirSync(path.dirname(abs), { recursive: true });
  writeFileSync(abs, text);
}

describe("the tracked-files check catches what it is meant to catch", () => {
  it("names a planted fixture the repository ignores and one never added, and nothing once both are added", () => {
    const root = tempDir("tracked");
    gitIn(root, "init", "-q");
    put(root, ".gitignore", ".env\n*.local\n");
    put(root, "test/fixtures/SH-003/acme/hit-key-in-dotenv/app.ts", "export const x = 1;\n");
    gitIn(root, "add", "-A");
    gitIn(root, "commit", "-q", "-m", "init");
    expect(untrackedUnder(path.join(root, "test"))).toEqual([]);

    put(root, "test/fixtures/SH-003/acme/hit-key-in-dotenv/.env", "ACME_KEY=filler\n");
    put(root, "test/fixtures/SH-003/acme/ok-key-in-local/.env.local", "ACME_KEY=filler\n");
    put(root, "test/fixtures/SR-001/acme/ok-never-added.ts", "export const y = 2;\n");
    expect(untrackedUnder(path.join(root, "test"))).toEqual([
      "fixtures/SH-003/acme/hit-key-in-dotenv/.env",
      "fixtures/SH-003/acme/ok-key-in-local/.env.local",
      "fixtures/SR-001/acme/ok-never-added.ts",
    ]);

    gitIn(root, "add", "-f", "--", "test");
    expect(untrackedUnder(path.join(root, "test"))).toEqual([]);
  });
});

describe("test/ of this package", () => {
  it("holds no file git does not track (git add it; git add -f for a name the .gitignore ignores)", () => {
    expect(untrackedUnder(path.join(PACKAGE_ROOT, "test"))).toEqual([]);
  });
});
