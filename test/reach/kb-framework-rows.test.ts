// With the knowledge base of the build: Sentry's Next.js
// `sentry.client.config.*` is bundled only by withSentryConfig's webpack function, so it is an
// entry only on a webpack build; Next.js's own instrumentation-client file is an entry from 15.3.
// A row that counted without its conditions would give `code` certainty to a file that never runs.

import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { createTargetFs, nodeFs } from "../../src/io/target-fs.ts";
import { loadKnowledgeBase } from "../../src/kb/load.ts";
import { findEntryPoints } from "../../src/reach/reach.ts";
import { walkTarget } from "../../src/walk/walk.ts";
import { tempDir, writeTree } from "../harness/tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const init = `import * as Sentry from "@sentry/nextjs";\nSentry.init({ dsn: "https://k@o1.ingest.sentry.io/1" });\n`;

function entriesOf(files: Record<string, string>): string[] {
  const root = tempDir("kb-rows-");
  dirs.push(root);
  writeTree(root, files);
  const fs = createTargetFs(root, nodeFs);
  const walk = walkTarget(fs.root, nodeFs, { include: [], exclude: [] });
  return findEntryPoints(fs, walk.files, loadKnowledgeBase())
    .filter((e) => e.kind === "framework-init-file")
    .map((e) => e.file)
    .sort();
}

function project(next: string, build: string, nextConfig: string): Record<string, string> {
  const pkg = { name: "app", private: true, scripts: { build }, dependencies: { next, "@sentry/nextjs": "10.78.0" } };
  const lock = {
    name: "app",
    lockfileVersion: 3,
    requires: true,
    packages: {
      "": { name: "app", dependencies: { next, "@sentry/nextjs": "10.78.0" } },
      "node_modules/next": { version: next },
      "node_modules/@sentry/nextjs": { version: "10.78.0" },
    },
  };
  return {
    "package.json": JSON.stringify(pkg, null, 2),
    "package-lock.json": JSON.stringify(lock, null, 2),
    "next.config.mjs": nextConfig,
    "sentry.client.config.ts": init,
    "instrumentation-client.ts": init,
  };
}

const wrapped = `import { withSentryConfig } from "@sentry/nextjs";\nexport default withSentryConfig({}, {});\n`;

describe("framework rows of the built knowledge base", () => {
  it("Next.js 16 without --webpack builds with Turbopack: sentry.client.config is not an entry", () => {
    expect(entriesOf(project("16.0.1", "next build", wrapped))).toEqual(["instrumentation-client.ts"]);
  });

  it("Next.js 16 with --webpack and withSentryConfig: sentry.client.config is an entry", () => {
    expect(entriesOf(project("16.0.1", "next build --webpack", wrapped))).toEqual(["instrumentation-client.ts", "sentry.client.config.ts"]);
  });

  it("Next.js 15.1 on webpack without withSentryConfig: neither file is an entry", () => {
    expect(entriesOf(project("15.1.0", "next build", "export default {};\n"))).toEqual([]);
  });

  it("Next.js 15.1 on webpack with withSentryConfig: both files are entries (Sentry injects instrumentation-client from 9.9.0)", () => {
    expect(entriesOf(project("15.1.0", "next build", wrapped))).toEqual(["instrumentation-client.ts", "sentry.client.config.ts"]);
  });

  it("the webpack patch switched off on Next.js 15.1: neither file is an entry (before 15.3 only the patch injects instrumentation-client)", () => {
    const off = `import { withSentryConfig } from "@sentry/nextjs";\nexport default withSentryConfig({}, { webpack: { disableSentryConfig: true } });\n`;
    expect(entriesOf(project("15.1.0", "next build", off))).toEqual([]);
  });

  // Unknown never counts as "bundled": a Turbopack switch the row does not name exactly, or a build
  // script that runs something else, leaves the webpack-only file undecided (not an entry).
  it("TURBOPACK=true (a value the row does not name) on Next.js 15.1: sentry.client.config is not an entry", () => {
    expect(entriesOf(project("15.1.0", "TURBOPACK=true next build", wrapped))).not.toContain("sentry.client.config.ts");
    expect(entriesOf(project("15.1.0", "cross-env TURBOPACK=0 next build", wrapped))).not.toContain("sentry.client.config.ts");
  });

  it("a build script that runs another script is undecided: sentry.client.config is not an entry", () => {
    const tree = project("15.1.0", "npm run build:web", wrapped);
    const pkg = JSON.parse(tree["package.json"] as string);
    pkg.scripts["build:web"] = "next build --turbopack";
    tree["package.json"] = JSON.stringify(pkg, null, 2);
    expect(entriesOf(tree)).not.toContain("sentry.client.config.ts");
  });

  it("the plain webpack build still counts", () => {
    expect(entriesOf(project("15.1.0", "next build && next-sitemap", wrapped))).toContain("sentry.client.config.ts");
  });
});
