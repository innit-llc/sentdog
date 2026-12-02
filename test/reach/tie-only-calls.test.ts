// Only a call runs a function: any other reference to the function holding an init passes it on to
// whatever now holds it, and gives no tie of its own. Property: over where the init is written (a
// function, an arrow, a static method, an object's method, a default export, a wrapper's result),
// which files call it (a server init file, a client component, a client wrapper, the client init
// file at its top level), whether a second init exists (a client init file, a top-level init loaded
// on the client), and whether the client component with the findings also imports something else
// from the init's module, replacing any one call of the init's function by a reference that does not
// call it never raises the certainty of any finding, and never adds one. The client init file is
// loaded on every client page: a reference there may still run the init on every page (an idle
// callback, a load listener), so the init keeps competing with a second one. The extended reading adds the shapes
// where the client init file loads the caller through an import, the init's module is a workspace
// package imported by its name, and a second init sits in a module the client init file loads.

import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { defaultConfig } from "../../src/config/config.ts";
import { runScan } from "../../src/pipeline.ts";
import { CERTAINTY_ORDER } from "../../src/types.ts";
import { tempDir, writeTree } from "../harness/tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const DEPS = { "@sentry/nextjs": "10.30.0", next: "15.3.0" };
const LOCK = { name: "app", lockfileVersion: 3, packages: { "": { name: "app", dependencies: DEPS }, "node_modules/@sentry/nextjs": { version: "10.30.0" }, "node_modules/next": { version: "15.3.0" } } };
const DSN = "https://public@o1.ingest.example.io/1";
const INIT = `Sentry.init({ dsn: "${DSN}" });`;
const CALL = "/* call */";

type Placement = "function" | "arrow" | "method" | "object" | "default" | "wrapped";
type Second = "none" | "client-init-file" | "top-level";
interface Shape {
  placement: Placement;
  server: boolean;
  client: boolean;
  wrapper: boolean;
  /** The client init file calls the init's function at its top level. */
  clientInit: boolean;
  second: Second;
  /** The client component with the findings imports another export of the init's module (it then loads that module itself). */
  shared: boolean;
}

/** The init module per placement: its text, how a caller imports it, and the function as a caller writes it. */
function monitoring(p: Placement): { text: string; spec: string; fn: string } {
  const head = `import * as Sentry from "@sentry/nextjs";\n\nexport const RELEASE = "r1";\n\n`;
  switch (p) {
    case "function":
      return { text: `${head}export function startMonitoring() {\n  ${INIT}\n}\n`, spec: "{ startMonitoring }", fn: "startMonitoring" };
    case "arrow":
      return { text: `${head}export const startMonitoring = () => {\n  ${INIT}\n};\n`, spec: "{ startMonitoring }", fn: "startMonitoring" };
    case "method":
      return { text: `${head}export class Monitoring {\n  static start() {\n    ${INIT}\n  }\n}\n`, spec: "{ Monitoring }", fn: "Monitoring.start" };
    case "object":
      return { text: `${head}export const monitoring = {\n  start() {\n    ${INIT}\n  },\n};\n`, spec: "{ monitoring }", fn: "monitoring.start" };
    case "default":
      return { text: `${head}function startMonitoring() {\n  ${INIT}\n}\n\nexport default startMonitoring;\n`, spec: "startMonitoring", fn: "startMonitoring" };
    case "wrapped":
      return {
        text: `${head}function once(run: () => void): () => void {\n  let done = false;\n  return () => {\n    if (!done) {\n      done = true;\n      run();\n    }\n  };\n}\n\nexport const startMonitoring = once(() => {\n  ${INIT}\n});\n`,
        spec: "{ startMonitoring }",
        fn: "startMonitoring",
      };
  }
}

