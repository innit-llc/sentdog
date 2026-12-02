// `usePostHog()` returns the client of the nearest PostHog provider, or the default instance the
// provider initialises (verified in posthog-js/react, @posthog/react and @posthog/next, which
// re-exports it). A call made on it is a call on the SDK instance: the call-site reader resolves the
// hook's import to the vendor's module, whether its result is kept in a variable or called inline,
// and the call ties to the one init of the project like any other call.

import { rmSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config/config.ts";
import { createTargetFs } from "../../src/io/target-fs.ts";
import { runScan } from "../../src/pipeline.ts";
import { tempDir, writeTree } from "../harness/tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const KEY = "phc_fixtureKey0123456789abcdefghijklmnopqrstuv";

function scan(module: string, provider: string, body: string): string[] {
  const root = tempDir("id-001-use-posthog");
  dirs.push(root);
  const deps: Record<string, string> = { "posthog-js": "1.450.0", react: "19.0.0" };
  if (module !== "posthog-js/react") deps[module] = module === "@posthog/react" ? "1.11.3" : "0.11.1";
  const locked = Object.fromEntries(Object.entries(deps).map(([n, v]) => [`node_modules/${n}`, { version: v }]));
  writeTree(root, {
    "package.json": JSON.stringify({ name: "app", version: "1.0.0", private: true, dependencies: deps }),
    "package-lock.json": JSON.stringify({ name: "app", version: "1.0.0", lockfileVersion: 3, requires: true, packages: { "": { name: "app", version: "1.0.0", dependencies: deps }, ...locked } }),
    "index.html": `<!doctype html>\n<html><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>\n`,
    "src/main.tsx": `import { createRoot } from "react-dom/client";\nimport { ${provider} } from "${module}";\nimport { Profile } from "./Profile";\ncreateRoot(document.getElementById("root")!).render(\n  <${provider} apiKey="${KEY}" options={{ api_host: "https://eu.i.posthog.com" }}>\n    <Profile />\n  </${provider}>,\n);\n`,
    "src/Profile.tsx": `import { usePostHog } from "${module}";\n${body}`,
  });
  const report = runScan({ target: root, config: loadConfig(createTargetFs(root), null), experimental: false });
  return report.findings.filter((f) => f.ruleId === "ID-001").map((f) => `${f.certainty} ${f.location.file}:${f.location.startLine}`);
}

const KEPT = `export function Profile({ user }: { user: { email: string } }) {\n  const posthog = usePostHog();\n  posthog.identify(user.email);\n  return null;\n}\n`;
const INLINE = `export function Profile({ user }: { user: { email: string } }) {\n  usePostHog().identify(user.email);\n  return null;\n}\n`;

describe("usePostHog() as the SDK instance", () => {
  for (const [module, provider] of [
    ["posthog-js/react", "PostHogProvider"],
    ["@posthog/react", "PostHogProvider"],
    ["@posthog/next", "PostHogProvider"],
  ] as const) {
    it(`reads identify on the hook's result kept in a variable (${module})`, () => {
      expect(scan(module, provider, KEPT)).toEqual(["code src/Profile.tsx:4"]);
    });
    it(`reads identify called on the hook's result inline (${module})`, () => {
      expect(scan(module, provider, INLINE)).toEqual(["code src/Profile.tsx:3"]);
    });
  }
});
