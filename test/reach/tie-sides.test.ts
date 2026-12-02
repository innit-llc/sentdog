// Next.js sides: an App Router file is server-side by default and
// client-side only when it starts with 'use client' or is imported unconditionally from a client-side
// file; a call there ties to the init of its own side. The Edge runtime init (sentry.edge.config.*,
// KB side "edge") covers a server-side file only on a route that may run on the Edge runtime.

import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { defaultConfig } from "../../src/config/config.ts";
import { runInventory } from "../../src/pipeline.ts";
import { declaresNonNodeRuntime, leadingDirectives } from "../../src/reach/reach.ts";
import { tempDir, writeTree } from "../harness/tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const DEPS = { "@sentry/nextjs": "10.30.0", next: "15.3.0" };
const DSN = "https://public@o1.ingest.example.io/1";
const INIT = `import * as Sentry from "@sentry/nextjs";\nSentry.init({ dsn: "${DSN}", tracesSampleRate: 0.1 });\n`;
const SET_USER = `import * as Sentry from "@sentry/nextjs";\nexport function track(u: { id: string }) {\n  Sentry.setUser({ id: u.id });\n}\n`;

/** The wizard's layout: a client init file, and server and edge config files loaded by runtime. */
const WIZARD = {
  "package.json": JSON.stringify({ name: "app", version: "1.0.0", dependencies: DEPS }),
  "package-lock.json": JSON.stringify({ name: "app", lockfileVersion: 3, packages: { "": { name: "app", dependencies: DEPS }, "node_modules/@sentry/nextjs": { version: "10.30.0" }, "node_modules/next": { version: "15.3.0" } } }),
  "instrumentation-client.ts": INIT,
  "instrumentation.ts": `export async function register() {\n  if (process.env.NEXT_RUNTIME === "nodejs") {\n    await import("./sentry.server.config");\n  }\n  if (process.env.NEXT_RUNTIME === "edge") {\n    await import("./sentry.edge.config");\n  }\n}\n`,
  "sentry.server.config.ts": INIT,
  "sentry.edge.config.ts": INIT,
  "app/layout.tsx": `export default function RootLayout({ children }: { children: unknown }) {\n  return children;\n}\n`,
};

/** The file of the init the `setUser` call in `file` ties to (or a marker in `file`, for "element"), or null when none. */
function tiedFile(files: Record<string, string>, file: string, what: "call" | "element" = "call"): string | null {
  const root = tempDir("tie-sides");
  dirs.push(root);
  writeTree(root, files);
  const run = runInventory({ target: root, config: defaultConfig(), experimental: false });
  let id: string | null;
  if (what === "element") id = run.initFor("sentry", file);
  else {
    const calls = run.callSites("sentry", ["setUser"]).filter((c) => c.location.file === file);
    if (calls.length !== 1) return `${calls.length} calls`;
    id = (calls[0] as (typeof calls)[number]).initId;
  }
  return id === null ? null : (run.report.inits.find((i) => i.site.id === id)?.site.location.file ?? "?");
}

describe("directive prologue", () => {
  it("reads directives before any other statement, after comments", () => {
    expect(leadingDirectives(`// a component\n/* note */\n"use client";\nimport x from "y";\n`)).toEqual(["use client"]);
    expect(leadingDirectives(`'use strict'\n'use client'\nexport const a = 1;\n`)).toEqual(["use strict", "use client"]);
  });

  it("a directive after an import, inside a function or in a template literal is not one", () => {
    expect(leadingDirectives(`import x from "y";\n"use client";\n`)).toEqual([]);
    expect(leadingDirectives(`export function f() {\n  "use server";\n}\n`)).toEqual([]);
    expect(leadingDirectives("`use client`;\n")).toEqual([]);
    expect(leadingDirectives(`"use client".length;\n`)).toEqual([]);
  });
});

