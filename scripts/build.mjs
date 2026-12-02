#!/usr/bin/env node
// Bundles the command-line tool into one ESM file with no runtime dependency.
//
// Output: dist/<name>.mjs (the published file) and dist/meta.json (esbuild's metafile, read by the
// safety tests to list every module the bundle imports). Nothing else is written.
//
// The version comes from package.json and is injected as __TOOL_VERSION__; the name comes from
// src/name.ts (Node strips the types when it imports the file).
//
// The knowledge-base files (kb/<vendor>.json) are bundled as written, evidence text included (a
// tarball line's `excerpt`, a documentation page's `quote`, a CDN script's `excerpt`): `kb show`
// prints it beside each source (the size limit is 1 MiB, so nothing is left out to fit).

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build as esbuild } from "esbuild";
import { TOOL_NAME } from "../src/name.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const BUNDLE_PATH = path.join(ROOT, "dist", `${TOOL_NAME}.mjs`);
export const META_PATH = path.join(ROOT, "dist", "meta.json");

export async function buildBundle() {
  const pkg = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8"));
  mkdirSync(path.dirname(BUNDLE_PATH), { recursive: true });
  const result = await esbuild({
    absWorkingDir: ROOT,
    entryPoints: [path.join(ROOT, "src", "cli", "bin.ts")],
    outfile: BUNDLE_PATH,
    bundle: true,
    format: "esm",
    platform: "node",
    target: "node22.18",
    minify: true,
    legalComments: "eof",
    charset: "utf8",
    sourcemap: false,
    metafile: true,
    logLevel: "warning",
    banner: { js: "#!/usr/bin/env node" },
    define: { __TOOL_VERSION__: JSON.stringify(pkg.version) },
  });
  writeFileSync(META_PATH, JSON.stringify(result.metafile, null, 2) + "\n");
  return { bundlePath: BUNDLE_PATH, metaPath: META_PATH };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { bundlePath } = await buildBundle();
  process.stdout.write(`built ${path.relative(ROOT, bundlePath)}\n`);
}
