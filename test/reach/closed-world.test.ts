// The closed-world rule in reach: a framework row's condition that turns on an absence ("no config
// file mentions X", "the script has no flag Y") holds only when every element of what it examines
// was read; a matching file that could not be read, or a script that is not there, leaves it
// undecided, and an undecided condition never makes a row count.

import { describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { findEntryPoints, scriptArgHolds } from "../../src/reach/reach.ts";
import { frameworkRow } from "../effective/fakes.ts";
import { frameworkKb, pkg, target } from "./helpers.ts";

const row = frameworkRow("Next.js", ["app/**/page.tsx"], {
  loadedBy: "framework",
  requires: [{ kind: "file-mentions", files: ["next.config.*"], text: "experimental-bundler", present: false }],
});
const tree = { "package.json": pkg({ next: "15.1.0" }), "next.config.js": "module.exports = {};\n", "app/page.tsx": "export default function Page() { return null; }\n" };

describe("file-mentions, present: false", () => {
  it("every matching file read and none mentions it: the row counts", () => {
    expect(target(tree, frameworkKb([row])).entries.map((e) => e.file)).toEqual(["app/page.tsx"]);
  });
  it("one matching file listed but unreadable: undecided, the row does not count", () => {
    const t = target(tree, frameworkKb([row]));
    // The same listing, with the file gone from disk: listed, but not readable.
    rmSync(join(t.fs.root, "next.config.js"));
    expect(findEntryPoints(t.fs, t.files, frameworkKb([row])).map((e) => e.file)).toEqual([]);
  });
});

describe("script-arg", () => {
  it("a missing script is undecided, whatever the condition asks", () => {
    for (const present of [true, false]) expect(scriptArgHolds(undefined, { kind: "script-arg", script: "build", arg: "--turbopack", present })).toBeNull();
  });
  it("a script that is there and lacks the flag decides", () => {
    expect(scriptArgHolds("next build", { kind: "script-arg", script: "build", arg: "--turbopack", present: false })).toBe(true);
  });
});
