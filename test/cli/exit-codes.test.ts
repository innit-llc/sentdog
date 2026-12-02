// Exit 0 when nothing fails CI, 1 when something does, 2 when the tool fails (bad arguments, a bad
// configuration file, an internal error). Files that could not be read never cause 2.

import { writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { main } from "../../src/cli/main.ts";
import { NotImplementedError } from "../../src/errors.ts";
import { CONFIG_FILE_NAME, INVARIANT_ENV } from "../../src/name.ts";
import { current, fakeIo, finding, sampleScan } from "./reports.ts";

vi.mock("../../src/pipeline.ts", async () => (await import("./reports.ts")).pipelineMock());

describe("exit codes", () => {
  it("files that could not be read give 0, and are counted (one line per reason)", () => {
    current.error = null;
    current.scan = sampleScan([]);
    const io = fakeIo();
    expect(main(["scan", "--target", "."], io)).toBe(0);
    expect(io.out).toContain("Files not read: src/legacy/widget.js (syntax error at 12:7)");
  });

  it("a finding that fails CI gives 1", () => {
    current.scan = sampleScan([finding()]);
    expect(main(["scan", "--target", "."], fakeIo())).toBe(1);
  });

  it("a configuration file with an unknown key gives 2, naming the file and the line", () => {
    const io = fakeIo();
    writeFileSync(path.join(io.cwd, CONFIG_FILE_NAME), `{\n  "rulez": {}\n}`);
    expect(main(["scan", "--target", "."], io)).toBe(2);
    expect(io.err).toContain(`${CONFIG_FILE_NAME}:2: unknown key "rulez"`);
    expect(io.err).not.toContain(io.cwd);
  });

  it("an internal error or a stage that is not built gives 2", () => {
    current.error = new Error("boom");
    const io = fakeIo();
    expect(main(["scan", "--target", "."], io)).toBe(2);
    expect(io.err).toContain("internal error: boom");
    current.error = new NotImplementedError("walk");
    const io2 = fakeIo();
    expect(main(["inventory", "--target", "."], io2)).toBe(2);
    expect(io2.err).toContain("this part is not built yet: walk");
    current.error = null;
  });
  it("a floor finding the cross-file reading lost: said on stderr; exit 2 in test mode, the findings' exit code otherwise", () => {
    current.error = null;
    current.scan = sampleScan([finding()]);
    current.floorLosses = [{ siteId: "sentry:src/a.js:1:1", location: { file: "src/a.js", startLine: 1, startColumn: 1, endLine: 1, endColumn: 9 }, concerns: ["replay.text"], reason: "site-lost" }];
    const strict = fakeIo({ env: { [INVARIANT_ENV]: "strict" } });
    expect(main(["scan", "--target", "."], strict)).toBe(2);
    expect(strict.err).toContain("src/a.js:1 (replay.text)");
    const normal = fakeIo();
    expect(main(["scan", "--target", "."], normal)).toBe(1);
    expect(normal.err).toContain("internal check:");
    expect(main(["inventory", "--target", "."], fakeIo({ env: { [INVARIANT_ENV]: "strict" } }))).toBe(2);
    current.floorLosses = [];
  });
});
