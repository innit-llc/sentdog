// Property: for every call-site rule and every state of its
// tied init's SDK (on, off, unknown, condition), a call-site finding is never more certain than the
// init allows: off or unknown give at most "unresolved"; on and a condition leave the rule's own
// certainty. Each state is built in several ways (a switch in range, on a newer release of the same
// major, past the checked major, with no version, with an integration list that cannot be read), with
// the call in the init's own file and, for Sentry, in another file next to an integration built
// outside any init (the call ties to the real init first). Trees are written from scratch.

import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { defaultConfig } from "../../src/config/config.ts";
import { runScan } from "../../src/pipeline.ts";
import { CERTAINTY_ORDER, type Certainty, type Enablement } from "../../src/types.ts";
import { tempDir, writeTree } from "../harness/tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

type State = "on" | "off" | "unknown" | "condition";
const SDK_STATE: Record<State, Enablement["sdk"]> = { on: "enabled", off: "disabled", unknown: "unknown", condition: "conditional" };
const CAP: Record<State, Certainty> = { on: "code", off: "unresolved", unknown: "unresolved", condition: "code" };
const rank = (c: Certainty): number => CERTAINTY_ORDER.indexOf(c);

/** package.json and, with a version, an npm v3 lockfile; without one only a range (the version is not known). */
function project(pkg: string, version: string | null, files: Record<string, string>): Record<string, string> {
  const spec = version ?? "^1.0.0";
  const manifest = { name: "app", private: true, main: "src/main.js", dependencies: { [pkg]: spec } };
  const out: Record<string, string> = { "package.json": JSON.stringify(manifest, null, 2), ...files };
  if (version !== null) {
    const lock = { name: "app", lockfileVersion: 3, requires: true, packages: { "": { name: "app", dependencies: { [pkg]: version } }, [`node_modules/${pkg}`]: { version } } };
    out["package-lock.json"] = JSON.stringify(lock, null, 2);
  }
  return out;
}

interface InitCase {
  state: State;
  name: string;
  version: string | null;
  /** The init call, written after the vendor's import. */
  init: string;
}

const DSN = "https://public@o1.ingest.example.io/1";
const SENTRY_INITS: InitCase[] = [
  { state: "on", name: "in range", version: "10.30.0", init: `Sentry.init({ dsn: "${DSN}" });` },
  { state: "off", name: "enabled: false in range", version: "10.30.0", init: `Sentry.init({ dsn: "${DSN}", enabled: false });` },
  { state: "off", name: "empty DSN on a newer release of the checked major", version: "11.18.0", init: `Sentry.init({ dsn: "" });` },
  { state: "off", name: "enabled: false and the integrations after an unknown spread", version: "10.30.0", init: `Sentry.init({ dsn: "${DSN}", ...window.defaults, enabled: false, integrations: [] });` },
  // The spread may still set the integrations, one of which lifts the switch (Spotlight).
  { state: "unknown", name: "enabled: false after an unknown spread that may set the integrations", version: "10.30.0", init: `Sentry.init({ dsn: "${DSN}", ...window.defaults, enabled: false });` },
  { state: "unknown", name: "enabled: false on a major nobody checked", version: "12.0.0", init: `Sentry.init({ dsn: "${DSN}", enabled: false });` },
  { state: "unknown", name: "enabled: false with no version", version: null, init: `Sentry.init({ dsn: "${DSN}", enabled: false });` },
  { state: "unknown", name: "enabled: false with an integration list that cannot be read", version: "10.30.0", init: `Sentry.init({ dsn: "${DSN}", enabled: false, integrations: window.extras.integrations });` },
  { state: "condition", name: "enabled from the environment", version: "10.30.0", init: `Sentry.init({ dsn: "${DSN}", enabled: process.env.MONITORING === "1" });` },
];

