// A recorder that loads only with a config key (`InitShapeMatch.recorderOnlyWithConfigKeys`):
// Rollbar's snippet loads its replay bundle only when `_rollbarConfig` has a `replay` key, or loads the
// URL under `rollbarJsUrl`. Closed world: a config that provably has neither, with no file that may
// run with the init naming one, loads no recorder, so recording is impossible and the replay concerns
// have no option for the site (no replay finding), as for an init that takes no replay integration.
// A spread, a later write or an Object.assign keeps it open (the replay rules stay, lowered).

import { rmSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { defaultConfig } from "../../src/config/config.ts";
import { loadKnowledgeBase } from "../../src/kb/load.ts";
import { validateKbVendor } from "../../src/kb/schema.ts";
import { runInventory } from "../../src/pipeline.ts";
import { tempDir, writeTree } from "../harness/tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const DEPS = { rollbar: "4.2.1" };
const lock = JSON.stringify({ name: "app", lockfileVersion: 3, packages: { "": { name: "app", dependencies: DEPS }, "node_modules/rollbar": { version: "4.2.1" } } });

function snippetInit(script: string, extra: Record<string, string> = {}) {
  const root = tempDir("recorder-config-key");
  dirs.push(root);
  writeTree(root, {
    "package.json": JSON.stringify({ name: "app", version: "1.0.0", dependencies: DEPS }),
    "package-lock.json": lock,
    "index.html": `<!doctype html>\n<html>\n  <body>\n    <script>\n${script}\n    </script>\n  </body>\n</html>\n`,
    ...extra,
  });
  const init = runInventory({ target: root, config: defaultConfig(), experimental: false }).report.inits.find((i) => i.site.vendor === "rollbar");
  if (init === undefined) throw new Error("no Rollbar init");
  const replayOptions = init.effective.filter((e) => e.concern.startsWith("replay.")).flatMap((e) => e.options);
  return { replay: init.enablement.replay, provenance: init.enablement.provenance, replayOptions };
}

const TOKEN = 'accessToken: "post_client_item_token"';

describe("a recorder that loads only with a config key (Rollbar's snippet)", () => {
  it("is not loaded for a config with neither key: recording impossible, no replay option, the keys named", () => {
    const r = snippetInit(`var _rollbarConfig = { ${TOKEN}, captureUncaught: true };`);
    expect(r.replay).toBe("impossible");
    expect(r.replayOptions).toEqual([]);
    expect(r.provenance).toEqual([expect.objectContaining({ kind: "code", optionId: "replay, rollbarJsUrl", absent: true })]);
  });

  it("is loaded for a config with a replay key: the replay options are read", () => {
    const r = snippetInit(`var _rollbarConfig = { ${TOKEN}, replay: { enabled: true } };`);
    expect(r.replay).toBe("possible");
    expect(r.replayOptions).toContain("rollbar.replay.maskTextSelector");
  });

  it("stays open for a URL of the config's own (rollbarJsUrl), a spread, a later write and an Object.assign", () => {
    const open = [
      `var _rollbarConfig = { ${TOKEN}, rollbarJsUrl: "https://cdn.example.test/tracker.js" };`,
      `var _rollbarConfig = { ${TOKEN}, ...window.trackerExtras };`,
      `var _rollbarConfig = { ${TOKEN} };\n_rollbarConfig.replay = { enabled: true };`,
      `var _rollbarConfig = { ${TOKEN} };\nObject.assign(_rollbarConfig, { replay: { enabled: true } });`,
    ];
    for (const script of open) {
      const r = snippetInit(script);
      expect(r.replayOptions, script).toContain("rollbar.replay.maskTextSelector");
      expect(r.provenance.some((p) => p.kind === "code" && p.absent === true && p.optionId === "replay, rollbarJsUrl"), script).toBe(false);
    }
  });

  it("is checked by the schema: a non-empty list of non-empty keys, on call, new and assign shapes", () => {
    const base = loadKnowledgeBase().vendors.find((x) => x.vendor === "rollbar");
    if (base === undefined) throw new Error("rollbar");
    const withKeys = (shapeId: string, keys: unknown) => {
      const copy = JSON.parse(JSON.stringify(base)) as { initShapes: { id: string; match?: Record<string, unknown> }[] };
      const s = copy.initShapes.find((x) => x.id === shapeId);
      if (s?.match === undefined) throw new Error(shapeId);
      s.match["recorderOnlyWithConfigKeys"] = keys;
      return validateKbVendor(copy).filter((e) => e.pointer.includes("recorderOnlyWithConfigKeys"));
    };
    expect(withKeys("rollbar-snippet", ["replay"])).toEqual([]);
    expect(withKeys("rollbar-replay", ["replay"])).toEqual([]);
    expect(withKeys("rollbar-snippet", []).length).toBe(1);
    expect(withKeys("rollbar-snippet", [""]).length).toBe(1);
    expect(withKeys("rollbar-snippet", "replay").length).toBeGreaterThan(0);
  });
});
