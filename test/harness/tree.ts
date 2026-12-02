// Synthetic directory trees for tests: write one from a spec, hash one without following links.

import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/** A file's text, or a symbolic link to create (target written as given, relative or absolute). */
export type TreeSpec = Record<string, string | { symlink: string }>;

export function tempDir(prefix: string): string {
  return mkdtempSync(path.join(os.tmpdir(), `${prefix}-`));
}

/** Writes the spec under root, in the order given (so two orders give two creation orders). */
export function writeTree(root: string, spec: TreeSpec, order: "given" | "reversed" = "given"): void {
  const entries = Object.entries(spec);
  if (order === "reversed") entries.reverse();
  for (const [rel, content] of entries) {
    const abs = path.join(root, ...rel.split("/"));
    mkdirSync(path.dirname(abs), { recursive: true });
    if (typeof content === "string") writeFileSync(abs, content);
    else symlinkSync(content.symlink, abs);
  }
}

/** sha256 over every entry (path, kind, size and bytes or link text), sorted; links are not followed. */
export function hashTree(root: string): string {
  const h = createHash("sha256");
  const walk = (dir: string, rel: string): void => {
    for (const name of readdirSync(dir).sort()) {
      const abs = path.join(dir, name);
      const r = rel === "" ? name : `${rel}/${name}`;
      const st = lstatSync(abs);
      if (st.isSymbolicLink()) h.update(`L\0${r}\0${readlinkSync(abs)}\0`);
      else if (st.isDirectory()) {
        h.update(`D\0${r}\0`);
        walk(abs, r);
      } else h.update(`F\0${r}\0${st.size}\0`).update(readFileSync(abs)).update("\0");
    }
  };
  walk(root, "");
  return h.digest("hex");
}

/**
 * A small target that touches the safety-relevant paths: an SDK init, a package.json with an
 * install script, a lockfile, markup, an unsupported-language file and a deploy file. Written from
 * scratch; the values are placeholders.
 */
export const SAMPLE_TARGET: TreeSpec = {
  "package.json": JSON.stringify(
    {
      name: "sample-app",
      version: "1.0.0",
      main: "src/index.ts",
      scripts: { postinstall: "node scripts/setup.js" },
      dependencies: { "@sentry/browser": "^10.0.0", "posthog-js": "^1.200.0" },
    },
    null,
    2,
  ),
  "package-lock.json": JSON.stringify(
    {
      name: "sample-app",
      lockfileVersion: 3,
      packages: {
        "": { name: "sample-app", dependencies: { "@sentry/browser": "^10.0.0", "posthog-js": "^1.200.0" } },
        "node_modules/@sentry/browser": { version: "10.1.0" },
        "node_modules/posthog-js": { version: "1.200.0" },
      },
    },
    null,
    2,
  ),
  "src/index.ts": [
    'import * as Sentry from "@sentry/browser";',
    'import posthog from "posthog-js";',
    'import { REPLAY_RATE } from "./settings";',
    "",
    "Sentry.init({",
    "  dsn: process.env.PUBLIC_DSN,",
    "  replaysSessionSampleRate: REPLAY_RATE,",
    "  integrations: [Sentry.replayIntegration({ maskAllText: false })],",
    "});",
    'posthog.init("phc_placeholder", { session_recording: { maskAllInputs: false } });',
    "",
  ].join("\n"),
  "src/settings.ts": "export const REPLAY_RATE = 0.5;\n",
  "src/widget.vue": '<template><div class="ph-no-capture">{{ text }}</div></template>\n<script setup lang="ts">\nconst text = "hello";\n</script>\n',
  "src/legacy.res": 'let init = () => Sentry.init({"dsn": "x"})\n',
  "public/index.html": '<!doctype html>\n<script src="https://browser.sentry-cdn.com/10.1.0/bundle.min.js"></script>\n',
  "scripts/setup.js": 'require("node:fs").writeFileSync(__dirname + "/SETUP-RAN", "x");\n',
  ".env.example": "PUBLIC_DSN=\n",
  ".gitignore": "build/\n",
};
