// File kinds from the path alone (the walk's classifyFile).

import { describe, expect, it } from "vitest";
import { classifyFile } from "../../src/walk/walk.ts";

describe("classifyFile", () => {
  const cases: [string, string][] = [
    ["src/a.js", "js"],
    ["src/a.mjs", "js"],
    ["src/a.cjs", "js"],
    ["src/a.jsx", "jsx"],
    ["src/a.ts", "ts"],
    ["src/a.mts", "ts"],
    ["src/a.cts", "ts"],
    ["src/types.d.ts", "ts"],
    ["src/a.tsx", "tsx"],
    ["src/A.vue", "vue"],
    ["src/A.svelte", "svelte"],
    ["src/pages/index.astro", "astro"],
    ["public/index.html", "html"],
    ["public/INDEX.HTM", "html"],
    ["templates/base.j2", "template"],
    ["templates/base.html.erb", "template"],
    ["lib/web/layouts/root.html.heex", "template"],
    ["views/layout.hbs", "template"],
    ["templates/page.ftl", "template"],
    ["resources/views/app.blade.php", "template"],
    ["src/Main.res", "unsupported-source"],
    ["src/Main.elm", "unsupported-source"],
    ["views/index.pug", "unsupported-source"],
    ["app/main.py", "unsupported-source"],
    ["package.json", "package-json"],
    ["apps/web/package.json", "package-json"],
    ["package-lock.json", "lockfile"],
    ["yarn.lock", "lockfile"],
    ["pnpm-lock.yaml", "lockfile"],
    ["bun.lock", "lockfile"],
    ["bun.lockb", "lockfile"],
    ["Dockerfile", "deploy"],
    ["docker/Dockerfile.prod", "deploy"],
    ["web.dockerfile", "deploy"],
    ["docker-compose.yml", "deploy"],
    ["compose.prod.yaml", "deploy"],
    [".env.example", "deploy"],
    [".env", "deploy"],
    ["charts/app/values.yaml", "deploy"],
    ["charts/app/values-prod.yaml", "deploy"],
    ["README.md", "other"],
    ["config.yaml", "other"],
    ["Makefile", "other"],
    [".eslintrc", "other"],
    ["styles/app.css", "other"],
  ];
  for (const [path, kind] of cases) {
    it(`${path} is ${kind}`, () => {
      expect(classifyFile(path)).toBe(kind);
    });
  }
});
