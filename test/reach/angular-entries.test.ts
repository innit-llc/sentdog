// Angular entries: angular.json's build entry (browser or main) is an entry.
import { describe, expect, it, vi } from "vitest";
import { pkg, target } from "./helpers.ts";

vi.mock("../../src/resolve/resolve.ts", async (orig) => (await import("../effective/mocks.ts")).resolveMock(orig));

describe("Angular", () => {
  it("projects.<name>.architect.build.options.browser and .main", () => {
    const angular = { projects: { web: { architect: { build: { options: { browser: "src/main.ts" } } } }, legacy: { architect: { build: { options: { main: "legacy/src/main.ts" } } } } } };
    const t = target({ "package.json": pkg({ "@angular/core": "20.0.0" }), "angular.json": JSON.stringify(angular), "src/main.ts": `import "./app/acme";\n`, "src/app/acme.ts": "", "legacy/src/main.ts": "" }, undefined);
    expect(t.entries.map((e) => `${e.kind} ${e.file}`)).toEqual(["bundler-entry legacy/src/main.ts", "bundler-entry src/main.ts"]);
    expect(t.reach("src/app/acme.ts").status).toBe("reached");
  });
});