/** The tree, with `/* call *\/` where each caller calls the init's function; `callers` lists those files. */
function tree(s: Shape): { files: Record<string, string>; callers: string[] } {
  const m = monitoring(s.placement);
  const files: Record<string, string> = {
    "package.json": JSON.stringify({ name: "app", version: "1.0.0", dependencies: DEPS }),
    "package-lock.json": JSON.stringify(LOCK),
    "lib/monitoring.ts": m.text,
    "components/account.tsx": `"use client";\nimport * as Sentry from "@sentry/nextjs";\nimport { useEffect } from "react";\n${s.shared ? `import { RELEASE } from "../lib/monitoring";` : "const RELEASE = \"r0\";"}\nexport function Account() {\n  useEffect(() => {\n    Sentry.setUser({ email: "someone@example.com" });\n    document.title = RELEASE;\n  }, []);\n  return null;\n}\n`,
    "app/page.tsx": `import * as Sentry from "@sentry/nextjs";\nexport default function Home() {\n  Sentry.setUser({ email: "someone@example.com" });\n  return <main>Home</main>;\n}\n`,
  };
  const callers: string[] = [];
  const rendered = ["Account"];
  const imports = [`import { Account } from "../components/account";`];
  const component = (file: string, comp: string, importLine: string, body: string): void => {
    files[file] = `"use client";\nimport { useEffect } from "react";\n${importLine}\nexport function ${comp}() {\n  useEffect(() => {\n    ${body}\n  }, []);\n  return null;\n}\n`;
    rendered.push(comp);
    imports.push(`import { ${comp} } from "../${file.replace(/\.tsx$/, "")}";`);
  };
  if (s.server) {
    files["instrumentation.ts"] = `import ${m.spec} from "./lib/monitoring";\n\nexport async function register() {\n  ${CALL}\n}\n`;
    callers.push("instrumentation.ts");
  }
  if (s.client) {
    component("components/boot.tsx", "Boot", `import ${m.spec} from "../lib/monitoring";`, CALL);
    callers.push("components/boot.tsx");
  }
  if (s.wrapper) {
    files["lib/client-boot.ts"] = `import ${m.spec} from "./monitoring";\n\nexport function bootClient() {\n  ${CALL}\n}\n`;
    component("components/boot-wrapped.tsx", "BootWrapped", `import { bootClient } from "../lib/client-boot";`, "bootClient();");
    callers.push("lib/client-boot.ts");
  }
  // The second init in the client init file; when that file also calls the init's function, both are written there.
  const ownInit = s.second === "client-init-file" ? `Sentry.init({ dsn: "${DSN}" });\n` : "";
  if (s.clientInit) {
    files["instrumentation-client.ts"] = `${ownInit === "" ? "" : `import * as Sentry from "@sentry/nextjs";\n`}import ${m.spec} from "./lib/monitoring";\n\n${ownInit}${CALL}\n`;
    callers.push("instrumentation-client.ts");
  } else if (ownInit !== "") files["instrumentation-client.ts"] = `import * as Sentry from "@sentry/nextjs";\n\n${ownInit}`;
  if (s.second === "top-level") {
    files["lib/extra.ts"] = `import * as Sentry from "@sentry/nextjs";\n\nSentry.init({ dsn: "${DSN}", sendDefaultPii: true });\n\nexport const EXTRA = "e1";\n`;
    component("components/extra.tsx", "Extra", `import { EXTRA } from "../lib/extra";`, "document.title = EXTRA;");
  }
  files["app/layout.tsx"] = `import type { ReactNode } from "react";\n${imports.join("\n")}\nexport default function RootLayout({ children }: { children: ReactNode }) {\n  return (\n    <html lang="en">\n      <body>\n        ${rendered.map((c) => `<${c} />`).join("\n        ")}\n        {children}\n      </body>\n    </html>\n  );\n}\n`;
  return { files, callers };
}

/**
 * References that do not call the function `x`, written where the call was (a statement), and an
 * optional line added at the end of that module. Each keeps the call's line, so findings keep theirs.
 */
const FORMS: Record<string, (x: string) => { stmt: string; tail?: string }> = {
  read: (x) => ({ stmt: `void ${x};` }),
  typeof: (x) => ({ stmt: `if (typeof ${x} !== "function") throw new Error("missing");` }),
  timer: (x) => ({ stmt: `setTimeout(${x}, 0);` }),
  object: (x) => ({ stmt: `const held = { start: ${x} }; void held;` }),
  global: (x) => ({ stmt: `(globalThis as Record<string, unknown>).startLater = ${x};` }),
  alias: (x) => ({ stmt: `const alias = ${x}; void alias;` }),
  array: (x) => ({ stmt: `void [${x}];` }),
  bind: (x) => ({ stmt: `${x}.bind(null);` }),
  "export-default": (x) => ({ stmt: "void 0;", tail: `export default ${x};` }),
  "export-object": (x) => ({ stmt: "void 0;", tail: `export const handlers = { start: ${x} };` }),
  idle: (x) => ({ stmt: `requestIdleCallback(${x});` }),
  listener: (x) => ({ stmt: `addEventListener("load", () => ${x}());` }),
  "export-alias": (x) => ({ stmt: "void 0;", tail: `export const boot = ${x};` }),
};

type Found = Map<string, string>;

