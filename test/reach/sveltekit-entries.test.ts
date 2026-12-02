// SvelteKit entries: hooks and route files are entries where @sveltejs/kit is declared.
import { describe, expect, it, vi } from "vitest";
import { frameworkRow } from "../effective/fakes.ts";
import { frameworkKb, pkg, target } from "./helpers.ts";

vi.mock("../../src/resolve/resolve.ts", async (orig) => (await import("../effective/mocks.ts")).resolveMock(orig));

const kb = frameworkKb([frameworkRow("SvelteKit", ["src/hooks.client.{js,ts}", "src/hooks.server.{js,ts}", "src/routes/**"])]);

describe("SvelteKit", () => {
  it("src/hooks.client is an entry, and a route component's imports are reached", () => {
    const t = target({ "package.json": pkg({ "@sveltejs/kit": "2.0.0" }), "src/hooks.client.ts": "", "src/routes/+layout.svelte": `<script>\nimport "$lib/x";\nimport "../lib/acme";\n</script>\n`, "src/lib/acme.ts": "" }, kb);
    expect(t.entries.map((e) => e.file)).toEqual(["src/hooks.client.ts", "src/routes/+layout.svelte"]);
    expect(t.reach("src/lib/acme.ts").chain).toEqual(["src/routes/+layout.svelte", "src/lib/acme.ts"]);
  });

  it("not entries without @sveltejs/kit", () => {
    expect(target({ "package.json": pkg({ svelte: "5.0.0" }), "src/hooks.client.ts": "" }, kb).entries).toEqual([]);
  });
});
