// An off switch written as a literal before an unknown spread of its object (`{ dsn: "...",
// enabled: false, ...base }`) is open because the spread may change it: the finding's condition names
// the spread once, never the literals ("only when false"). An expression written in place is still
// its own condition.

import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { defaultConfig } from "../../src/config/config.ts";
import { runScan } from "../../src/pipeline.ts";
import { conditionWording } from "../../src/facts/conditions.ts";
import { tempDir, writeTree } from "../harness/tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const DEPS = { "@sentry/nextjs": "10.30.0", next: "15.3.0" };
const LOCK = { name: "app", lockfileVersion: 3, packages: { "": { name: "app", dependencies: DEPS }, "node_modules/@sentry/nextjs": { version: "10.30.0" }, "node_modules/next": { version: "15.3.0" } } };
const DSN = "https://public@o1.ingest.example.io/1";

function conditions(init: string): string[] {
  const root = tempDir("switch-spread");
  dirs.push(root);
  writeTree(root, {
    "package.json": JSON.stringify({ name: "app", version: "1.0.0", dependencies: DEPS }),
    "package-lock.json": JSON.stringify(LOCK),
    "instrumentation-client.ts": `import * as Sentry from "@sentry/nextjs";\nimport { base } from "./lib/options";\n\n${init}\n`,
    "lib/options.ts": `export const base = JSON.parse(process.env.MONITORING_OPTIONS ?? "{}");\n`,
    "app/layout.tsx": `import type { ReactNode } from "react";\nimport { Reporter } from "../components/reporter";\nexport default function RootLayout({ children }: { children: ReactNode }) {\n  return (\n    <html lang="en">\n      <body>\n        <Reporter />\n        {children}\n      </body>\n    </html>\n  );\n}\n`,
    "components/reporter.tsx": `"use client";\nimport * as Sentry from "@sentry/nextjs";\nimport { useEffect } from "react";\nexport function Reporter() {\n  useEffect(() => {\n    Sentry.setUser({ email: "someone@example.com" });\n  }, []);\n  return null;\n}\n`,
  });
  const report = runScan({ target: root, config: defaultConfig(), experimental: false });
  const f = report.findings.filter((x) => x.ruleId === "ID-002");
  expect(f).toHaveLength(1);
  return (f[0]?.conditions ?? []).map(conditionWording);
}

describe("an off switch before an unknown spread is shown under the spread", () => {
  it("names the spread once for the literals it may change", () => {
    expect(conditions(`Sentry.init({ dsn: "${DSN}", enabled: false, ...base });`)).toEqual(["only when ...base"]);
    expect(conditions(`const dsn = "${DSN}";\nSentry.init({ dsn, enabled: false, ...base });`)).toEqual(["only when ...base"]);
  });

  it("keeps an expression written in place as its own condition", () => {
    expect(conditions(`Sentry.init({ dsn: "${DSN}", enabled: process.env.MONITORING === "on", ...base });`)).toEqual(["only when ...base", 'only in builds or for users where this holds: process.env.MONITORING === "on"']);
  });
});
