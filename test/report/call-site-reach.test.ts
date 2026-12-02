// A call-site finding tied to an init in another file shows the call file's own reach, with the
// init's beside it (AJ1 D2): the reader sees how the call's file is loaded, not only the init's.

import { rmSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config/config.ts";
import { createTargetFs } from "../../src/io/target-fs.ts";
import { runScan } from "../../src/pipeline.ts";
import type { Finding } from "../../src/types.ts";
import { tempDir, writeTree, type TreeSpec } from "../harness/tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const deps = { "@sentry/browser": "11.17.0" };
const BASE: TreeSpec = {
  "package.json": JSON.stringify({ name: "app", version: "1.0.0", main: "src/main.js", dependencies: deps }),
  "package-lock.json": JSON.stringify({ name: "app", lockfileVersion: 3, packages: { "": { name: "app", dependencies: deps }, "node_modules/@sentry/browser": { version: "11.17.0" } } }),
};

function findings(spec: TreeSpec): readonly Finding[] {
  const root = tempDir("call-site-reach");
  dirs.push(root);
  writeTree(root, { ...BASE, ...spec });
  return runScan({ target: root, config: loadConfig(createTargetFs(root), null), experimental: false }).findings;
}

const reach = (r: Finding["reachability"] | undefined) => (r === undefined ? null : `${r.status} ${r.entry?.file ?? "-"} [${r.chain.join(", ")}]`);

describe("a call site tied to an init in another file", () => {
  it("shows the call file's chain as its reach and the init's chain beside it", () => {
    const fs = findings({
      "src/main.js": ['import * as Sentry from "@sentry/browser";', 'import { signIn } from "./account/session.js";', 'Sentry.init({ dsn: "https://public@o1.ingest.example.io/1" });', "signIn(globalThis.user);", ""].join("\n"),
      "src/account/session.js": ['import * as Sentry from "@sentry/browser";', "export function signIn(user) {", "  Sentry.setUser({ id: user.id, email: user.email });", "}", ""].join("\n"),
    });
    const id002 = fs.find((f) => f.ruleId === "ID-002" && f.location.file === "src/account/session.js");
    expect(id002?.certainty).toBe("code");
    expect(reach(id002?.reachability)).toBe("reached src/main.js [src/main.js, src/account/session.js]");
    expect(reach(id002?.initReachability)).toBe("reached src/main.js [src/main.js]");
  });

  it("a call in the init's own file carries one reach (no second copy)", () => {
    const fs = findings({
      "src/main.js": ['import * as Sentry from "@sentry/browser";', 'Sentry.init({ dsn: "https://public@o1.ingest.example.io/1" });', "Sentry.setUser({ id: globalThis.user.id, email: globalThis.user.email });", ""].join("\n"),
    });
    const id002 = fs.find((f) => f.ruleId === "ID-002");
    expect(reach(id002?.reachability)).toBe("reached src/main.js [src/main.js]");
    expect(id002 !== undefined && "initReachability" in id002).toBe(false);
  });
});
