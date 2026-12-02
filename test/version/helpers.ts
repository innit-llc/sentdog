// Synthetic targets for the version tests: every lockfile and package.json here is written from
// scratch for the test; package names are made up ("example-*"), not real SDKs.

import { rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createTargetFs } from "../../src/io/target-fs.ts";
import type { LockfileIndex, RelPath, SourceLocation, TargetFs, WalkedFile } from "../../src/types.ts";
import { buildLockfileIndex } from "../../src/version/lockfile.ts";
import { type TreeSpec, tempDir, writeTree } from "../harness/tree.ts";

const created: string[] = [];

export interface Target {
  root: string;
  fs: TargetFs;
  files: WalkedFile[];
  index: LockfileIndex;
}

/** Writes the tree (and any binary files) to a fresh temporary directory and indexes its lockfiles. */
export function target(spec: TreeSpec, binary: Record<RelPath, Uint8Array> = {}): Target {
  const root = tempDir("version-test");
  created.push(root);
  writeTree(root, spec);
  for (const [rel, bytes] of Object.entries(binary)) writeFileSync(path.join(root, ...rel.split("/")), bytes);
  const fs = createTargetFs(root);
  const files = [...Object.keys(spec), ...Object.keys(binary)].sort().map((p) => ({ path: p, kind: "other" as const, size: 0 }));
  return { root, fs, files, index: buildLockfileIndex(fs, files) };
}

export function removeTargets(): void {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
}

/** Lines joined with "\n" and a final newline, so indentation stays visible in the test source. */
export const lines = (...l: string[]): string => `${l.join("\n")}\n`;
export const json = (o: unknown): string => `${JSON.stringify(o, null, 2)}\n`;

export const loc = (file: RelPath, line = 1): SourceLocation => ({ file, startLine: line, startColumn: 1, endLine: line, endColumn: 2 });

/** The rows of the index as "importer|package@version", for compact assertions. */
export const rows = (index: LockfileIndex, lockfile?: RelPath): string[] =>
  index.entries.filter((e) => lockfile === undefined || e.lockfile === lockfile).map((e) => `${e.importer}|${e.package}@${e.version}`);
