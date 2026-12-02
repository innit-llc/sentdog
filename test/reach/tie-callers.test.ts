// The tie by side: an init inside a function belongs to the sides of the files that use that
// function, never to files that merely import its module; an init at its module's top level is on
// every side that loads the module; a framework init file of a side keeps priority over an init
// inside a function for that side. Property: over where the init is written, which files call it (a
// server init file, a client component, a client component through a wrapper module), which files
// only import a constant (from the init's module or from the wrapper), and whether a client init
// file exists, a client component's call and a server component's call tie to exactly the init this
// rule names, or to none.

import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { defaultConfig } from "../../src/config/config.ts";
import { runInventory } from "../../src/pipeline.ts";
import { tempDir, writeTree } from "../harness/tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const DEPS = { "@sentry/nextjs": "10.30.0", next: "15.3.0" };
const LOCK = { name: "app", lockfileVersion: 3, packages: { "": { name: "app", dependencies: DEPS }, "node_modules/@sentry/nextjs": { version: "10.30.0" }, "node_modules/next": { version: "15.3.0" } } };
const DSN = "https://public@o1.ingest.example.io/1";
const INIT = `Sentry.init({ dsn: "${DSN}" });`;

type Placement = "top" | "iife" | "function" | "arrow" | "method";
type Wrapped = "absent" | "tag-only" | "called";
interface Shape {
  placement: Placement;
  serverCaller: boolean;
  clientCaller: boolean;
  wrapped: Wrapped;
  constClient: boolean;
  constServer: boolean;
  clientInit: boolean;
}

/** The init module: the init written per placement, a constant, and the name callers call. */
function monitoring(p: Placement): { text: string; call: string } {
  const head = `import * as Sentry from "@sentry/nextjs";\n\nexport const RELEASE = "r1";\n\n`;
  switch (p) {
    case "top":
      return { text: `${head}${INIT}\n\nexport function startMonitoring() {}\n`, call: "startMonitoring()" };
    case "iife":
      return { text: `${head}(() => {\n  ${INIT}\n})();\n\nexport function startMonitoring() {}\n`, call: "startMonitoring()" };
    case "function":
      return { text: `${head}export function startMonitoring() {\n  ${INIT}\n}\n`, call: "startMonitoring()" };
    case "arrow":
      return { text: `${head}export const startMonitoring = () => {\n  ${INIT}\n};\n`, call: "startMonitoring()" };
    case "method":
      return { text: `${head}export class Monitoring {\n  static start() {\n    ${INIT}\n  }\n}\n`, call: "Monitoring.start()" };
  }
}