function scan(files: Record<string, string>): Found {
  const root = tempDir("tie-only-calls");
  dirs.push(root);
  writeTree(root, files);
  const report = runScan({ target: root, config: defaultConfig(), experimental: false });
  const out: Found = new Map();
  for (const f of report.findings) out.set(`${f.ruleId} ${f.location.file}:${f.location.startLine}:${f.location.startColumn}`, f.certainty);
  rmSync(root, { recursive: true, force: true });
  return out;
}

const rank = (c: string): number => CERTAINTY_ORDER.indexOf(c as (typeof CERTAINTY_ORDER)[number]);

function shapes(): Shape[] {
  const out: Shape[] = [];
  const callerSets = [
    { server: true, client: false, wrapper: false, clientInit: false },
    { server: false, client: true, wrapper: false, clientInit: false },
    { server: true, client: true, wrapper: false, clientInit: false },
    { server: true, client: false, wrapper: true, clientInit: false },
    { server: false, client: false, wrapper: false, clientInit: true },
    { server: true, client: false, wrapper: false, clientInit: true },
  ];
  for (const placement of PLACEMENTS)
    for (const c of callerSets)
      for (const second of ["none", "client-init-file", "top-level"] as Second[]) for (const shared of [true, false]) out.push({ placement, ...c, second, shared });
  return out;
}

// Each placement is its own test with its own time limit, so a loaded machine (other suites and corpus
// scans at once) slows one sixth of the work per limit; together they still read all 216 shapes and
// make all 4,212 comparisons, as the single test did.
const PLACEMENTS: Placement[] = ["function", "arrow", "method", "object", "default", "wrapped"];
const PLACEMENTS2: Placement[] = ["function", "arrow", "object"];

