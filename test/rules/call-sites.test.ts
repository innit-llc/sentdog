// RuleInput.callSites: a call on a vendor's SDK is tied to its init by the same rules as a later
// call, or to none; a hit tied to none is at most "unresolved".

import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { defaultConfig } from "../../src/config/config.ts";
import { runInventory } from "../../src/pipeline.ts";
import { callSiteHit } from "../../src/rules/core.ts";
import { tempDir, writeTree } from "../harness/tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const PH = { "posthog-js": "1.300.0" };
const INIT = 'import posthog from "posthog-js";\nposthog.init("phc_k", { api_host: "https://eu.i.posthog.com" });\n';

function run(files: Record<string, string>, main = "src/main.js") {
  const root = tempDir("call-sites");
  dirs.push(root);
  writeTree(root, {
    "package.json": JSON.stringify({ name: "app", version: "1.0.0", main, dependencies: PH }),
    "package-lock.json": JSON.stringify({ name: "app", lockfileVersion: 3, packages: { "": { name: "app", dependencies: PH }, "node_modules/posthog-js": { version: "1.300.0" } } }),
    ...files,
  });
  return runInventory({ target: root, config: defaultConfig(), experimental: false });
}

describe("call sites", () => {
  it("same file: tied to the init there; arguments resolved; other methods not listed", () => {
    const r = run({ "src/main.js": `${INIT}posthog.identify(user.email);\nposthog.capture("x");\n` });
    const sites = r.callSites("posthog", ["identify"]);
    expect(sites.map((s) => `${s.method} ${s.location.startLine} ${s.initId}`)).toEqual([`identify 3 ${r.report.inits[0]?.site.id}`]);
    expect(sites[0]?.args[0]?.kind).toBe("unknown");
  });

  it("another file loaded with the init by one entry: tied; a file nothing loads: tied to none", () => {
    const r = run({
      "src/main.js": `${INIT}import "./profile.js";\n`,
      "src/profile.js": 'import posthog from "posthog-js";\nposthog.identify(user.email);\n',
      "src/orphan.js": 'import posthog from "posthog-js";\nposthog.identify(user.email);\n',
    });
    const id = r.report.inits[0]?.site.id;
    expect(r.callSites("posthog", ["identify"]).map((s) => `${s.location.file} ${s.initId}`)).toEqual([`src/orphan.js null`, `src/profile.js ${id}`]);
  });

  it("a hit at a call tied to no init is at most could-not-resolve", () => {
    const r = run({ "src/main.js": INIT, "src/orphan.js": 'import posthog from "posthog-js";\nposthog.identify(user.email);\n' });
    const site = r.callSites("posthog", ["identify"])[0];
    if (site === undefined) throw new Error("no call site");
    const hit = callSiteHit({ id: "ID-001", concern: "identity.userId", severity: "warning" }, site, "code", { facts: [], inferences: [] });
    expect(hit.certainty).toBe("unresolved");
    expect(hit.initId).toBeNull();
  });
});