describe("route runtime", () => {
  it("only a literal 'nodejs' or no runtime export keeps a route on Node.js", () => {
    expect(declaresNonNodeRuntime(`export const runtime = "edge";\n`)).toBe(true);
    expect(declaresNonNodeRuntime(`export const runtime = 'experimental-edge'\n`)).toBe(true);
    expect(declaresNonNodeRuntime(`export const runtime = process.env.RUNTIME;\n`)).toBe(true);
    expect(declaresNonNodeRuntime(`export { runtime } from "./config";\n`)).toBe(true);
    expect(declaresNonNodeRuntime(`export const runtime = "nodejs";\n`)).toBe(false);
    expect(declaresNonNodeRuntime(`// export const runtime = "edge";\nexport default 1;\n`)).toBe(false);
  });
});

describe("Next.js sides: App Router", () => {
  it("a server component ties to the server config init, not the client init file nor the edge one", () => {
    const files = { ...WIZARD, "app/page.tsx": `import { track } from "../lib/track";\nexport default function Page() {\n  track({ id: "a" });\n  return null;\n}\n`, "lib/track.ts": SET_USER };
    expect(tiedFile(files, "lib/track.ts")).toBe("sentry.server.config.ts");
  });

  it("under 'use client' (on the file, or on a file that imports it) it ties to the client init file", () => {
    const own = { ...WIZARD, "app/page.tsx": `import { track } from "../lib/track";\nexport default function Page() {\n  return null;\n}\n`, "lib/track.ts": `"use client";\n${SET_USER}` };
    expect(tiedFile(own, "lib/track.ts")).toBe("instrumentation-client.ts");
    const viaImporter = { ...WIZARD, "app/page.tsx": `import { Panel } from "../components/panel";\nexport default function Page() {\n  return null;\n}\n`, "components/panel.tsx": `'use client'\nimport { track } from "../lib/track";\nexport function Panel() {\n  return null;\n}\n`, "lib/track.ts": SET_USER };
    expect(tiedFile(viaImporter, "lib/track.ts")).toBe("instrumentation-client.ts");
  });

  it("'use client' written after an import is no directive: still server-side", () => {
    const files = { ...WIZARD, "app/page.tsx": `import { track } from "../lib/track";\nexport default function Page() {\n  return null;\n}\n`, "lib/track.ts": `${SET_USER}"use client";\n` };
    expect(tiedFile(files, "lib/track.ts")).toBe("sentry.server.config.ts");
  });

  it("a 'use server' file imported from a client component runs on the server", () => {
    const files = { ...WIZARD, "app/page.tsx": `import { Form } from "../components/form";\nexport default function Page() {\n  return null;\n}\n`, "components/form.tsx": `"use client";\nimport { save } from "../app/actions";\nexport function Form() {\n  return null;\n}\n`, "app/actions.ts": `"use server";\nimport * as Sentry from "@sentry/nextjs";\nexport async function save(id: string) {\n  Sentry.setUser({ id });\n}\n` };
    expect(tiedFile(files, "app/actions.ts")).toBe("sentry.server.config.ts");
  });

  it("a module imported from a server component and from a client component runs on both sides: untied", () => {
    const files = { ...WIZARD, "app/page.tsx": `import { track } from "../lib/track";\nimport { Panel } from "../components/panel";\nexport default function Page() {\n  return null;\n}\n`, "components/panel.tsx": `"use client";\nimport { track } from "../lib/track";\nexport function Panel() {\n  return null;\n}\n`, "lib/track.ts": SET_USER };
    expect(tiedFile(files, "lib/track.ts")).toBeNull();
  });

  it("a route that may run on the Edge runtime has two inits on its side: untied", () => {
    const page = (head: string) => `${head}import { track } from "../../lib/track";\nexport default function Page() {\n  return null;\n}\n`;
    const onPage = { ...WIZARD, "app/shop/page.tsx": page(`export const runtime = "edge";\n`), "lib/track.ts": SET_USER };
    expect(tiedFile(onPage, "lib/track.ts")).toBeNull();
    const onLayout = { ...WIZARD, "app/shop/layout.tsx": `export const runtime = "edge";\nexport default function L({ children }: { children: unknown }) {\n  return children;\n}\n`, "app/shop/page.tsx": page(""), "lib/track.ts": SET_USER };
    expect(tiedFile(onLayout, "lib/track.ts")).toBeNull();
    const node = { ...WIZARD, "app/shop/page.tsx": page(`export const runtime = "nodejs";\n`), "lib/track.ts": SET_USER };
    expect(tiedFile(node, "lib/track.ts")).toBe("sentry.server.config.ts");
  });

  it("without a server init, an edge init and a client init file leave a server component untied", () => {
    const { "sentry.server.config.ts": _server, ...noServer } = WIZARD;
    const files = { ...noServer, "instrumentation.ts": `export async function register() {\n  if (process.env.NEXT_RUNTIME === "edge") await import("./sentry.edge.config");\n}\n`, "app/page.tsx": `import { track } from "../lib/track";\nexport default function Page() {\n  return null;\n}\n`, "lib/track.ts": SET_USER };
    expect(tiedFile(files, "lib/track.ts")).toBeNull();
  });

  it("inits in plain files tie by side through the shared entry", () => {
    const { "instrumentation-client.ts": _c, "instrumentation.ts": _i, "sentry.server.config.ts": _s, "sentry.edge.config.ts": _e, ...base } = WIZARD;
    const files = {
      ...base,
      "app/layout.tsx": `import "../lib/monitoring";\nimport { Provider } from "../components/provider";\nimport { Panel } from "../components/panel";\nimport { track } from "../lib/track";\nexport default function RootLayout({ children }: { children: unknown }) {\n  return children;\n}\n`,
      "lib/monitoring.ts": INIT,
      "components/provider.tsx": `"use client";\n${INIT}export function Provider() {\n  return null;\n}\n`,
      "components/panel.tsx": `"use client";\nimport * as Sentry from "@sentry/nextjs";\nexport function Panel() {\n  Sentry.setUser({ id: "a" });\n  return null;\n}\n`,
      "lib/track.ts": SET_USER,
    };
    expect(tiedFile(files, "lib/track.ts")).toBe("lib/monitoring.ts");
    expect(tiedFile(files, "components/panel.tsx")).toBe("components/provider.tsx");
  });
});