describe("only a call runs a function (property)", () => {
  it("the shapes are every placement with every caller set, second init and shared import (216)", () => {
    const cases = shapes();
    expect(cases.length).toBe(216);
    for (const p of PLACEMENTS) expect(cases.filter((s) => s.placement === p).length).toBe(36);
  });

  it.each(PLACEMENTS)("replacing any call of the init's function by a reference that does not call it never raises a finding (%s)", (placement) => {
    const cases = shapes().filter((s) => s.placement === placement);
    expect(cases.length).toBe(36);
    const wrong: string[] = [];
    let compared = 0;
    for (const s of cases) {
      const { files, callers } = tree(s);
      const fn = monitoring(s.placement).fn;
      const call = `${fn}();`;
      const before = scan(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, v.replace(CALL, call)])));
      for (const caller of callers) {
        for (const [name, form] of Object.entries(FORMS)) {
          const f = form(fn);
          const after = scan(
            Object.fromEntries(
              Object.entries(files).map(([k, v]) => {
                if (k !== caller) return [k, v.replace(CALL, call)];
                const text = v.replace(CALL, f.stmt);
                return [k, f.tail === undefined ? text : `${text}${f.tail}\n`];
              }),
            ),
          );
          compared++;
          for (const [key, c] of after) {
            const was = before.get(key);
            if (was === undefined) wrong.push(`${JSON.stringify(s)} ${caller} ${name}: new ${key} ${c}`);
            else if (rank(c) < rank(was)) wrong.push(`${JSON.stringify(s)} ${caller} ${name}: ${key} ${was} -> ${c}`);
          }
        }
      }
    }
    expect(compared).toBe(702);
    expect(wrong).toEqual([]);
  }, 600_000);

  // The same property where the client init file reaches the init's function through a module it imports
  // so that it always loads (that module calls the function at its top level), or calls it itself; the
  // init's module imported by a relative path or as a workspace package by its name; a second init in the
  // client init file, at the top level of a module a client component loads, or at the top level of a
  // module the client init file loads; and the client init file importing a constant from the init's
  // module or not.
  it.each(PLACEMENTS2)("the same holds where the client init file loads the caller, through a workspace package too (%s)", (only) => {
    type Route = "relative" | "package";
    type Caller = "client-loaded" | "client-init";
    type Second2 = "none" | "client-init-file" | "top-level" | "client-loaded";
    const cases: { placement: Placement; route: Route; caller: Caller; second: Second2; constant: boolean }[] = [];
    for (const placement of [only])
      for (const route of ["relative", "package"] as Route[])
        for (const caller of ["client-loaded", "client-init"] as Caller[])
          for (const second of ["none", "client-init-file", "top-level", "client-loaded"] as Second2[]) for (const constant of [false, true]) cases.push({ placement, route, caller, second, constant });
    expect(cases.length).toBe(32);
    const wrong: string[] = [];
    let compared = 0;
    for (const s of cases) {
      const m = monitoring(s.placement);
      const pkg = s.route === "package";
      const from = (dir: "root" | "sub"): string => (pkg ? "@app/monitoring" : dir === "root" ? "./lib/monitoring" : "../lib/monitoring");
      const files: Record<string, string> = {
        "package.json": JSON.stringify({ name: "app", version: "1.0.0", ...(pkg ? { workspaces: ["packages/*"] } : {}), dependencies: DEPS }),
        "package-lock.json": JSON.stringify(LOCK),
        "components/account.tsx": `"use client";\nimport * as Sentry from "@sentry/nextjs";\nimport { useEffect } from "react";\nexport function Account() {\n  useEffect(() => {\n    Sentry.setUser({ email: "someone@example.com" });\n  }, []);\n  return null;\n}\n`,
        "app/page.tsx": `import * as Sentry from "@sentry/nextjs";\nexport default function Home() {\n  Sentry.setUser({ email: "someone@example.com" });\n  return <main>Home</main>;\n}\n`,
      };
      if (pkg) {
        files["packages/monitoring/package.json"] = JSON.stringify({ name: "@app/monitoring", version: "1.0.0", main: "src/index.ts" });
        files["packages/monitoring/src/index.ts"] = m.text;
      } else files["lib/monitoring.ts"] = m.text;
      const client: string[] = [];
      if (s.second === "client-init-file") client.push(`import * as Sentry from "@sentry/nextjs";`);
      if (s.constant) client.push(`import { RELEASE } from "${from("root")}";`);
      let caller: string;
      if (s.caller === "client-loaded") {
        files["lib/client-start.ts"] = `import ${m.spec} from "${pkg ? "@app/monitoring" : "./monitoring"}";\n\n${CALL}\n`;
        client.push(`import "./lib/client-start";`);
        caller = "lib/client-start.ts";
      } else {
        client.push(`import ${m.spec} from "${from("root")}";`);
        caller = "instrumentation-client.ts";
      }
      if (s.second === "client-loaded") {
        files["lib/second.ts"] = `import * as Sentry from "@sentry/nextjs";\n\nSentry.init({ dsn: "${DSN}", sendDefaultPii: true });\n`;
        client.push(`import "./lib/second";`);
      }
      const rendered = ["Account"];
      const imports = [`import { Account } from "../components/account";`];
      if (s.second === "top-level") {
        files["lib/extra.ts"] = `import * as Sentry from "@sentry/nextjs";\n\nSentry.init({ dsn: "${DSN}", sendDefaultPii: true });\n\nexport const EXTRA = "e1";\n`;
        files["components/extra.tsx"] = `"use client";\nimport { EXTRA } from "../lib/extra";\nexport function Extra() {\n  return <span>{EXTRA}</span>;\n}\n`;
        rendered.push("Extra");
        imports.push(`import { Extra } from "../components/extra";`);
      }
      const body = [...(s.second === "client-init-file" ? [`Sentry.init({ dsn: "${DSN}" });`] : []), ...(s.constant ? ["void RELEASE;"] : []), ...(s.caller === "client-init" ? [CALL] : [])];
      files["instrumentation-client.ts"] = `${client.join("\n")}\n\n${body.join("\n")}\n`;
      files["app/layout.tsx"] = `import type { ReactNode } from "react";\n${imports.join("\n")}\nexport default function RootLayout({ children }: { children: ReactNode }) {\n  return (\n    <html lang="en">\n      <body>\n        ${rendered.map((c) => `<${c} />`).join("\n        ")}\n        {children}\n      </body>\n    </html>\n  );\n}\n`;
      const call = `${m.fn}();`;
      const before = scan(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, v.replace(CALL, call)])));
      for (const [name, form] of Object.entries(FORMS)) {
        const f = form(m.fn);
        const after = scan(
          Object.fromEntries(
            Object.entries(files).map(([k, v]) => {
              if (k !== caller) return [k, v.replace(CALL, call)];
              const text = v.replace(CALL, f.stmt);
              return [k, f.tail === undefined ? text : `${text}${f.tail}\n`];
            }),
          ),
        );
        compared++;
        for (const [key, c] of after) {
          const was = before.get(key);
          if (was === undefined) wrong.push(`${JSON.stringify(s)} ${caller} ${name}: new ${key} ${c}`);
          else if (rank(c) < rank(was)) wrong.push(`${JSON.stringify(s)} ${caller} ${name}: ${key} ${was} -> ${c}`);
        }
      }
    }
    expect(compared).toBe(416);
    expect(wrong).toEqual([]);
  }, 600_000);
});
