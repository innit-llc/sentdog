// A finding at a call tied to no init names the SDK it is about (DG1 class PK): the package the
// call resolves to, with its version from the nearest manifest and lockfile, not "no package".

import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { defaultConfig } from "../../src/config/config.ts";
import { runScan } from "../../src/pipeline.ts";
import { tempDir, writeTree } from "../harness/tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function sdks(main: string, lock = true) {
  const root = tempDir("untied-package");
  dirs.push(root);
  const deps = { "posthog-node": "5.28.1" };
  writeTree(root, {
    "package.json": JSON.stringify({ name: "app", version: "1.0.0", main: "src/main.ts", dependencies: deps }),
    ...(lock ? { "package-lock.json": JSON.stringify({ name: "app", lockfileVersion: 3, packages: { "": { name: "app", dependencies: deps }, "node_modules/posthog-node": { version: "5.28.1" } } }) } : {}),
    "src/main.ts": main,
  });
  return runScan({ target: root, config: defaultConfig(), experimental: false }).findings.map((f) => `${f.ruleId} ${f.certainty} ${f.sdk.package} ${f.sdk.version} ${f.sdk.versionSource?.kind ?? "none"}`);
}

const TYPED = ['import type { PostHog } from "posthog-node";', "export function track(client: PostHog, email: string) {", '  client.capture({ distinctId: email, event: "signed_up" });', "}", ""].join("\n");

describe("an untied call's finding names its package", () => {
  it("a call on a parameter typed with the SDK's type: the type's package and the lockfile's version", () => {
    const got = sdks(TYPED);
    expect(got.length).toBeGreaterThan(0);
    for (const f of got) expect(f).toMatch(/^ID-00\d unresolved posthog-node 5\.28\.1 (?!none)/);
  });

  it("without a lockfile the package is still named", () => {
    for (const f of sdks(TYPED, false)) expect(f).toMatch(/ posthog-node /);
  });
});
