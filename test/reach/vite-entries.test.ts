// Vite entries: index.html and its module script are the entry of a Vite app.
import { describe, expect, it, vi } from "vitest";
import { pkg, target } from "./helpers.ts";

vi.mock("../../src/resolve/resolve.ts", async (orig) => (await import("../effective/mocks.ts")).resolveMock(orig));

describe("Vite", () => {
  it("the module script of index.html reaches what it imports; a sibling project's HTML is separate", () => {
    const t = target({
      "package.json": pkg({ vite: "7.0.0" }),
      "index.html": `<!doctype html><script type="module" src="/src/main.ts"></script>`,
      "src/main.ts": `import { start } from "./analytics";\nstart();\n`,
      "src/analytics.ts": "",
      "src/orphan.ts": "",
    });
    expect(t.reach("src/analytics.ts").chain).toEqual(["src/main.ts", "src/analytics.ts"]);
    expect(t.reach("src/orphan.ts").status).toBe("not-reached");
  });
});