describe("Next.js sides: Pages Router unchanged", () => {
  it("a component under pages/_app ties to the client init file", () => {
    const files = { ...WIZARD, "pages/_app.tsx": `import { track } from "../lib/track";\nexport default function App() {\n  return null;\n}\n`, "lib/track.ts": SET_USER };
    expect(tiedFile(files, "lib/track.ts")).toBe("instrumentation-client.ts");
  });
});

describe("Next.js sides: an init written in an App Router file", () => {
  it("an init in a 'use client' layout is client-side: a client component it renders ties to it", () => {
    const { "instrumentation-client.ts": _c, "instrumentation.ts": _i, "sentry.server.config.ts": _s, "sentry.edge.config.ts": _e, ...base } = WIZARD;
    const files = {
      ...base,
      "app/layout.tsx": `"use client";\nimport * as Sentry from "@sentry/nextjs";\nimport { Panel } from "../components/panel";\nSentry.init({ dsn: "${DSN}" });\nexport default function RootLayout({ children }: { children: unknown }) {\n  return children;\n}\n`,
      "components/panel.tsx": `import * as Sentry from "@sentry/nextjs";\nexport function Panel() {\n  Sentry.setUser({ id: "a" });\n  return null;\n}\n`,
    };
    expect(tiedFile(files, "components/panel.tsx")).toBe("app/layout.tsx");
  });
});

describe("Next.js sides: a marker on an element is in the page whichever side rendered it", () => {
  it("a marker in a server component ties to the client init file, never to the server or edge init", () => {
    const files = { ...WIZARD, "app/page.tsx": `import { Card } from "../components/card";\nexport default function Page() {\n  return null;\n}\n`, "components/card.tsx": `export function Card() {\n  return null;\n}\n` };
    expect(tiedFile(files, "components/card.tsx", "element")).toBe("instrumentation-client.ts");
  });
});
