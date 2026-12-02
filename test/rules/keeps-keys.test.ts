// A data call whose SDK keeps only some keys of its argument (KbDataCall.keepsKeys): Elastic's
// setUserContext keeps id, username and email and drops the rest, so a dropped key sends nothing and
// is never reported; a kept one is. Vendor-free: the rule core filters the read value, the rules
// (ID-002 here) are unchanged.

import { rmSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { defaultConfig } from "../../src/config/config.ts";
import { loadKnowledgeBase } from "../../src/kb/load.ts";
import { validateKbVendor } from "../../src/kb/schema.ts";
import { runScan } from "../../src/pipeline.ts";
import { tempDir, writeTree } from "../harness/tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const DEPS = { "@elastic/apm-rum": "5.17.5" };
const lock = JSON.stringify({ name: "app", lockfileVersion: 3, packages: { "": { name: "app", dependencies: DEPS }, "node_modules/@elastic/apm-rum": { version: "5.17.5" } } });

function id002(user: string): string[] {
  const root = tempDir("keeps-keys");
  dirs.push(root);
  writeTree(root, {
    "package.json": JSON.stringify({ name: "app", version: "1.0.0", main: "src/apm.ts", dependencies: DEPS }),
    "package-lock.json": lock,
    "src/apm.ts": `import { init } from "@elastic/apm-rum";\nconst apm = init({ serviceName: "shop" });\nexport function signedIn(u: { id: string; fullName: string; mail: string }) {\n  apm.setUserContext(${user});\n}\n`,
  });
  return runScan({ target: root, config: defaultConfig(), experimental: false }).findings.filter((f) => f.ruleId === "ID-002").map((f) => `${f.certainty} ${f.location.startLine}`);
}

describe("a data call that keeps only some keys (Elastic setUserContext)", () => {
  it("reports a kept key and never a dropped one, in written keys and conditional spreads", () => {
    expect(id002("{ id: u.id, email: u.mail }")).toEqual(["code 4"]);
    expect(id002("{ id: u.id, name: u.fullName }")).toEqual([]);
    expect(id002("{ id: u.id, ...(u.fullName ? { name: u.fullName } : {}) }")).toEqual([]);
  });

  it("reads every key when the knowledge base names none (the dropped key is then reported)", () => {
    const call = loadKnowledgeBase().vendors.find((v) => v.vendor === "elastic-apm-rum")?.dataCalls?.find((c) => c.method === "setUserContext");
    if (call?.keepsKeys === undefined) throw new Error("setUserContext keepsKeys");
    const kept = call.keepsKeys;
    try {
      delete call.keepsKeys;
      expect(id002("{ id: u.id, name: u.fullName }")).toEqual(["code 4"]);
    } finally {
      call.keepsKeys = kept;
    }
  });

  it("is checked by the schema: a non-empty list", () => {
    const base = loadKnowledgeBase().vendors.find((x) => x.vendor === "elastic-apm-rum");
    const withKeys = (keys: unknown) => {
      const copy = JSON.parse(JSON.stringify(base)) as { dataCalls: Record<string, unknown>[] };
      (copy.dataCalls[0] as Record<string, unknown>)["keepsKeys"] = keys;
      return validateKbVendor(copy).filter((e) => e.pointer.includes("keepsKeys"));
    };
    expect(withKeys(["id"])).toEqual([]);
    expect(withKeys([]).length).toBe(1);
    expect(withKeys("id").length).toBeGreaterThan(0);
  });
});
