// Next.js entries: route files are entries only in a project that declares
// `next`; an SDK-loaded config file counts only when its bundling conditions hold
// (withSentryConfig-like wrapper on webpack: Next.js before 16 without a Turbopack flag, or 16 and
// later with --webpack); a user-imported init file counts only when it is imported.

import { describe, expect, it, vi } from "vitest";
import type { FileCondition } from "../../src/reach/reach.ts";
import { frameworkRow } from "../effective/fakes.ts";
import { frameworkKb, pkg, target } from "./helpers.ts";

vi.mock("../../src/resolve/resolve.ts", async (orig) => (await import("../effective/mocks.ts")).resolveMock(orig));
vi.mock("../../src/version/semver.ts", async (orig) => (await import("../effective/mocks.ts")).semverMock(orig));
vi.mock("../../src/version/version.ts", async (orig) => (await import("../effective/mocks.ts")).versionMock(orig));
vi.mock("../../src/version/lockfile.ts", async (orig) => (await import("../effective/mocks.ts")).lockfileMock(orig));

const exts = "{js,jsx,ts,tsx}";
const routes = frameworkRow("Next.js App Router", [`app/**/layout.${exts}`, `app/**/page.${exts}`, `src/app/**/layout.${exts}`, `src/app/**/page.${exts}`, "instrumentation-client.{ts,js}", "src/instrumentation-client.{ts,js}"]);
const bundled: FileCondition[] = [
  { kind: "file-mentions", files: ["next.config.{js,mjs,ts,cjs}"], text: "withAcmeConfig", present: true },
  {
    kind: "any",
    of: [
      [{ kind: "package", name: "next", range: "<16.0.0" }, { kind: "script-arg", script: "build", arg: "--turbopack", present: false }, { kind: "script-arg", script: "build", arg: "--turbo", present: false }],
      [{ kind: "package", name: "next", range: ">=16.0.0" }, { kind: "script-arg", script: "build", arg: "--webpack", present: true }],
    ],
  },
];
const sdkConfig = frameworkRow("nextjs", ["acme.client.config.{ts,js}"], { loadedBy: "sdk", side: "client", requires: bundled });
const userInit = frameworkRow("react", ["instrument.{js,ts}"]);
const kb = frameworkKb([routes], [sdkConfig, userInit]);
const init = `import * as Acme from "@acme/nextjs";\nAcme.init({});\n`;

describe("Next.js: route files", () => {
  it("app/layout is an entry where next is declared, and what it imports is reached", () => {
    const t = target({ "package.json": pkg({ next: "15.1.0" }), "app/layout.tsx": `import "../lib/acme";\n`, "lib/acme.ts": init }, kb);
    expect(t.reach("lib/acme.ts")).toMatchObject({ status: "reached", entry: { file: "app/layout.tsx", kind: "framework-entry", declaredIn: "Next.js App Router" } });
  });

  it("the same names are not entries where next is not declared", () => {
    const t = target({ "package.json": pkg({ react: "19.0.0" }), "app/layout.tsx": `import "../lib/acme";\n`, "lib/acme.ts": init }, kb);
    expect(t.entries).toEqual([]);
  });

  it("positions are relative to the package that declares next (monorepo)", () => {
    const t = target({ "apps/web/package.json": pkg({ next: "15.1.0" }), "apps/web/src/app/page.tsx": "", "packages/ui/package.json": pkg({}), "packages/ui/app/page.tsx": "" }, kb);
    expect(t.entries.map((e) => e.file)).toEqual(["apps/web/src/app/page.tsx"]);
  });

  it("instrumentation-client at the root or under src is an entry", () => {
    const t = target({ "package.json": pkg({ next: "15.3.0" }), "src/instrumentation-client.ts": init }, kb);
    expect(t.reach("src/instrumentation-client.ts").status).toBe("reached");
  });
});

describe("Next.js: an SDK-loaded client config counts only when it is bundled", () => {
  const files = (next: string, build: string, wrapped = true) => ({
    "package.json": pkg({ next, "@acme/nextjs": "2.0.0" }, { scripts: { build } }),
    "next.config.mjs": wrapped ? `import { withAcmeConfig } from "@acme/nextjs";\nexport default withAcmeConfig({});\n` : `export default {};\n// withAcmeConfig is not used\n`,
    "acme.client.config.ts": init,
  });

  it("webpack before Next.js 16 with the wrapper: reached", () => {
    expect(target(files("15.1.0", "next build"), kb).reach("acme.client.config.ts").status).toBe("reached");
  });

  it("Next.js 16 builds with Turbopack by default: not reached", () => {
    expect(target(files("16.0.0", "next build"), kb).reach("acme.client.config.ts").status).not.toBe("reached");
  });

  it("Next.js 16 with --webpack: reached", () => {
    expect(target(files("16.0.0", "next build --webpack"), kb).reach("acme.client.config.ts").status).toBe("reached");
  });

  it("Next.js 15 with --turbopack, or no wrapper (a comment does not count): not reached", () => {
    expect(target(files("15.1.0", "next build --turbopack"), kb).reach("acme.client.config.ts").status).not.toBe("reached");
    expect(target(files("15.1.0", "next build", false), kb).reach("acme.client.config.ts").status).not.toBe("reached");
  });

  it("a version that cannot be read: the condition cannot be decided, so the file does not count", () => {
    expect(target(files("latest", "next build"), kb).reach("acme.client.config.ts").status).not.toBe("reached");
  });

  it("an unverified row never counts", () => {
    const kb2 = frameworkKb([], [{ ...sdkConfig, status: "unverified", requires: [] } as never]);
    expect(target(files("15.1.0", "next build"), kb2).entries).toEqual([]);
  });
});

describe("a user-imported init file is a convention, not an entry", () => {
  it("counts only when the app imports it", () => {
    const base = { "package.json": pkg({ react: "19.0.0" }, { main: "src/index.tsx" }), "instrument.ts": init };
    expect(target({ ...base, "src/index.tsx": "" }, kb).reach("instrument.ts").status).toBe("not-reached");
    expect(target({ ...base, "src/index.tsx": `import "../instrument";\n` }, kb).reach("instrument.ts").status).toBe("reached");
  });
});
