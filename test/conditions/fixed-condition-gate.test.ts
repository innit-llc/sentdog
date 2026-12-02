// An init under a condition the code itself fixes so that the init never runs (a constant read by
// the resolver) is a gate like a literal off switch: every finding is kept, capped at "unresolved",
// with the test's line and the constant's line as the gate's evidence. An environment value, a name
// assigned again or anything unknown never folds. Synthetic trees only.

import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { defaultConfig } from "../../src/config/config.ts";
import { runScan } from "../../src/pipeline.ts";
import type { Finding } from "../../src/types.ts";
import { tempDir, writeTree, type TreeSpec } from "../harness/tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const SB = { "@sentry/browser": "10.51.0" };
const DSN = "https://public@o1.ingest.example.io/1";
const INIT = `Sentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 0.5, integrations: [Sentry.replayIntegration({ maskAllText: false })] })`;

function scan(main: string, extra: TreeSpec = {}): readonly Finding[] {
  const root = tempDir("fixedcond");
  dirs.push(root);
  writeTree(root, {
    "package.json": JSON.stringify({ name: "app", version: "1.0.0", main: "src/main.js", dependencies: SB }),
    "package-lock.json": JSON.stringify({ name: "app", lockfileVersion: 3, packages: { "": { name: "app", dependencies: SB }, "node_modules/@sentry/browser": { version: "10.51.0" } } }),
    "src/main.js": `import * as Sentry from "@sentry/browser";\n${main}\n`,
    ...extra,
  });
  return runScan({ target: root, config: defaultConfig(), experimental: false }).findings;
}

const one = (fs: readonly Finding[]): string => fs.map((f) => `${f.ruleId} ${f.certainty} ${f.gate?.state ?? "no-gate"}`).join(" | ");
const evidenceLines = (f: Finding | undefined): string[] =>
  (f?.gate?.evidence ?? []).flatMap((p) => (p.kind === "code" ? [`${p.location.file}:${p.location.startLine}`] : [])).sort();

describe("A2: a condition fixed in code that skips the init is a gate", () => {
  it("a same-file constant negated with && (the test and the constant are the evidence)", () => {
    const found = scan(["const MONITORING_OFF = true;", `if (!MONITORING_OFF && window.location.protocol === "https:") {`, `  ${INIT};`, "}"].join("\n"));
    expect(one(found)).toBe("SR-001 unresolved sdk-appears-off");
    expect(evidenceLines(found[0])).toEqual(["src/main.js:2", "src/main.js:3"]);
    expect(found[0]?.conditions.map((c) => c.kind)).toEqual(["if"]);
  });

  it("an imported constant, an else branch, a ternary and an early exit", () => {
    const flags = { "src/flags.js": "export const MONITORING_ON = false;\n" };
    expect(one(scan(['import { MONITORING_ON } from "./flags.js";', `if (MONITORING_ON) { ${INIT}; }`].join("\n"), flags))).toBe("SR-001 unresolved sdk-appears-off");
    expect(one(scan(["const MONITORING_ON = true;", "if (MONITORING_ON) { console.log('on'); } else {", `  ${INIT};`, "}"].join("\n")))).toBe("SR-001 unresolved sdk-appears-off");
    expect(one(scan(["const MONITORING_ON = 0;", `const client = MONITORING_ON ? ${INIT} : null;`].join("\n")))).toBe("SR-001 unresolved sdk-appears-off");
    expect(one(scan(["const MONITORING_OFF = true;", "function boot() {", "  if (MONITORING_OFF) return;", `  ${INIT};`, "}", "boot();"].join("\n")))).toBe("SR-001 unresolved sdk-appears-off");
  });

  it("a fixed condition that lets the init run is only shown", () => {
    const found = scan(["const MONITORING_ON = true;", `if (MONITORING_ON) {`, `  ${INIT};`, "}"].join("\n"));
    expect(one(found)).toBe("SR-001 code no-gate");
    expect(found[0]?.conditions.map((c) => c.never)).toEqual([undefined]);
  });

  it("environment values, names assigned again and unknown values never fold", () => {
    expect(one(scan([`if (!process.env.MONITORING_OFF) {`, `  ${INIT};`, "}"].join("\n")))).toBe("SR-001 code no-gate");
    expect(one(scan(["let monitoringOff = true;", "monitoringOff = window.flag;", `if (!monitoringOff) {`, `  ${INIT};`, "}"].join("\n")))).toBe("SR-001 code no-gate");
    expect(one(scan([`if (!window.monitoringOff) {`, `  ${INIT};`, "}"].join("\n")))).toBe("SR-001 code no-gate");
  });
});
