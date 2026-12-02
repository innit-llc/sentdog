// An identity call on a function parameter whose written type is imported from one of the vendor's
// packages is a call site of that vendor, marked "SDK import not traced" and tied to no init (a
// type annotation is not a runtime fact, so never above "unresolved").

import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { defaultConfig } from "../../src/config/config.ts";
import { runInventory } from "../../src/pipeline.ts";
import { tempDir, writeTree } from "../harness/tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const PH = { "posthog-js": "1.300.0" };
const INIT = 'import posthog from "posthog-js";\nimport "./identity";\nposthog.init("phc_k", { api_host: "https://eu.i.posthog.com" });\n';

function sites(identity: string) {
  const root = tempDir("typed-param");
  dirs.push(root);
  writeTree(root, {
    "package.json": JSON.stringify({ name: "app", version: "1.0.0", main: "src/main.ts", dependencies: PH }),
    "package-lock.json": JSON.stringify({ name: "app", lockfileVersion: 3, packages: { "": { name: "app", dependencies: PH }, "node_modules/posthog-js": { version: "1.300.0" } } }),
    "src/main.ts": INIT,
    "src/identity.ts": identity,
  });
  const r = runInventory({ target: root, config: defaultConfig(), experimental: false });
  return r.callSites("posthog", ["identify"]).map((s) => `${s.location.file}:${s.location.startLine} ${s.initId ?? "untied"} ${s.untracedImport ?? "traced"}`);
}

describe("A12: an SDK call on a parameter typed with the SDK's type", () => {
  it("a type-only import gives an untraced, untied call site", () => {
    const got = sites(['import type { PostHog } from "posthog-js";', "export function signIn(client: PostHog, email: string) {", "  client.identify(email, { email });", "}", ""].join("\n"));
    expect(got).toEqual(["src/identity.ts:3 untied posthog-js"]);
  });

  it("an inline type import specifier and a namespace-qualified type alike", () => {
    expect(sites(['import { type PostHog } from "posthog-js";', "export const signIn = (client: PostHog) => client.identify('u');", ""].join("\n"))).toEqual(["src/identity.ts:2 untied posthog-js"]);
    expect(sites(['import type * as ph from "posthog-js";', "export const signIn = (client: ph.PostHog) => client.identify('u');", ""].join("\n"))).toEqual(["src/identity.ts:2 untied posthog-js"]);
  });

  it("a type imported in place (`client: import(\"posthog-js\").PostHog`) alike", () => {
    expect(sites(['export const signIn = (client: import("posthog-js").PostHog) => client.identify("u");', ""].join("\n"))).toEqual(["src/identity.ts:1 untied posthog-js"]);
    expect(sites(['export const signIn = (client: import("other-analytics").PostHog) => client.identify("u");', ""].join("\n"))).toEqual([]);
    expect(sites(['export const signIn = (client: import("./local").PostHog) => client.identify("u");', ""].join("\n"))).toEqual([]);
  });

  it("a parameter typed with a type from another package, a local type or no type is not a call site", () => {
    expect(sites(['import type { Client } from "other-analytics";', "export const signIn = (client: Client) => client.identify('u');", ""].join("\n"))).toEqual([]);
    expect(sites(["interface PostHog { identify(id: string): void }", "export const signIn = (client: PostHog) => client.identify('u');", ""].join("\n"))).toEqual([]);
    expect(sites(["export const signIn = (client: any) => client.identify('u');", ""].join("\n"))).toEqual([]);
  });
});
