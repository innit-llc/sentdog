// The read-only boundary every stage reads through (the symlink cases are in test/safety/symlink.test.ts).

import { realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createTargetFs, isInside } from "../../src/io/target-fs.ts";
import { tempDir, writeTree } from "../harness/tree.ts";

describe("TargetFs", () => {
  it("reads UTF-8 text and bytes by target-relative POSIX path", () => {
    const root = tempDir("tfs");
    writeTree(root, { "a/b.ts": "const x = 1;\n", "c.txt": "é\n" });
    const fs = createTargetFs(root);
    expect(fs.root).toBe(realpathSync(root));
    expect(fs.readText("a/b.ts")).toBe("const x = 1;\n");
    expect(fs.readText("c.txt")).toBe("é\n");
    expect(fs.readBytes("a/b.ts")?.length).toBe(13);
    expect(fs.exists("a/b.ts")).toBe(true);
    expect(fs.exists("a/missing.ts")).toBe(false);
  });

  it("returns null with a reason for missing, non-UTF-8 and escaping paths", () => {
    const root = tempDir("tfs-bad");
    writeTree(root, { "ok.ts": "x\n" });
    writeFileSync(path.join(root, "latin1.txt"), Buffer.from([0xff, 0xfe, 0x41]));
    const fs = createTargetFs(root);
    expect(fs.readText("missing.ts")).toBeNull();
    expect(fs.refusal("missing.ts")).toBe("unreadable");
    expect(fs.readText("latin1.txt")).toBeNull();
    expect(fs.refusal("latin1.txt")).toBe("not-utf8");
    expect(fs.readText("../ok.ts")).toBeNull();
    expect(fs.refusal("../ok.ts")).toBe("outside-target");
    expect(fs.readText("a/../../ok.ts")).toBeNull();
    expect(fs.readText("nul\0.ts")).toBeNull();
    expect(fs.readText("ok.ts")).toBe("x\n");
    expect(fs.refusal("ok.ts")).toBeNull();
  });

  it("isInside is path-segment aware", () => {
    expect(isInside("/a/b", "/a/b")).toBe(true);
    expect(isInside("/a/b", "/a/b/c")).toBe(true);
    expect(isInside("/a/b", "/a/bc")).toBe(false);
    expect(isInside("/a/b", "/a")).toBe(false);
  });
});