const KEY = "phc_fixtureKey0123456789abcdefghijklmnopqrstuv";
const POSTHOG_INITS: InitCase[] = [
  { state: "on", name: "in range", version: "1.450.0", init: `posthog.init("${KEY}", { api_host: "https://eu.i.posthog.com" });` },
  { state: "off", name: "opt-out by default in range", version: "1.450.0", init: `posthog.init("${KEY}", { opt_out_capturing_by_default: true });` },
  { state: "off", name: "opt-out by default on a newer release of the checked major", version: "1.455.2", init: `posthog.init("${KEY}", { opt_out_capturing_by_default: true });` },
  { state: "unknown", name: "opt-out by default on a major nobody checked", version: "2.0.0", init: `posthog.init("${KEY}", { opt_out_capturing_by_default: true });` },
  { state: "unknown", name: "opt-out by default with no version", version: null, init: `posthog.init("${KEY}", { opt_out_capturing_by_default: true });` },
  { state: "condition", name: "opt-out from a value read at run time", version: "1.450.0", init: `posthog.init("${KEY}", { opt_out_capturing_by_default: window.optOut });` },
];

interface Vendor {
  id: "sentry" | "posthog";
  pkg: string;
  importLine: string;
  inits: InitCase[];
  /** One call per call-site rule, each in an exported function. */
  calls: Record<string, string>;
  /** An integration built outside any init, for the other-file placement (null: the vendor has none). */
  integration: string | null;
}

const VENDORS: Vendor[] = [
  {
    id: "sentry",
    pkg: "@sentry/browser",
    importLine: `import * as Sentry from "@sentry/browser";`,
    inits: SENTRY_INITS,
    calls: {
      "ID-001": `export function a(account) { Sentry.setUser({ id: account.email }); }`,
      "ID-002": `export function b(account) { Sentry.setUser({ id: account.id, email: account.email }); }`,
      "ER-002": `export function c(request) { Sentry.captureMessage("failed", { extra: { body: request.body } }); }`,
      "ER-003": `export function d() { Sentry.setContext("request", { cookie: document.cookie }); }`,
    },
    integration: `export const recorder = Sentry.replayIntegration({ maskAllText: true, maskAllInputs: true, blockAllMedia: true });`,
  },
  {
    id: "posthog",
    pkg: "posthog-js",
    importLine: `import posthog from "posthog-js";`,
    inits: POSTHOG_INITS,
    calls: {
      "ID-001": `export function a(account) { posthog.identify(account.email); }`,
      "ID-002": `export function b(account) { posthog.identify(account.id, { email: account.email }); }`,
      "ER-003": `export function d() { posthog.capture("signed_in", { cookie: document.cookie }); }`,
    },
    integration: null,
  },
];

type Placement = "same-file" | "other-file";

function tree(vendor: Vendor, c: InitCase, rule: string, placement: Placement): Record<string, string> {
  const call = vendor.calls[rule] as string;
  if (placement === "same-file") return project(vendor.pkg, c.version, { "src/main.js": `${vendor.importLine}\n${c.init}\n${call}\n` });
  return project(vendor.pkg, c.version, {
    "src/main.js": `import "./monitoring.js";\nimport "./account.js";\n`,
    "src/monitoring.js": `${vendor.importLine}\n${c.init}\n`,
    "src/account.js": `${vendor.importLine}\n${vendor.integration ?? ""}\n${call}\n`,
  });
}

function scan(spec: Record<string, string>) {
  const root = tempDir("call-site-cap-");
  dirs.push(root);
  writeTree(root, spec);
  return runScan({ target: root, config: defaultConfig(), experimental: false });
}

describe("property: a call-site finding never exceeds its tied init's cap", () => {
  for (const vendor of VENDORS) {
    const placements: Placement[] = vendor.integration === null ? ["same-file"] : ["same-file", "other-file"];
    for (const rule of Object.keys(vendor.calls)) {
      for (const placement of placements) {
        for (const c of vendor.inits) {
          it(`${vendor.id} ${rule} ${placement}: ${c.state} (${c.name})`, () => {
            const report = scan(tree(vendor, c, rule, placement));
            const found = report.findings.filter((f) => f.ruleId === rule && f.vendor === vendor.id);
            // Not vacuous: the call is reported, tied to the real init in the state the tree was built for.
            expect(found.length).toBeGreaterThan(0);
            for (const f of found) {
              expect([f.location.file, f.enablement?.sdk ?? null]).toEqual([f.location.file, SDK_STATE[c.state]]);
              expect([f.location.file, f.certainty, rank(f.certainty) >= rank(CAP[c.state])]).toEqual([f.location.file, f.certainty, true]);
              // Where the init caps nothing, the rule's own certainty stands (the cap does not over-lower).
              if (CAP[c.state] === "code") expect(f.certainty).toBe("code");
            }
          });
        }
      }
    }
  }
});
