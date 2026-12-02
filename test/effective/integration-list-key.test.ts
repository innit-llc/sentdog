// The list an init's recorder absence is read from: its shape's `integrationsAt` (Grafana Faro
// lists its plug-ins under `instrumentations`), else Sentry's `integrations`. Closed world: a list the
// scan reads element by element and that names no recorder proves it absent; an element it cannot
// recognise leaves recording undecided, and is named.

import { rmSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { defaultConfig } from "../../src/config/config.ts";
import { runInventory } from "../../src/pipeline.ts";
import { tempDir, writeTree } from "../harness/tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const DEPS = { "@grafana/faro-web-sdk": "2.15.0", "@grafana/faro-instrumentation-replay": "2.15.0" };
const lock = JSON.stringify({ name: "app", lockfileVersion: 3, packages: { "": { name: "app", dependencies: DEPS }, ...Object.fromEntries(Object.entries(DEPS).map(([n, v]) => [`node_modules/${n}`, { version: v }])) } });

function replayOf(list: string): { replay: string; texts: string[] } {
  const root = tempDir("integration-list-key");
  dirs.push(root);
  writeTree(root, {
    "package.json": JSON.stringify({ name: "app", version: "1.0.0", main: "src/obs.ts", dependencies: DEPS }),
    "package-lock.json": lock,
    "src/plugins.ts": `export function extraPlugins(): unknown[] {\n  return (globalThis as { plugins?: unknown[] }).plugins ?? [];\n}\n`,
    "src/obs.ts": `import { initializeFaro } from "@grafana/faro-web-sdk";\nimport { extraPlugins } from "./plugins";\n\ninitializeFaro({ url: "https://collector.example.com/collect", instrumentations: ${list} });\nexport { extraPlugins };\n`,
  });
  const init = runInventory({ target: root, config: defaultConfig(), experimental: false }).report.inits.find((i) => i.site.vendor === "grafana-faro");
  if (init === undefined) throw new Error("no Faro init");
  return { replay: init.enablement.replay, texts: init.enablement.provenance.flatMap((p) => (p.kind === "unresolved" ? [p.text] : [])) };
}

describe("the integration list of an init with its own list key (Faro instrumentations)", () => {
  it("leaves recording undecided when an element of the list is not recognised, and names it", () => {
    const r = replayOf("[...extraPlugins()]");
    expect(r.replay).toBe("unknown");
    expect(r.texts.join(" ")).toContain("extraPlugins");
  });

  it("proves the recorder absent from a list read element by element", () => {
    expect(replayOf("[]").replay).toBe("impossible");
  });
});
