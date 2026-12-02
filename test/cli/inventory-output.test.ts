// `inventory` lists vendors, packages, versions and where they came from, init places and the
// effective setting of every concern, without applying rules; it always exits 0. The terminal
// output is compared exactly with a written copy.

import { describe, expect, it, vi } from "vitest";
import { main } from "../../src/cli/main.ts";
import { renderJson } from "../../src/report/json.ts";
import { TOOL_NAME } from "../../src/name.ts";
import { renderPrettyInventory } from "../../src/report/pretty.ts";
import { current, fakeIo, sampleInventory } from "./reports.ts";

vi.mock("../../src/pipeline.ts", async () => (await import("./reports.ts")).pipelineMock());

const EXPECTED = `${TOOL_NAME} 1.0.0 · knowledge base checked 2026-11-25 · 1,284 files, 37 read as code · offline

Sentry  @sentry/react 10.78.0 (package-lock.json) · set up at src/monitoring.ts:10
  replay: on · sends to: Sentry cloud (region: EU)
  starts as soon as its code runs
  where the code leaves the default: IP addresses are collected [depends on dashboard]

What each SDK sends
  Sentry  src/monitoring.ts:10  @sentry/react
    SDK: on · replay: on · starts when its code runs: yes · used: yes (from src/index.tsx)
    session replay can record   yes                   [set in code]            init.replaysSessionSampleRate at src/monitoring.ts:14
    replays show page text      yes                   [set in code]            replay.maskAllText at src/monitoring.ts:16
    replays show input values   no                    [SDK default]            replay.maskAllInputs default true for >=8.0.0
    IP addresses are collected  depends on dashboard  [depends on dashboard]   dashboard.ip is set in the dashboard
    1 other concern with no setting for this SDK in the knowledge base

Files not read: src/legacy/widget.js (syntax error at 12:7)

Not visible from code
  Sentry
    - Server-side data scrubbing settings
    - Whether a relay forwards the data

1 vendor · 1 init · no rules applied (inventory)
`;

describe("inventory", () => {
  it("the terminal output, exactly", () => {
    expect(renderPrettyInventory(sampleInventory(), { color: false, elapsedMs: null })).toBe(EXPECTED);
  });

  it("an init with no replay setting (an ad tag, a server SDK) has no replay part in its SDK line", () => {
    const inv = sampleInventory();
    const init = inv.inits[0];
    if (init === undefined) throw new Error("the sample has an init");
    inv.inits = [{ ...init, effective: init.effective.filter((e) => !e.concern.startsWith("replay.")) }];
    const text = renderPrettyInventory(inv, { color: false, elapsedMs: null });
    expect(text).toContain("    SDK: on · starts when its code runs: yes · used: yes (from src/index.tsx)\n");
    expect(text).not.toMatch(/SDK: on · replay:/);
  });

  it("exits 0 whatever it finds, and prints the terminal report", () => {
    current.inventory = sampleInventory();
    const io = fakeIo();
    expect(main(["inventory", "--target", "."], io)).toBe(0);
    expect(io.out).toContain("What each SDK sends");
  });

  it("--format json carries vendors, versions with their source, init places, effective settings and the lists", () => {
    const io = fakeIo();
    main(["inventory", "--target", ".", "--format", "json"], io);
    expect(io.out).toBe(renderJson(current.inventory));
    const json = JSON.parse(io.out);
    expect(Object.keys(json)).toEqual(["tool", "files", "vendors", "inits", "filesNotRead", "notVisibleFromCode", "outboundSends"]);
    expect(json.inits[0].version.source).toEqual({ kind: "lockfile", file: "package-lock.json", manager: "npm", formatVersion: "3", line: 40 });
    expect(json.inits[0].effective.map((e: { concern: string }) => e.concern)).toContain("replay.text");
    expect(json.outboundSends).toEqual([]);
  });

  it("--out with json writes the file and shows the terminal report", () => {
    const io = fakeIo();
    main(["inventory", "--target", ".", "--format", "json", "--out", "inv.json"], io);
    expect(io.written[0]?.text).toBe(renderJson(current.inventory));
    expect(io.out).toContain("What each SDK sends");
  });

  it("--verbose lists the files not read one per line, with at least two spaces before the reason", () => {
    const long = "docs/a-very-long-folder-name/with-a-long-page-name-that-runs-past-sixty-characters.mdx";
    const inv = { ...sampleInventory(), filesNotRead: [{ file: long, reason: "unsupported-language" as const, detail: "this language is not parsed", line: null, column: null }, { file: "docs/b.mdx", reason: "unsupported-language" as const, detail: "this language is not parsed", line: null, column: null }] };
    expect(renderPrettyInventory(inv, { color: false, elapsedMs: null })).toContain("Files not read: 2 .mdx files under docs/ (language not parsed)  (list: --verbose)\n");
    const verbose = renderPrettyInventory(inv, { color: false, elapsedMs: null }, { verbose: true });
    expect(verbose).toContain(`  ${long}  this language is not parsed\n`);
    expect(verbose).toContain(`  docs/b.mdx${" ".repeat(60 - "docs/b.mdx".length)}  this language is not parsed\n`);
  });
});
