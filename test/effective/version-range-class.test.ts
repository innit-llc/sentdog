// The version-range class: a value written for an option
// keeps its certainty on a newer patch or minor of a major the knowledge base checked, and is kept at
// most "unresolved" on a version older than the option's first verified version or on a major the
// knowledge base never checked. A start call (an option that is a call's presence) is not a written
// value. A component that loads its vendor's versionless script is read as that script, the vendor's
// latest (a checked major): a written value keeps its certainty whatever the package's version, and
// its defaults are at most "vendor-default" (parent's correction of its R3 ruling, part 2,
// 2026-12-01). Synthetic trees only.

import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { defaultConfig } from "../../src/config/config.ts";
import { runInventory } from "../../src/pipeline.ts";
import { tempDir, writeTree } from "../harness/tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const DSN = "https://public@o1.ingest.example.io/1";

function textSetting(version: string, integration: string) {
  const SB = { "@sentry/browser": version };
  const root = tempDir("vrange");
  dirs.push(root);
  writeTree(root, {
    "package.json": JSON.stringify({ name: "app", version: "1.0.0", main: "src/main.js", dependencies: SB }),
    "package-lock.json": JSON.stringify({ name: "app", lockfileVersion: 3, packages: { "": { name: "app", dependencies: SB }, "node_modules/@sentry/browser": { version } } }),
    "src/main.js": `import * as Sentry from "@sentry/browser";\nSentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 1, integrations: [${integration}] });\n`,
  });
  const init = runInventory({ target: root, config: defaultConfig(), experimental: false }).report.inits.find((i) => i.site.shapeId === "sentry-init");
  const s = init?.effective.find((e) => e.concern === "replay.text");
  const capped = (s?.provenance ?? []).some((p) => p.kind === "unresolved" && p.reason.includes("did not verify"));
  return `${s?.state} ${capped ? "capped" : "kept"}${s?.certainty === "unresolved" ? " unresolved" : ""}`;
}

const V8 = "Sentry.replayIntegration({ maskAllText: false })";

describe("the version-range class", () => {
  it("a newer patch or minor of a checked major keeps the written value's certainty", () => {
    expect(textSetting("11.40.3", V8)).toBe("exposed kept");
    expect(textSetting("10.30.0", V8)).toBe("exposed kept");
  });

  it("a major the knowledge base never checked: kept, at most unresolved", () => {
    expect(textSetting("12.1.0", V8)).toBe("exposed capped unresolved");
  });

  it("a version older than the option's first verified version: kept, at most unresolved", () => {
    expect(textSetting("7.20.0", "new Sentry.Replay({ maskAllText: false })")).toBe("exposed capped unresolved");
  });
});

/** OpenPanel's Next.js component (it loads https://openpanel.dev/op1.js) at @openpanel/nextjs 1.5.1, @openpanel/web 1.4.1. */
function componentSettings(): Record<string, string> {
  const deps = { "@openpanel/nextjs": "1.5.1" };
  const root = tempDir("vrange-cdn");
  dirs.push(root);
  writeTree(root, {
    "package.json": JSON.stringify({ name: "app", version: "1.0.0", dependencies: deps }),
    "package-lock.json": JSON.stringify({
      name: "app",
      lockfileVersion: 3,
      packages: { "": { name: "app", dependencies: deps }, "node_modules/@openpanel/nextjs": { version: "1.5.1" }, "node_modules/@openpanel/web": { version: "1.4.1" } },
    }),
    "app/layout.tsx": `import { OpenPanelComponent } from "@openpanel/nextjs";\nexport default function RootLayout({ children }) {\n  return (\n    <html>\n      <body>\n        <OpenPanelComponent clientId="c" trackOutgoingLinks trackAttributes sessionReplay={{ enabled: true }} />\n        {children}\n      </body>\n    </html>\n  );\n}\n`,
  });
  const init = runInventory({ target: root, config: defaultConfig(), experimental: false }).report.inits.find((i) => i.site.shapeId === "openpanel-nextjs");
  const out: Record<string, string> = { delivery: `${init?.site.delivery} ${init?.site.loadsScript ?? "-"}` };
  for (const c of ["autocapture.text", "autocapture.attributes", "replay.enabled", "replay.text"]) {
    const s = init?.effective.find((e) => e.concern === c);
    const capped = (s?.provenance ?? []).some((p) => p.kind === "unresolved" && p.reason.includes("did not verify"));
    out[c] = `${s?.state} ${s?.certainty}${capped ? " capped" : ""}`;
  }
  // trackAttributes only activates the data-track marker (activatesOnly): its written value is read as an activator.
  const a = init?.activators?.["openpanel.trackAttributes"];
  out["trackAttributes"] = `${a?.state} ${a?.certainty}`;
  return out;
}

describe("a component that loads its vendor's versionless script", () => {
  const s = componentSettings();

  it("is delivered as the vendor's CDN script", () => {
    expect(s["delivery"]).toBe("cdn-latest https://openpanel.dev/op1.js");
  });

  it("keeps a written value's certainty, also for an option first verified after the package's version", () => {
    // trackOutgoingLinks is verified >=1.0.0 <=1.4.4; trackAttributes only =1.4.4 (the package's web is 1.4.1).
    expect(s["autocapture.text"]).toBe("exposed code");
    expect(s["trackAttributes"]).toBe("exposed code");
    // The switch alone exposes nothing: what it turns on is read at each marked element (AC-002).
    expect(s["autocapture.attributes"]).toBe("unknown unresolved");
    expect(s["replay.enabled"]).toBe("exposed code");
  });

  it("reads a default that nothing writes as the latest checked script's, at most vendor-default", () => {
    expect(s["replay.text"]).toBe("protected vendor-default");
  });
});
