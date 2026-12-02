// Preload hooks read from package.json scripts and deployment files (src/facts/preload.ts).

import { describe, expect, it } from "vitest";
import { capPreload, findPreloadSitesIn, preloadFlags, preloadShapes } from "../../src/facts/preload.ts";
import { loadKnowledgeBase } from "../../src/kb/load.ts";
import type { ResolvedInit } from "../../src/types.ts";

const kb = loadKnowledgeBase();
const shapes = preloadShapes(kb);
const hook = (() => {
  const s = shapes.find((p) => p.modules.length > 0);
  if (s === undefined) throw new Error("the knowledge base has no preload shape");
  return s;
})();
const mod = hook.modules[0] as string;

describe("preloadFlags", () => {
  it("reads every flag form", () => {
    for (const text of [`node --import ${mod} a.js`, `node --import=${mod} a.js`, `node --require ${mod} a.js`, `node --require=${mod} a.js`, `node -r ${mod} a.js`]) {
      expect(preloadFlags(text).map((f) => f.module)).toEqual([mod]);
    }
  });

  it("reads the JSON-array form and NODE_OPTIONS values", () => {
    expect(preloadFlags(`CMD ["node", "--import", "${mod}", "server.js"]`).map((f) => [f.flag, f.module])).toEqual([["import", mod]]);
    expect(preloadFlags(`ENV NODE_OPTIONS="--require=${mod}"`).map((f) => [f.flag, f.module])).toEqual([["require", mod]]);
  });

  it("points at the module's own text", () => {
    const text = `node --import=${mod} a.js`;
    const [f] = preloadFlags(text);
    expect(text.slice(f?.at ?? 0, (f?.at ?? 0) + mod.length)).toBe(mod);
  });
});

describe("findPreloadSitesIn", () => {
  it("makes a site at the module in a package.json script, with the script as its condition", () => {
    const text = `{\n  "scripts": {\n    "start": "node --import=${mod} server.js"\n  }\n}\n`;
    const [site] = findPreloadSitesIn("package.json", "package-json", text, shapes);
    expect(site?.location.startLine).toBe(3);
    expect(text.split("\n")[2]?.slice((site?.location.startColumn ?? 1) - 1).startsWith(mod)).toBe(true);
    expect(site?.conditions.map((c) => [c.kind, c.text])).toEqual([["command", 'script "start"']]);
    expect(site?.preload?.unreadable ?? null).toBe(null);
  });

  it("reads Dockerfile and compose lines, skipping comments", () => {
    const docker = `FROM node:22\n# CMD ["node", "--import", "${mod}", "a.js"]\nCMD ["node", "--import", "${mod}", "server.js"]\n`;
    expect(findPreloadSitesIn("Dockerfile", "deploy", docker, shapes).map((s) => s.location.startLine)).toEqual([3]);
    const compose = `services:\n  api:\n    environment:\n      NODE_OPTIONS: "--import=${mod}"\n`;
    expect(findPreloadSitesIn("compose.yaml", "deploy", compose, shapes).map((s) => s.location.startLine)).toEqual([4]);
  });

  it("never reads the app's own file or another module", () => {
    const text = `{ "scripts": { "start": "node --import=./instrument.mjs -r dotenv/config server.js" } }`;
    expect(findPreloadSitesIn("package.json", "package-json", text, shapes)).toEqual([]);
  });

  it("names a flag that cannot load the module", () => {
    const missing = (["import", "require"] as const).find((f) => !hook.flags.includes(f));
    if (missing === undefined) return;
    const text = `{ "scripts": { "start": "node --${missing}=${mod} server.js" } }`;
    expect(findPreloadSitesIn("package.json", "package-json", text, shapes)[0]?.preload?.unreadable).toMatch(/cannot load/);
  });
});

describe("capPreload", () => {
  it("caps every setting at unresolved, says why, and names a version before the module", () => {
    const text = `{ "scripts": { "start": "node --import=${mod} server.js" } }`;
    const site = findPreloadSitesIn("package.json", "package-json", text, shapes)[0];
    if (site === undefined) throw new Error("no site");
    const init: ResolvedInit = {
      site,
      version: { version: "0.0.1", source: { kind: "range-only", file: "package.json", range: "0.0.1" } } as unknown as ResolvedInit["version"],
      key: { vendor: site.vendor } as unknown as ResolvedInit["key"],
      reachability: { status: "not-reached", entry: null, chain: [], reason: "not imported" },
      enablement: {} as ResolvedInit["enablement"],
      destination: {} as ResolvedInit["destination"],
      effective: [{ concern: "llm.content", state: "exposed", decidedBy: { rule: "code-only", winner: "sdk-default" }, certainty: "sdk-default", provenance: [], options: [] }],
    };
    const capped = capPreload(init, kb);
    expect(capped.reachability.status).toBe("reached");
    expect(capped.effective[0]?.certainty).toBe("unresolved");
    const reason = capped.effective[0]?.provenance.map((p) => (p.kind === "unresolved" ? p.reason : "")).join(" ");
    expect(reason).toMatch(/not visible from code/);
    if (hook.since !== null) expect(reason).toMatch(/predates the module/);
  });
});
