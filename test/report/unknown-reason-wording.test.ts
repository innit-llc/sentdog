// Wording: SH-001 names a left side it cannot shorten as an expression, never as an environment
// variable; the reason an SDK's state is unknown names the row of the off switch nearest to the init's
// version, and a switch that only stops recording is never given as why the SDK's own state is open.

import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { defaultConfig } from "../../src/config/config.ts";
import { runScan } from "../../src/pipeline.ts";
import { tempDir, writeTree } from "../harness/tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function scan(pkg: string, version: string, script: string): ReturnType<typeof runScan>["findings"] {
  const root = tempDir("recheck-wording");
  dirs.push(root);
  const deps = { [pkg]: version };
  writeTree(root, {
    "package.json": JSON.stringify({ name: "app", version: "1.0.0", dependencies: deps }),
    "package-lock.json": JSON.stringify({ name: "app", version: "1.0.0", lockfileVersion: 3, packages: { "": { name: "app", dependencies: deps }, [`node_modules/${pkg}`]: { version } } }),
    "index.html": `<!doctype html>\n<html><body><script type="module">\n${script}\n</script></body></html>\n`,
  });
  return runScan({ target: root, config: defaultConfig(), experimental: false }).findings;
}

const KEY = "phc_abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG";
const texts = (fs: ReturnType<typeof scan>): string[] => fs.flatMap((f) => [...f.message.facts, ...f.message.inferences.map((i) => i.text)]);

describe("SH-001 names the left side of the fallback", () => {
  it("an awaited call by its callee; another expression as the expression before the operator", () => {
    const awaited = scan("posthog-js", "1.200.0", `import posthog from "posthog-js";\nconst key = (await fetch("/k").then((r) => r.text())) || "${KEY}";\nposthog.init(key, { api_host: "https://us.i.posthog.com" });`);
    const ternary = scan("posthog-js", "1.200.0", `import posthog from "posthog-js";\nconst key = (window.a ? window.b : window.c) ?? "${KEY}";\nposthog.init(key, { api_host: "https://us.i.posthog.com" });`);
    const a = texts(awaited.filter((f) => f.ruleId === "SH-001"));
    const t = texts(ternary.filter((f) => f.ruleId === "SH-001"));
    expect(a.some((x) => x.includes("is used when await fetch(...).then(...) gives no value"))).toBe(true);
    expect(t.some((x) => x.includes(`is used when the expression before "??" gives no value`))).toBe(true);
    expect([...a, ...t].some((x) => x.includes("environment variable"))).toBe(false);
  });
});

describe("why an SDK's state is unknown", () => {
  it("on a newer major, the off switch's newest row is named, not the first row listed", () => {
    const fs = scan("@sentry/browser", "12.0.0", `import * as Sentry from "@sentry/browser";\nSentry.init({ dsn: "https://public@o1.ingest.example.io/1", enabled: false });\nSentry.setUser({ email: "a@example.com" });`);
    const why = texts(fs).filter((x) => x.startsWith("Could not tell whether the SDK runs"));
    expect(why.length).toBeGreaterThan(0);
    for (const w of why) expect(w).not.toContain("<8.0.0");
  });

  it("a switch that only stops recording is not the reason the SDK's own state is open", () => {
    const fs = scan("posthog-js", "2.0.0", `import posthog from "posthog-js";\nposthog.init("${KEY}", { api_host: "https://us.i.posthog.com", disable_session_recording: true, opt_out_capturing_by_default: true });\nposthog.identify("u1", { email: "a@example.com" });`);
    const why = texts(fs).filter((x) => x.startsWith("Could not tell whether the SDK runs"));
    expect(why.length).toBeGreaterThan(0);
    for (const w of why) expect(w).not.toContain("disable_session_recording");
  });
});
