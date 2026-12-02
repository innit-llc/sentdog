// The Markdown output carries the same content as the terminal output, for a pull-request comment,
// plus the suppressed findings with their reasons and the machine-applicable edits.

import { rmSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { TOOL_NAME } from "../../src/name.ts";
import { codeSpan } from "../../src/report/markdown.ts";
import { tempDir, writeTree } from "../harness/tree.ts";
import { CI_TREE, runCli } from "./ci-tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

describe("Markdown output", () => {
  const root = tempDir("markdown");
  dirs.push(root);
  writeTree(root, CI_TREE);
  const md = runCli(["scan", "--target", root, "--format", "md"]);
  const terminal = runCli(["scan", "--target", root]);

  it("holds the terminal report unchanged in one fenced block, with the same exit code", () => {
    expect(md.code).toBe(terminal.code);
    expect(md.out).toContain(`\`\`\`text\n${terminal.out}\`\`\`\n`);
  });

  it("snapshot", () => {
    const tail = md.out.slice(md.out.indexOf(terminal.out) + terminal.out.length);
    expect(md.out.split("\n")[0]).toBe(`### ${TOOL_NAME}: 1 finding fails CI · exit 1`);
    expect(tail).toBe(
      [
        "```",
        "",
        "#### Suppressed by a comment (1)",
        "",
        "- `SR-003` medium · Sentry: Session replay records images and media · `src/index.ts:10` · reason: `product photos only, no customer media` (comment at `src/index.ts:9`)",
        "",
        "#### Edits that can be applied as they are (1)",
        "",
        "- `src/index.ts:8:20`: replace `false` with `true` (`SR-001`, `SR-030`)",
        "",
      ].join("\n"),
    );
  });

  it("--verbose reaches the terminal part", () => {
    expect(runCli(["scan", "--target", root, "--format", "md", "--verbose"]).out).toContain("How the scan got here:");
  });

  it("text from the code or a comment cannot become Markdown, HTML or a mention", () => {
    expect(codeSpan("a `b` c")).toBe("``a `b` c``");
    expect(codeSpan("`x")).toBe("`` `x ``");
    expect(codeSpan("<img src=x> @someone\nnext")).toBe("`<img src=x> @someone next`");
  });
});
