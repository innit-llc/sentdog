// Files in a language with no parser here are listed in filesNotRead with a reason when they
// mention an SDK; so are markup blocks in a language that is not parsed. Group (a) supplies the
// kind, the prefilter keeps the file, and the reader lists it; the end-to-end check runs once the
// pipeline's other stages exist.

import { describe, expect, it } from "vitest";
import { defaultConfig } from "../../src/config/config.ts";
import { extractMarkup } from "../../src/extract/extract.ts";
import { createTargetFs, nodeFs } from "../../src/io/target-fs.ts";
import { runInventory } from "../../src/pipeline.ts";
import { prefilter } from "../../src/walk/prefilter.ts";
import { classifyFile, walkTarget } from "../../src/walk/walk.ts";
import { orSkipStub } from "../harness/run-bundle.ts";
import { tempDir, writeTree } from "../harness/tree.ts";

describe("unsupported languages", () => {
  it("ReScript, Elm, Pug and other languages are classified as unsupported source", () => {
    for (const p of ["src/Analytics.res", "src/Main.elm", "views/layout.pug", "app/monitoring.py", "lib/app.ex"]) {
      expect(classifyFile(p)).toBe("unsupported-source");
    }
  });

  it("the prefilter keeps one that mentions an SDK, and only that one", () => {
    const root = tempDir("unsupported");
    writeTree(root, { "src/Analytics.res": "let init = () => Posthog.init(key)\n", "src/Util.res": "let id = x => x\n" });
    const fs = createTargetFs(root);
    const walk = walkTarget(fs.root, nodeFs, { include: [], exclude: [] });
    expect(prefilter(walk.files, fs, { strings: ["posthog"] }).kept).toEqual(["src/Analytics.res"]);
  });

  it("a markup block in a language that is not parsed is listed with the reason", () => {
    const vue = extractMarkup("A.vue", "vue", '<template lang="pug">div.ph-no-capture</template>\n<script lang="coffee">x = 1</script>\n');
    expect(vue.problems.map((p) => [p.reason, p.detail, p.line])).toEqual([
      ["unsupported-language", 'a <template lang="pug"> block is not read', 1],
      ["unsupported-language", 'a <script lang="coffee"> block is not parsed', 2],
    ]);
  });

  it("end to end: inventory lists the file in filesNotRead", (ctx) => {
    const root = tempDir("unsupported-e2e");
    writeTree(root, {
      "package.json": '{ "name": "x", "dependencies": { "@sentry/browser": "^10.0.0" } }',
      "src/Monitoring.res": 'let init = () => Sentry.init({"dsn": "x"})\n',
      "src/broken.ts": 'import * as Sentry from "@sentry/browser";\nconst broken = ;\n',
    });
    const run = orSkipStub(ctx, () => runInventory({ target: root, config: defaultConfig(), experimental: false }));
    const listed = run.report.filesNotRead.map((f) => [f.file, f.reason]);
    expect(listed).toContainEqual(["src/Monitoring.res", "unsupported-language"]);
    expect(listed).toContainEqual(["src/broken.ts", "syntax-error"]);
  });
});
