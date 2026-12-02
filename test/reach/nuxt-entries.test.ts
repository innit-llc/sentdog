// Nuxt entries: top-level plugin files and plugins/*/index are entries where nuxt is declared.
import { describe, expect, it, vi } from "vitest";
import { frameworkRow } from "../effective/fakes.ts";
import { frameworkKb, pkg, target } from "./helpers.ts";

vi.mock("../../src/resolve/resolve.ts", async (orig) => (await import("../effective/mocks.ts")).resolveMock(orig));

const kb = frameworkKb([frameworkRow("Nuxt", ["app/plugins/*.{js,ts}", "app/plugins/*/index.{js,ts}", "plugins/*.{js,ts}", "plugins/*/index.{js,ts}", "app.vue", "app/app.vue"])]);

describe("Nuxt", () => {
  it("top-level plugins and plugin index files are entries; a nested helper is not", () => {
    const t = target({ "package.json": pkg({ nuxt: "4.0.0" }), "app/plugins/acme.client.ts": "", "app/plugins/tools/index.ts": "", "app/plugins/tools/helper.ts": "" }, kb);
    expect(t.entries.map((e) => e.file)).toEqual(["app/plugins/acme.client.ts", "app/plugins/tools/index.ts"]);
    expect(t.reach("app/plugins/tools/helper.ts").status).toBe("not-reached");
  });
});
