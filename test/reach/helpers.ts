// Builds a target from scratch in a temporary folder and gives the reachability stage what the walk
// would (the walk itself is tested on its own; here every written file is listed with a kind from its name).

import { createTargetFs } from "../../src/io/target-fs.ts";
import { computeReachability, findEntryPoints } from "../../src/reach/reach.ts";
import type { EntryPoint, FileKind, KbFrameworkFiles, KnowledgeBase, Reachability, TargetFs, WalkedFile } from "../../src/types.ts";
import { tempDir, writeTree, type TreeSpec } from "../harness/tree.ts";
import { kbOf, vendor } from "../effective/fakes.ts";

function kindOf(path: string): FileKind {
  const base = path.slice(path.lastIndexOf("/") + 1);
  if (base === "package.json") return "package-json";
  const ext = /\.([a-z]+)$/.exec(base)?.[1] ?? "";
  const map: Record<string, FileKind> = { js: "js", mjs: "js", cjs: "js", jsx: "jsx", ts: "ts", mts: "ts", cts: "ts", tsx: "tsx", vue: "vue", svelte: "svelte", astro: "astro", html: "html" };
  return map[ext] ?? "other";
}

export interface Target {
  fs: TargetFs;
  files: WalkedFile[];
  entries: EntryPoint[];
  reach(file: string): Reachability;
}

export function target(spec: TreeSpec, kb: KnowledgeBase = kbOf(vendor())): Target {
  const root = tempDir("reach");
  writeTree(root, spec);
  const fs = createTargetFs(root);
  const files = Object.keys(spec).sort().map((path) => ({ path, kind: kindOf(path), size: 1 }));
  const entries = findEntryPoints(fs, files, kb);
  return { fs, files, entries, reach: (file) => computeReachability(fs, files, entries, file) };
}

export function frameworkKb(entries: KbFrameworkFiles[], initFiles: KbFrameworkFiles[] = []): KnowledgeBase {
  return kbOf(vendor({ frameworkEntries: entries, frameworkInitFiles: initFiles }));
}

export const pkg = (deps: Record<string, string>, extra: Record<string, unknown> = {}): string => JSON.stringify({ name: "app", version: "1.0.0", dependencies: deps, ...extra });
