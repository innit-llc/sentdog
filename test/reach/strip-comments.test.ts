// The comment stripper reachability reads imports through: comments go, strings and template
// literals stay (a "//" inside a URL is not a comment), line breaks are kept.
import { describe, expect, it } from "vitest";
import { stripComments } from "../../src/reach/reach.ts";

describe("stripComments", () => {
  it("removes line and block comments, keeps strings, templates and line breaks", () => {
    const src = `import a from "./a"; // import b from "./b"\n/* import c from "./c"\n */ const u = "https://x.test/y"; const t = \`// not a comment\`;\nconst q = 'it\\'s'; // end`;
    expect(stripComments(src)).toBe(`import a from "./a"; \n\n const u = "https://x.test/y"; const t = \`// not a comment\`;\nconst q = 'it\\'s'; `);
  });

  it("an unterminated comment or string ends at the end of the text", () => {
    expect(stripComments(`a /* b`)).toBe("a ");
    expect(stripComments(`a "b`)).toBe(`a "b`);
  });
});
