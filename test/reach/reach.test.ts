// Entry points from package.json, HTML and bundler configs, and the backward walk from a file to an
// entry. A file nothing imports (a test folder, an unbundled config) is not reached, so its
// findings are capped at "could not resolve".

import { describe, expect, it, vi } from "vitest";
import { target, pkg } from "./helpers.ts";

vi.mock("../../src/resolve/resolve.ts", async (orig) => (await import("../effective/mocks.ts")).resolveMock(orig));

const init = `import * as Acme from "@acme/browser";\nAcme.init({});\n`;

describe("entry points", () => {
  it("package.json main, module, exports and bin", () => {
    const t = target({
      "package.json": pkg({}, { main: "src/main.ts", module: "./src/module.js", exports: { ".": { import: "./src/exp.js" } }, bin: { tool: "bin/cli.js" } }),
      "src/main.ts": "",
      "src/module.js": "",
      "src/exp.js": "",
      "bin/cli.js": "",
    });
    expect(t.entries.map((e) => `${e.kind} ${e.file}`)).toEqual(["package-bin bin/cli.js", "package-exports src/exp.js", "package-main src/main.ts", "package-module src/module.js"]);
  });

  it("a script tag in HTML (root-relative and relative), never a remote URL", () => {
    const t = target({
      "index.html": `<html><body><script type="module" src="/src/main.tsx"></script><script src="https://cdn.example.test/x.js"></script><!-- <script src="./old.js"></script> --></body></html>`,
      "src/main.tsx": "",
      "old.js": "",
    });
    // The page is one entry for all its scripts; each local `src` script is one too.
    expect(t.entries.map((e) => `${e.kind} ${e.file} ${e.declaredIn}`)).toEqual(["html-page index.html index.html", "html-script src/main.tsx index.html"]);
  });

  it("webpack entry objects and Vite inputs", () => {
    const t = target({
      "webpack.config.js": `module.exports = { entry: { app: "./src/app.js", admin: ["./src/admin.js"] } };`,
      "vite.config.ts": `export default { build: { lib: { entry: "lib/index.ts" }, rollupOptions: { input: { other: "./other.html" } } } };`,
      "src/app.js": "",
      "src/admin.js": "",
      "lib/index.ts": "",
    });
    expect(t.entries.map((e) => e.file)).toEqual(["lib/index.ts", "src/admin.js", "src/app.js"]);
  });
});

describe("the walk back to an entry", () => {
  const tree = {
    "package.json": pkg({ "@acme/browser": "2.0.0" }, { main: "src/index.ts" }),
    "src/index.ts": `import { App } from "./app";\nexport { App };\n`,
    "src/app.tsx": `import "./monitoring/setup";\nconst lazy = () => import("./lazy.js");\nexport const App = () => null;\n`,
    "src/monitoring/setup.ts": `export * from "./acme";\n`,
    "src/monitoring/acme.ts": init,
    "src/lazy.js": `const m = require("./required.cjs");\n`,
    "src/required.cjs": init,
    "src/unused.ts": `// import "./monitoring/acme";\n${init}`,
    "test/monitoring.test.ts": `import { setup } from "../src/test-only";\n`,
    "src/test-only.ts": init,
  };

  it("reaches through imports, re-exports, side-effect imports, dynamic import() and require()", () => {
    const t = target(tree);
    expect(t.reach("src/monitoring/acme.ts")).toEqual({
      status: "reached",
      entry: { file: "src/index.ts", kind: "package-main", declaredIn: "package.json" },
      chain: ["src/index.ts", "src/app.tsx", "src/monitoring/setup.ts", "src/monitoring/acme.ts"],
      reason: null,
    });
    expect(t.reach("src/required.cjs").chain).toEqual(["src/index.ts", "src/app.tsx", "src/lazy.js", "src/required.cjs"]);
  });

  it("an entry file is reached by itself", () => {
    expect(target(tree).reach("src/index.ts")).toMatchObject({ status: "reached", chain: ["src/index.ts"] });
  });

  it("a file imported only from a test folder is not reached, with the reason", () => {
    expect(target(tree).reach("src/test-only.ts")).toEqual({ status: "not-reached", entry: null, chain: [], reason: "not imported from any entry point" });
  });

  it("a commented-out import reaches nothing", () => {
    expect(target(tree).reach("src/unused.ts").status).toBe("not-reached");
  });

  it("a target with no entry point at all: could not tell", () => {
    expect(target({ "src/a.ts": init }).reach("src/a.ts")).toEqual({ status: "unknown", entry: null, chain: [], reason: "no entry point was found in the target" });
  });

  it("follows tsconfig paths and baseUrl", () => {
    const t = target({
      "package.json": pkg({}, { main: "src/index.ts" }),
      "tsconfig.json": `{\n  // comments and trailing commas are allowed\n  "compilerOptions": { "baseUrl": ".", "paths": { "@/*": ["./src/*"], }, },\n}`,
      "src/index.ts": `import "@/lib/acme";\nimport "src/lib/other";\n`,
      "src/lib/acme.ts": init,
      "src/lib/other.ts": init,
    });
    expect(t.reach("src/lib/acme.ts").chain).toEqual(["src/index.ts", "src/lib/acme.ts"]);
    expect(t.reach("src/lib/other.ts").status).toBe("reached");
  });

  it("reads imports in the script blocks of single-file components, and index files by their folder", () => {
    const t = target({
      "package.json": pkg({}, { main: "src/main.js" }),
      "src/main.js": `import App from "./App.vue";\n`,
      "src/App.vue": `<template><div/></template>\n<script setup>\nimport "./plugins/acme";\n</script>\n`,
      "src/plugins/acme/index.ts": init,
    });
    expect(t.reach("src/plugins/acme/index.ts").chain).toEqual(["src/main.js", "src/App.vue", "src/plugins/acme/index.ts"]);
  });

  it("gives the same answer whatever the order of the questions", () => {
    const a = target(tree);
    const first = [a.reach("src/test-only.ts"), a.reach("src/monitoring/acme.ts")];
    const b = target(tree);
    const second = [b.reach("src/monitoring/acme.ts"), b.reach("src/test-only.ts")];
    expect(second.reverse()).toEqual(first);
  });
});
