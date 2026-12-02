// The bundle (at most 1 MiB) carries the knowledge base as written, the text of its
// evidence entries included (a tarball line's excerpt, a documentation page's quote, a CDN script's
// excerpt), and `kb show` prints that text beside each source. Before the limit was raised the build
// left the text out to fit 300 KiB; it is kept now (kb show prints notes and evidence).

import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { BUNDLE_PATH, PACKAGE_ROOT } from "../harness/paths.ts";
import { runNode } from "../harness/run-bundle.ts";
import { tempDir } from "../harness/tree.ts";

interface Evidence {
  kind: string;
  excerpt?: string;
  quote?: string;
}

const OPTION = "replay.networkCaptureBodies";
const sentry = JSON.parse(readFileSync(path.join(PACKAGE_ROOT, "kb", "sentry.json"), "utf8")) as { options: { id: string; defaults: { evidence: Evidence[] }[] }[] };
const evidence = sentry.options.find((o) => o.id === OPTION)?.defaults.flatMap((d) => d.evidence) ?? [];

describe("the knowledge base in the bundle", () => {
  it("the option read below has both kinds of evidence text", () => {
    expect(evidence.some((e) => e.kind === "tarball" && typeof e.excerpt === "string")).toBe(true);
    expect(evidence.some((e) => e.kind === "doc" && typeof e.quote === "string")).toBe(true);
  });

  it("holds the evidence text of the knowledge base", () => {
    const bundle = readFileSync(BUNDLE_PATH, "utf8");
    expect(bundle.includes("excerpt:")).toBe(true);
    expect(bundle.includes("quote:")).toBe(true);
  });

  it("kb show, run from the bundle, prints each source's text", () => {
    const run = runNode(["kb", "show", "sentry", "--option", OPTION], { cwd: tempDir("kb-show"), env: { NO_COLOR: "1" }, audit: false });
    expect(run.status).toBe(0);
    for (const e of evidence) {
      const text = e.kind === "doc" ? `quote: ${e.quote}` : `excerpt: ${e.excerpt}`;
      expect([e.kind, run.stdout.includes(text)]).toEqual([e.kind, true]);
    }
  });
});
