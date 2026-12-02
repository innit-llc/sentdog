// The read-only file-system boundary. Every stage reads the target through a TargetFs, which
// resolves real paths and refuses anything outside the target root. Nothing in this module writes.

import { lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import type { DirEntry, FileNotReadReason, FileStat, ReadOnlyFs, RelPath, TargetFs } from "../types.ts";

/** The real file system, read-only. */
export const nodeFs: ReadOnlyFs = {
  readdir(absDir: string): DirEntry[] {
    return readdirSync(absDir, { withFileTypes: true }).map((d) => ({
      name: d.name,
      kind: d.isSymbolicLink() ? "symlink" : d.isDirectory() ? "dir" : d.isFile() ? "file" : "other",
    }));
  },
  lstat(absPath: string): FileStat {
    const s = lstatSync(absPath);
    return {
      kind: s.isSymbolicLink() ? "symlink" : s.isDirectory() ? "dir" : s.isFile() ? "file" : "other",
      size: s.size,
    };
  },
  realpath(absPath: string): string {
    return realpathSync(absPath);
  },
  readFile(absPath: string): Uint8Array {
    return readFileSync(absPath);
  },
};

/** True when `child` is `root` or inside it (both absolute, already real). */
export function isInside(root: string, child: string): boolean {
  const rel = path.relative(root, child);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/** Converts a target-relative POSIX path to an absolute one, or null if it escapes the root lexically. */
function toAbs(root: string, rel: RelPath): string | null {
  if (rel.includes("\0") || path.posix.isAbsolute(rel) || path.win32.isAbsolute(rel)) return null;
  const abs = path.resolve(root, ...rel.split("/"));
  return isInside(root, abs) ? abs : null;
}

export function createTargetFs(targetRoot: string, fs: ReadOnlyFs = nodeFs): TargetFs {
  const root = fs.realpath(path.resolve(targetRoot));
  const refusals = new Map<RelPath, FileNotReadReason>();
  const decoder = new TextDecoder("utf-8", { fatal: true });

  function realInside(rel: RelPath): string | null {
    const abs = toAbs(root, rel);
    if (abs === null) {
      refusals.set(rel, "outside-target");
      return null;
    }
    let real: string;
    try {
      real = fs.realpath(abs);
    } catch {
      refusals.set(rel, "unreadable");
      return null;
    }
    if (!isInside(root, real)) {
      refusals.set(rel, "outside-target");
      return null;
    }
    return real;
  }

  // exists() answers per target-relative path, for this TargetFs only: resolving import paths asks
  // the same candidate paths many times over, and a scan never sees the target change. Only the
  // answer is kept. A path that exists but whose real path is refused keeps its reason, set again
  // on every ask as before. A read never uses this memo: readBytes resolves the real path again
  // right before reading, so a link that leaves the target is refused at every read exactly as before.
  const existsMemo = new Map<RelPath, boolean | FileNotReadReason>();

  function readBytes(rel: RelPath): Uint8Array | null {
    refusals.delete(rel);
    const real = realInside(rel);
    if (real === null) return null;
    try {
      return fs.readFile(real);
    } catch {
      refusals.set(rel, "unreadable");
      return null;
    }
  }

  return {
    root,
    readBytes,
    readText(rel: RelPath): string | null {
      const bytes = readBytes(rel);
      if (bytes === null) return null;
      try {
        return decoder.decode(bytes);
      } catch {
        refusals.set(rel, "not-utf8");
        return null;
      }
    },
    exists(rel: RelPath): boolean {
      const known = existsMemo.get(rel);
      if (typeof known === "boolean") return known;
      if (known !== undefined) {
        refusals.set(rel, known);
        return false;
      }
      let answer: boolean | FileNotReadReason = false;
      const abs = toAbs(root, rel);
      if (abs !== null) {
        try {
          fs.lstat(abs);
          // realInside sets the reason when it refuses; that reason is the answer kept.
          answer = realInside(rel) !== null ? true : (refusals.get(rel) ?? false);
        } catch {
          answer = false;
        }
      }
      existsMemo.set(rel, answer);
      return answer === true;
    },
    refusal(rel: RelPath): FileNotReadReason | null {
      return refusals.get(rel) ?? null;
    },
  };
}