function tree(s: Shape): Record<string, string> {
  const m = monitoring(s.placement);
  const name = m.call.split(/[.(]/)[0] as string;
  const files: Record<string, string> = {
    "package.json": JSON.stringify({ name: "app", version: "1.0.0", dependencies: DEPS }),
    "package-lock.json": JSON.stringify(LOCK),
    "lib/monitoring.ts": m.text,
    "components/account.tsx": `"use client";\nimport * as Sentry from "@sentry/nextjs";\nimport { useEffect } from "react";\nexport function Account() {\n  useEffect(() => {\n    Sentry.setUser({ id: "a1" });\n  }, []);\n  return null;\n}\n`,
  };
  const rendered = ["Account"];
  const imports = [`import { Account } from "../components/account";`];
  const component = (file: string, comp: string, importLine: string, body: string): void => {
    files[file] = `"use client";\nimport { useEffect } from "react";\n${importLine}\nexport function ${comp}() {\n  ${body}\n  return null;\n}\n`;
    rendered.push(comp);
    imports.push(`import { ${comp} } from "../${file.replace(/\.tsx$/, "")}";`);
  };
  if (s.serverCaller) files["instrumentation.ts"] = `import { ${name} } from "./lib/monitoring";\n\nexport async function register() {\n  ${m.call};\n}\n`;
  if (s.clientCaller) component("components/boot.tsx", "Boot", `import { ${name} } from "../lib/monitoring";`, `useEffect(() => {\n    ${m.call};\n  }, []);`);
  if (s.wrapped !== "absent") {
    files["lib/client-boot.ts"] = `import { ${name} } from "./monitoring";\n\nexport const WRAP_TAG = "w1";\n\nexport function bootClient() {\n  ${m.call};\n}\n`;
    if (s.wrapped === "called") component("components/boot-wrapped.tsx", "BootWrapped", `import { bootClient } from "../lib/client-boot";`, `useEffect(() => {\n    bootClient();\n  }, []);`);
    else component("components/wrap-badge.tsx", "WrapBadge", `import { WRAP_TAG } from "../lib/client-boot";`, `useEffect(() => {\n    document.title = WRAP_TAG;\n  }, []);`);
  }
  if (s.constClient) component("components/badge.tsx", "Badge", `import { RELEASE } from "../lib/monitoring";`, `useEffect(() => {\n    document.title = RELEASE;\n  }, []);`);
  files["app/page.tsx"] = `import * as Sentry from "@sentry/nextjs";\n${s.constServer ? `import { RELEASE } from "../lib/monitoring";\n` : ""}export default function Home() {\n  Sentry.setUser({ id: "s1" });\n  return <main>${s.constServer ? "{RELEASE}" : "Home"}</main>;\n}\n`;
  files["app/layout.tsx"] = `import type { ReactNode } from "react";\n${imports.join("\n")}\nexport default function RootLayout({ children }: { children: ReactNode }) {\n  return (\n    <html lang="en">\n      <body>\n        ${rendered.map((c) => `<${c} />`).join("\n        ")}\n        {children}\n      </body>\n    </html>\n  );\n}\n`;
  if (s.clientInit) files["instrumentation-client.ts"] = `import * as Sentry from "@sentry/nextjs";\n\nSentry.init({ dsn: "${DSN}" });\n`;
  return files;
}

/** The rule: where the init in lib/monitoring.ts runs, then which init each call ties to. */
function expected(s: Shape): { client: string | null; server: string | null } {
  const held = s.placement === "function" || s.placement === "arrow" || s.placement === "method";
  const libClient = held ? s.clientCaller || s.wrapped === "called" : s.clientCaller || s.wrapped !== "absent" || s.constClient;
  const libServer = held ? s.serverCaller : s.serverCaller || s.constServer;
  const client = [...(s.clientInit ? ["instrumentation-client.ts"] : []), ...(libClient && !(held && s.clientInit) ? ["lib/monitoring.ts"] : [])];
  const server = libServer ? ["lib/monitoring.ts"] : [];
  return { client: client.length === 1 ? (client[0] as string) : null, server: server.length === 1 ? (server[0] as string) : null };
}

function tied(files: Record<string, string>): { client: string | null; server: string | null } {
  const root = tempDir("tie-callers");
  dirs.push(root);
  writeTree(root, files);
  const run = runInventory({ target: root, config: defaultConfig(), experimental: false });
  const of = (file: string): string | null => {
    const calls = run.callSites("sentry", ["setUser"]).filter((c) => c.location.file === file);
    if (calls.length !== 1) return `${calls.length} calls`;
    const id = (calls[0] as (typeof calls)[number]).initId;
    return id === null ? null : (run.report.inits.find((i) => i.site.id === id)?.site.location.file ?? "?");
  };
  return { client: of("components/account.tsx"), server: of("app/page.tsx") };
}

function shapes(): Shape[] {
  const out: Shape[] = [];
  const bools = [false, true];
  const wrapped: Wrapped[] = ["absent", "tag-only", "called"];
  for (const placement of ["top", "function", "iife", "arrow", "method"] as Placement[]) {
    const full = placement === "top" || placement === "function";
    for (const serverCaller of bools)
      for (const clientCaller of bools)
        for (const w of wrapped)
          for (const constClient of bools)
            for (const constServer of bools)
              for (const clientInit of bools) {
                if (!full && (clientInit || constClient !== constServer)) continue;
                out.push({ placement, serverCaller, clientCaller, wrapped: w, constClient, constServer, clientInit });
              }
  }
  return out;
}

describe("an init inside a function runs where the function is used (property)", () => {
  it("every shape ties the client and the server call to the init the rule names", () => {
    const cases = shapes();
    expect(cases.length).toBe(264);
    const wrong: string[] = [];
    for (const s of cases) {
      const want = expected(s);
      const got = tied(tree(s));
      if (got.client !== want.client || got.server !== want.server) wrong.push(`${JSON.stringify(s)}: want ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
    }
    expect(wrong).toEqual([]);
  }, 300_000);

  it("a constant import never ties; the client init file wins over an init inside a function; the server-side mirror", () => {
    const base: Shape = { placement: "function", serverCaller: true, clientCaller: false, wrapped: "absent", constClient: true, constServer: false, clientInit: false };
    expect(tied(tree(base))).toEqual({ client: null, server: "lib/monitoring.ts" });
    expect(tied(tree({ ...base, clientInit: true }))).toEqual({ client: "instrumentation-client.ts", server: "lib/monitoring.ts" });
    // Called only on the client, its module imported by the server side for a constant: no server tie.
    expect(tied(tree({ ...base, serverCaller: false, clientCaller: true, constClient: false, constServer: true }))).toEqual({ client: "lib/monitoring.ts", server: null });
  });
});
