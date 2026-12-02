// Positive evidence across files counts only when one entry reaches both the init's file and the
// call's file. A later call that starts recording, adds an integration, lifts an opt-out or supplies
// option values is evidence for an init only when its file is the init's own file or one entry loads
// both. A call anywhere else (a test setup file, a test helper, an example or docs page, a second page
// of a multi-page app, a script, a file nothing imports, another app) is never tied to the init: for
// the init it stays an untied mention, which can only lower certainty, and what it supplies is
// reported at its own location, at most "unresolved". Linking only ever changes certainty. A test rule
// that reports every setting stands in for the rules.

import { afterAll, describe, expect, it } from "vitest";
import { rmSync } from "node:fs";
import { defaultConfig } from "../../src/config/config.ts";
import { runInventory, runScan } from "../../src/pipeline.ts";
import { renderPrettyInventory } from "../../src/report/pretty.ts";
import { loadKnowledgeBase } from "../../src/kb/load.ts";
import { exitCodeFor } from "../../src/cli/exit.ts";
import { CERTAINTY_ORDER, type Finding, type Rule, type RuleHit, type RuleId, type ScanReport } from "../../src/types.ts";
import { tempDir, writeTree } from "../harness/tree.ts";
import { assertFloorInvariant } from "./floor-check.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

/** Reports every setting of every init that is not protected (sent, dashboard-dependent, not known), at its own certainty. */
const EVERY_SETTING: Rule = {
  id: "SR-901" as RuleId,
  title: "Test rule: every setting not shown as protected",
  concern: "replay.text",
  experimental: false,
  severity: "error",
  looksAt: "",
  why: "",
  remediation: "",
  evaluate(input) {
    const hits: RuleHit[] = [];
    for (const init of input.inits) {
      for (const s of init.effective) {
        if (s.state === "protected") continue;
        hits.push({ ruleId: "SR-901" as RuleId, initId: init.site.id, vendor: init.site.vendor, concern: s.concern, severity: "error", certainty: s.certainty, location: init.site.location, effective: s, message: { facts: [], inferences: [] } });
      }
    }
    return hits;
  },
};

const lock = (deps: Record<string, string>): string => {
  const packages: Record<string, unknown> = { "": { name: "app", dependencies: deps } };
  for (const [name, version] of Object.entries(deps)) packages[`node_modules/${name}`] = { version };
  return JSON.stringify({ name: "app", lockfileVersion: 3, requires: true, packages });
};

function scanFiles(files: Record<string, string>): ScanReport {
  const root = tempDir("evidence-reach-");
  dirs.push(root);
  writeTree(root, files);
  // Every tree of this file also checks the floor invariant.
  assertFloorInvariant(root, Object.keys(files).join(","));
  return runScan({ target: root, config: defaultConfig(), experimental: false }, [EVERY_SETTING]);
}

/** One app: package.json main src/main.js (the init), plus `more`. */
function app(deps: Record<string, string>, main: string, more: Record<string, string> = {}): ScanReport {
  return scanFiles({
    "package.json": JSON.stringify({ name: "app", private: true, main: "src/main.js", dependencies: deps }),
    "package-lock.json": lock(deps),
    "src/main.js": main,
    ...more,
  });
}

/** Two apps under apps/: web holds the init; admin is another project with its own entry. */
function monorepo(deps: Record<string, string>, webMain: string, more: Record<string, string>): ScanReport {
  return scanFiles({
    "package.json": JSON.stringify({ name: "monorepo", private: true, workspaces: ["apps/*"] }),
    "package-lock.json": lock(deps),
    "apps/web/package.json": JSON.stringify({ name: "web", private: true, main: "src/main.js", dependencies: deps }),
    "apps/web/src/main.js": webMain,
    "apps/admin/package.json": JSON.stringify({ name: "admin", private: true, main: "src/main.js", dependencies: deps }),
    "apps/admin/src/main.js": `import "./late.js";\n`,
    "apps/admin/src/late.js": "export {};\n",
    ...more,
  });
}

const DSN = "https://k@o1.ingest.example.test/1";
const SB = { "@sentry/browser": "10.78.0" };
const PH = { "posthog-js": "1.454.4" };
const PH_KEY = "phc_abcdefghijklmnopqrstuvwxyz0123456789ABCD";
const HIGH = new Set(["code", "sdk-default"]);
const rank = (c: string): number => CERTAINTY_ORDER.indexOf(c as Finding["certainty"]);

const S = `import * as Sentry from "@sentry/browser";\n`;
const RECORDER = `export const replay = Sentry.replayIntegration({ maskAllText: false, maskAllInputs: false });\n`;
const SENTRY_RATES_0 = `${S}${RECORDER}Sentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 0, replaysOnErrorSampleRate: 0, integrations: [replay] });\n`;
const SENTRY_NO_RECORDER = `${S}Sentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 1, integrations: [] });\n`;
const P = `import posthog from "posthog-js";\n`;
const ph = (opts: string): string => `${P}posthog.init("${PH_KEY}", { ${opts} });\n`;
const DD = { "@datadog/browser-rum": "7.19.0" };
const D = `import { datadogRum } from "@datadog/browser-rum";\n`;
const dd = (opts: string): string => `${D}datadogRum.init({ applicationId: "a1", clientToken: "pub0123456789abcdef0123456789abcdef", site: "datadoghq.eu", ${opts} });\n`;
const OR = { "@openreplay/tracker": "19.1.3" };
const O = `import { tracker } from "@openreplay/tracker";\n`;
const OR_INIT = `${O}tracker.configure({ projectKey: "k1", privateMode: false, consoleMethods: [] });\n`;
const TD = { "td-js-sdk": "4.4.3" };
const SP_FORM = { "@snowplow/browser-tracker": "4.10.3", "@snowplow/browser-plugin-form-tracking": "4.10.3" };
const SP_ADD_INIT = `import { newTracker } from "@snowplow/browser-tracker";\nimport { enableFormTracking } from "@snowplow/browser-plugin-form-tracking";\nnewTracker("sp", "https://collector.example.com", { appId: "web" });\nenableFormTracking();\n`;
const SP_FORM_INIT = `import { newTracker } from "@snowplow/browser-tracker";\nimport { FormTrackingPlugin } from "@snowplow/browser-plugin-form-tracking";\nnewTracker("sp", "https://collector.example.com", { appId: "web", plugins: [FormTrackingPlugin()] });\n`;
const SP_LINK = { "@snowplow/browser-tracker": "4.10.3", "@snowplow/browser-plugin-link-click-tracking": "4.10.3" };
const SP_LINK_INIT = `import { newTracker } from "@snowplow/browser-tracker";\nimport { LinkClickTrackingPlugin } from "@snowplow/browser-plugin-link-click-tracking";\nnewTracker("sp", "https://collector.example.com", { appId: "web", plugins: [LinkClickTrackingPlugin()] });\n`;
const SP_BUTTON = { "@snowplow/browser-tracker": "4.10.3", "@snowplow/browser-plugin-button-click-tracking": "4.10.3" };
const SP_BUTTON_INIT = `import { newTracker } from "@snowplow/browser-tracker";\nimport { ButtonClickTrackingPlugin } from "@snowplow/browser-plugin-button-click-tracking";\nnewTracker("sp", "https://collector.example.com", { appId: "web", plugins: [ButtonClickTrackingPlugin()] });\n`;
const CLY = { "countly-sdk-web": "26.1.3" };
/** The version whose row reads link tracking (26.8.1). */
const CLY_LINKS = { "countly-sdk-web": "26.8.1" };
const CLY_INIT = `import Countly from "countly-sdk-web";\nCountly.init({ app_key: "fixture-key", url: "https://metrics.example.com" });\n`;
const TD_INIT = `import Treasure from "td-js-sdk";\nexport const td = new Treasure({ database: "web", writeKey: "fixture-key" });\n`;
const SL = { "smartlook-client": "10.0.0" };
const L = `import Smartlook from "smartlook-client";\n`;
const SL_INIT = `${L}Smartlook.init("0123456789abcdef0123456789abcdef01234567", { region: "eu" });\n`;
const GL = { gleap: "19.9.1" };
const G = `import Gleap from "gleap";\n`;
const GL_INIT = `${G}Gleap.initialize("fixture-project");\n`;
const AM = { "@amplitude/analytics-browser": "2.50.0", "@amplitude/plugin-session-replay-browser": "1.37.3", "@amplitude/session-replay-browser": "1.53.2" };
const A = `import * as amplitude from "@amplitude/analytics-browser";\n`;
const AM_INIT = `${A}amplitude.init("project-key", { fetchRemoteConfig: false, autocapture: false });\n`;
const AM_PLUGIN = `import { sessionReplayPlugin } from "@amplitude/plugin-session-replay-browser";\n`;
const MP = { "mixpanel-browser": "2.86.0" };
const M = `import mixpanel from "mixpanel-browser";\n`;
const MP_INIT = `${M}mixpanel.init("fixture-token", { record_console: false, record_mask_all_text: false });\n`;
const PL = { promptlayer: "2.0.15" };
const PL_INIT = `import { PromptLayer } from "promptlayer";\nexport const pl = new PromptLayer({ apiKey: process.env.PROMPTLAYER_API_KEY });\n`;
const HDX = { "@hyperdx/browser": "0.26.0" };
const IB = { "instabug-reactnative": "16.0.3" };
const IB_INIT = `import Instabug from "instabug-reactnative";\nInstabug.init({ token: "fixture-token", invocationEvents: [] });\n`;
const HDX_INIT = `import HyperDX from "@hyperdx/browser";\nHyperDX.init({ apiKey: "fixture-key", service: "web", disableReplay: true, disableIntercom: true });\n`;

/**
 * One kind of positive evidence: the init (main file text, without the import that makes the call
 * file reached) and the call file's text; `{MAIN}` is the import path from the call file to the
 * init file (for a call on an instance the init file exports).
 */
interface Kind {
  method: string;
  deps: Record<string, string>;
  init: string;
  call: string;
  /**
   * A call on an instance the init file exports is tied to the init only in the init's own file
   * (the instance-reference closure across files is not built): the control places it there;
   * elsewhere it never counts.
   */
  sameFileOnly?: true;
}

const KINDS: readonly Kind[] = [
  { method: "getReplay.start", deps: SB, init: SENTRY_RATES_0, call: `${S}Sentry.getReplay()?.start();\n` },
  { method: "getReplay.startBuffering", deps: SB, init: SENTRY_RATES_0, call: `${S}Sentry.getReplay()?.startBuffering();\n` },
  { method: "getReplay.flush", deps: SB, init: SENTRY_RATES_0, call: `${S}Sentry.getReplay()?.flush();\n` },
  { method: "start", deps: SB, init: SENTRY_RATES_0, call: `import { replay } from "{MAIN}";\nreplay.start();\n`, sameFileOnly: true },
  { method: "startBuffering", deps: SB, init: SENTRY_RATES_0, call: `import { replay } from "{MAIN}";\nreplay.startBuffering();\n`, sameFileOnly: true },
  { method: "flush", deps: SB, init: SENTRY_RATES_0, call: `import { replay } from "{MAIN}";\nreplay.flush();\n`, sameFileOnly: true },
  { method: "addIntegration", deps: SB, init: SENTRY_NO_RECORDER, call: `${S}Sentry.addIntegration(Sentry.replayIntegration({ maskAllText: false, maskAllInputs: false }));\n` },
  { method: "lazyLoadIntegration", deps: SB, init: SENTRY_NO_RECORDER, call: `${S}Sentry.lazyLoadIntegration("replayIntegration");\n` },
  { method: "startSessionRecording", deps: PH, init: ph("disable_session_recording: true, session_recording: { maskAllInputs: false }"), call: `${P}posthog.startSessionRecording();\n` },
  { method: "opt_in_capturing", deps: PH, init: ph("opt_out_capturing_by_default: true, session_recording: { maskAllInputs: false }"), call: `${P}posthog.opt_in_capturing();\n` },
  { method: "set_config", deps: PH, init: ph("disable_session_recording: true"), call: `${P}posthog.set_config({ disable_session_recording: false, session_recording: { maskAllInputs: false } });\n` },
  { method: "start", deps: OR, init: OR_INIT, call: `${O}tracker.start();\n` },
  { method: "coldStart", deps: OR, init: OR_INIT, call: `${O}tracker.coldStart();\n` },
  { method: "startOfflineRecording", deps: OR, init: OR_INIT, call: `${O}tracker.startOfflineRecording();\n` },
  { method: "record", deps: SL, init: SL_INIT, call: `${L}Smartlook.record({ forms: true });\n` },
  { method: "setReplayOptions", deps: GL, init: GL_INIT, call: `${G}Gleap.setReplayOptions({ recordCanvas: true });\n` },
  { method: "startSessionReplayRecording", deps: DD, init: dd("startSessionReplayRecordingManually: true, sessionReplaySampleRate: 100, defaultPrivacyLevel: \"allow\""), call: `${D}datadogRum.startSessionReplayRecording();\n` },
  { method: "add", deps: AM, init: AM_INIT, call: `${A}${AM_PLUGIN}amplitude.add(sessionReplayPlugin({ sampleRate: 1, privacyConfig: { defaultMaskLevel: "light" } }));\n` },
  { method: "start_session_recording", deps: MP, init: MP_INIT, call: `${M}mixpanel.start_session_recording();\n` },
  // A command call of a global function (KbVendor.commands); the switch's value is its third argument.
  // Positive evidence is a value that leaves matching on ("true": only "false" switches it off), which
  // raises the default to a value written in code (with the activating restricted_data_use written,
  // else the default activator caps it at "vendor-default" either way); the off switch itself is
  // negative evidence (an untied "false" never hides the default: the fixtures of AC-002/x-pixel).
  { method: "set.autoAdvancedMatching", deps: {}, init: `twq("config", "q7r2k", { restricted_data_use: "" });\n`, call: `twq("set", "autoAdvancedMatching", "true", "q7r2k");\n` },
  { method: "OpenAI", deps: PL, init: PL_INIT, call: `import { pl } from "{MAIN}";\nexport const client = new pl.OpenAI();\n`, sameFileOnly: true },
  { method: "Anthropic", deps: PL, init: PL_INIT, call: `import { pl } from "{MAIN}";\nexport const client = new pl.Anthropic();\n`, sameFileOnly: true },
  { method: "setSignedMode", deps: TD, init: TD_INIT, call: `import { td } from "{MAIN}";\ntd.setSignedMode();\n`, sameFileOnly: true },
  { method: "enableFormTracking", deps: SP_FORM, init: SP_FORM_INIT, call: `import { enableFormTracking } from "@snowplow/browser-plugin-form-tracking";\nenableFormTracking();\n` },
  { method: "enableLinkClickTracking", deps: SP_LINK, init: SP_LINK_INIT, call: `import { enableLinkClickTracking } from "@snowplow/browser-plugin-link-click-tracking";\nenableLinkClickTracking({ trackContent: true });\n` },
  { method: "track_forms", deps: CLY, init: CLY_INIT, call: `import Countly from "countly-sdk-web";\nCountly.track_forms();\n` },
  { method: "track_links", deps: CLY_LINKS, init: CLY_INIT, call: `import Countly from "countly-sdk-web";\nCountly.track_links();\n` },
  { method: "enableButtonClickTracking", deps: SP_BUTTON, init: SP_BUTTON_INIT, call: `import { enableButtonClickTracking } from "@snowplow/browser-plugin-button-click-tracking";\nenableButtonClickTracking();\n` },
  // A plugin added by a later call (the call holds it at its plugin key) is the tracker's integration.
  { method: "enableAdvancedNetworkCapture", deps: HDX, init: HDX_INIT, call: `import HyperDX from "@hyperdx/browser";\nHyperDX.enableAdvancedNetworkCapture();\n` },
  // A logger started (or switched) by a later call: the network log it starts belongs to the init it is tied to.
  { method: "startNetworkLogger", deps: GL, init: GL_INIT, call: `${G}Gleap.startNetworkLogger();\n` },
  { method: "NetworkLogger.setEnabled", deps: IB, init: IB_INIT, call: `import { NetworkLogger } from "instabug-reactnative";\nNetworkLogger.setEnabled(true);\n` },
  { method: "addPlugin", deps: SP_FORM, init: SP_ADD_INIT, call: `import { addPlugin } from "@snowplow/browser-tracker";\nimport { FormTrackingPlugin } from "@snowplow/browser-plugin-form-tracking";\naddPlugin({ plugin: FormTrackingPlugin() });\n` },
];

/**
 * Places where the link is broken: out of every entry's reach, or reached only from an entry that
 * never loads the init. `main` is the import path back to src/main.js; `more` adds the page or
 * entry; `pkg` adds to package.json. For a call on an instance the init file exports (the call's
 * file imports the init's file) only the unreached places break the link: any entry that loads the
 * call's file then loads the init too.
 */
interface Broken {
  label: string;
  file: string;
  main: string;
  more?: Record<string, string>;
  pkg?: Record<string, unknown>;
  unreached: boolean;
  /**
   * The call's file is known not to run with the init (a test, or a page, script or app whose
   * entries never load the init): it neither raises nor lowers the init.
   */
  apart: boolean;
}
const page = (src: string): string => `<!doctype html><script type="module" src="${src}"></script>\n`;
const BROKEN: readonly Broken[] = [
  { label: "a file nothing imports", file: "src/tools/debug.js", main: "../main.js", unreached: true, apart: false },
  { label: "a test", file: "src/__tests__/replay.test.js", main: "../main.js", unreached: true, apart: true },
  { label: "a test setup file", file: "src/setupTests.js", main: "./main.js", unreached: true, apart: false },
  { label: "an example page", file: "examples/demo.js", main: "../src/main.js", more: { "examples/index.html": page("./demo.js") }, unreached: false, apart: true },
  { label: "a docs page", file: "docs/rec.js", main: "../src/main.js", more: { "docs/index.html": page("./rec.js") }, unreached: false, apart: true },
  { label: "a public debug page", file: "public/rec.js", main: "../src/main.js", more: { "public/debug.html": page("./rec.js") }, unreached: false, apart: true },
  { label: "a second page of a multi-page app", file: "src/admin.js", main: "./main.js", more: { "index.html": page("/src/main.js"), "admin.html": page("/src/admin.js") }, unreached: false, apart: true },
  { label: "a bin script", file: "scripts/smoke.js", main: "../src/main.js", pkg: { bin: { smoke: "scripts/smoke.js" } }, unreached: false, apart: true },
];

/** One app with extra files and package.json fields. */
function appWith(deps: Record<string, string>, main: string, more: Record<string, string>, pkg: Record<string, unknown> = {}): ScanReport {
  return scanFiles({
    "package.json": JSON.stringify({ name: "app", private: true, main: "src/main.js", dependencies: deps, ...pkg }),
    "package-lock.json": lock(deps),
    "src/main.js": main,
    ...more,
  });
}

const withMain = (call: string, main: string): string => call.replace("{MAIN}", main);
/**
 * A linked call runs after the init: the entry src/index.js imports the init's file, then the call's
 * file (an import runs before the module that imports it, so `import "./late.js"` above the init in
 * the init's own file runs the call first).
 */
const ENTRY_PKG = { main: "src/index.js" };
/** The file that holds the call in the linked tree (AFTER). */
const LINKED_CALL_FILE = "src/late.js";
const AFTER = (call: string): Record<string, string> => ({ "src/index.js": `import "./main.js";\nimport "./late.js";\n`, "src/late.js": withMain(call, "./main.js") });
const key = (f: Finding): string => `${f.location.file} ${f.concern}`;
const byKey = (r: ScanReport, prefix = ""): Map<string, Finding> => new Map(r.findings.filter((f) => f.location.file.startsWith(prefix)).map((f) => [key(f), f]));
const view = (r: ScanReport, prefix = ""): string[] => r.findings.filter((f) => f.location.file.startsWith(prefix)).map((f) => `${key(f)} ${f.effective?.state} ${f.certainty}`).sort();

/** Every finding of `moved` is at most as certain as the same concern without the call; a new one is never high. */
function neverRaises(moved: ScanReport, none: ScanReport, label: string, prefix = ""): void {
  const before = byKey(none, prefix);
  const after = byKey(moved, prefix);
  for (const [k, f] of after) {
    const b = before.get(k);
    if (b === undefined) expect([label, k, HIGH.has(f.certainty)]).toEqual([label, k, false]);
    else expect([label, k, rank(f.certainty) >= rank(b.certainty)]).toEqual([label, k, true]);
  }
  // An untied mention lowers; it never hides what the init's own code shows.
  for (const k of before.keys()) expect([label, k, after.has(k)]).toEqual([label, k, true]);
}

/**
 * breaking the link only lowers certainty. Every finding of the linked tree
 * is still reported at its location, never more certain; every exposed one is still exposed, at its
 * location or at the call's own site; a finding at the call's own site is never high.
 */
function onlyCertaintyChanges(linked: ScanReport, broken: ScanReport, callFile: string, label: string, apart = false): void {
  const after = byKey(broken);
  for (const f of linked.findings) {
    const k = key(f);
    // A finding the linked tree places at its call (an integration's unset default sits at the
    // integration's call) is looked for at the broken tree's call: the call moved, not the finding.
    const g = after.get(f.location.file === LINKED_CALL_FILE ? `${callFile} ${f.concern}` : k);
    // A call known not to run with the init neither raises nor lowers it: what the linked tree
    // showed there because of the call may go (the init reads as without the call, see
    // neverLowers); its value stays at the call's own site (below).
    if (!apart || f.location.file === callFile || f.location.file === LINKED_CALL_FILE) expect([label, k, g !== undefined]).toEqual([label, k, true]);
    if (g !== undefined) expect([label, k, rank(g.certainty) >= rank(f.certainty)]).toEqual([label, k, true]);
    if (f.effective?.state !== "exposed") continue;
    const still = broken.findings.some((x) => x.concern === f.concern && x.effective?.state === "exposed" && (x.location.file === f.location.file || x.location.file === callFile));
    expect([label, k, "still exposed", still]).toEqual([label, k, "still exposed", true]);
  }
  for (const x of broken.findings.filter((y) => y.location.file === callFile)) expect([label, key(x), HIGH.has(x.certainty)]).toEqual([label, key(x), false]);
}

/** A call known not to run with the init leaves the init's findings exactly as without the call. */
function neverLowers(moved: ScanReport, none: ScanReport, at: string, label: string): void {
  const pick = (r: ScanReport): string[] => view(r).filter((x) => x.startsWith(`${at} `));
  expect([label, pick(moved)]).toEqual([label, pick(none)]);
}

/** Whether a finding located in `at` cites `file` (an init's findings never cite a call that does not count for it). */
const cites = (r: ScanReport, at: string, file: string): boolean => r.findings.some((f) => f.location.file === at && JSON.stringify(f.effective?.provenance ?? []).includes(file));

const stripImport = (call: string): string => call.replace(/^import .*\n/, "");

describe("property: breaking the link between a later call and the init only lowers certainty", () => {
  for (const k of KINDS) {
    describe(`${k.method}`, () => {
      const none = app(k.deps, k.init);
      const linked = k.sameFileOnly ? app(k.deps, `${k.init}${stripImport(k.call)}`) : appWith(k.deps, k.init, AFTER(k.call), ENTRY_PKG);
      it(k.sameFileOnly ? "in the init's own file, the call is evidence: it changes what is reported" : "in a shipped file the entry imports, the call is evidence: it changes what is reported", () => {
        expect(view(linked)).not.toEqual(view(none));
      });
      for (const place of BROKEN.filter((p) => k.sameFileOnly !== true || p.unreached)) {
        it(`in ${place.label} (${place.file}): only certainty changes, nothing is more certain than without the call, the init never cites it`, () => {
          const moved = appWith(k.deps, k.init, { ...place.more, [place.file]: withMain(k.call, place.main), "src/index.js": `import "./main.js";\n` }, { ...ENTRY_PKG, ...place.pkg });
          // The linked tree with the same page or entry, so that only the link differs. A call on
          // an imported instance: the same call in a shipped file the entry imports (the own-file
          // control above shows it is evidence there; in another file a call of start or flush is
          // not read at all, linked or not).
          const linkedHere = appWith(k.deps, k.init, { ...place.more, [place.file]: "export {};\n", ...AFTER(k.call) }, { ...ENTRY_PKG, ...place.pkg });
          neverRaises(moved, none, place.file);
          onlyCertaintyChanges(linkedHere, moved, place.file, place.file, place.apart);
          if (place.apart) neverLowers(moved, none, "src/main.js", place.file);
          expect(cites(moved, "src/main.js", place.file)).toBe(false);
        });
      }
      if (k.sameFileOnly !== true) {
        it("with no entry at all: only certainty changes", () => {
          const files = { "src/main.js": k.init, ...AFTER(k.call) };
          const noEntry = scanFiles({ "package.json": JSON.stringify({ name: "app", private: true, dependencies: k.deps }), "package-lock.json": lock(k.deps), ...files });
          const withEntry = scanFiles({ "package.json": JSON.stringify({ name: "app", private: true, main: "src/index.js", dependencies: k.deps }), "package-lock.json": lock(k.deps), ...files });
          onlyCertaintyChanges(withEntry, noEntry, "src/late.js", "no entry");
        });
        it("in another app of a monorepo (its entry never loads the init): only certainty changes", () => {
          const call = withMain(k.call, "../../web/src/main.js");
          const monoNone = monorepo(k.deps, k.init, {});
          const monoIn = monorepo(k.deps, k.init, {
            "apps/web/package.json": JSON.stringify({ name: "web", private: true, main: "src/index.js", dependencies: k.deps }),
            "apps/web/src/index.js": `import "./main.js";\nimport "./late.js";\n`,
            "apps/web/src/late.js": withMain(k.call, "./main.js"),
          });
          const monoOut = monorepo(k.deps, k.init, { "apps/admin/src/late.js": call });
          expect(view(monoIn, "apps/web/")).not.toEqual(view(monoNone, "apps/web/"));
          neverRaises(monoOut, monoNone, "apps/admin/src/late.js", "apps/web/");
          expect(cites(monoOut, "apps/web/src/main.js", "apps/admin/")).toBe(false);
          onlyCertaintyChanges(monoIn, monoOut, "apps/admin/src/late.js", "another app", true);
          neverLowers(monoOut, monoNone, "apps/web/src/main.js", "another app");
        });
      }
    });
  }

  it("covers every later call the knowledge base names for the vendors with a machine init shape", () => {
    const kb = loadKnowledgeBase();
    const covered = new Set(KINDS.map((k) => k.method));
    const named = new Set<string>();
    for (const v of kb.vendors.filter((x) => x.initShapes.some((s) => s.match !== undefined && s.match !== null))) {
      for (const s of v.initShapes) {
        const m = s.match as { kind?: string; role?: string; exportPaths?: string[][] } | undefined;
        if (m?.role === "later") for (const p of m.exportPaths ?? []) if (p.length > 0) named.add(p[p.length - 1] as string);
      }
      for (const o of v.options) for (const l of [o.locate ?? []].flat()) if (l.in === "later-call") named.add(l.method);
      for (const g of v.sdkGates ?? []) for (const l of g.liftedBy ?? []) if ("laterCall" in l) named.add(l.laterCall);
    }
    // A method that holds only when it runs before the init (OptionLocator.before: the Google tag's
    // consent default) is never tied when it runs after it, so this after-the-init property does not
    // describe it; its tie is checked by the fixtures CN-001/google-tag/hit-denied-default (x4).
    const beforeOnly = new Set(kb.vendors.flatMap((v) => v.options.flatMap((o) => (o.locate ?? []).filter((l) => l.in === "later-call" && l.before !== undefined).map((l) => (l as { method: string }).method))));
    expect([...named].filter((n) => !covered.has(n) && !beforeOnly.has(n)).sort()).toEqual([]);
  });
});

describe("a start call in code the shipped app does not run gives the init nothing at a high certainty", () => {
  const main = `${S}Sentry.init({\n  dsn: "${DSN}",\n  replaysSessionSampleRate: 0,\n  integrations: [Sentry.replayIntegration({ maskAllText: false, maskAllInputs: false })],\n});\n`;
  const start = `${S}export function go() { Sentry.getReplay()?.start(); }\ngo();\n`;
  const places = [
    "src/setupTests.js",
    "jest.setup.js",
    "vitest.setup.ts",
    "src/test-utils/replay.js",
    "src/testUtils.js",
    "src/mock/replay.js",
    "storybook/preview.js",
    "examples/demo.js",
    "scripts/smoke.js",
    "docs/snippet.js",
    "playwright.config.ts",
    "src/__tests__/helpers.js",
  ];
  for (const place of places) {
    it(`${place}: the unmasked text is still reported, at "could not resolve", and CI is not failed by it`, () => {
      const r = app(SB, main, { [place]: start });
      const at = (file: string, concern: string) => r.findings.find((f) => f.location.file === file && f.concern === concern);
      const text = at("src/main.js", "replay.text");
      expect([text?.effective?.state, text?.certainty]).toEqual(["exposed", "unresolved"]);
      for (const f of r.findings.filter((x) => x.concern.startsWith("replay."))) expect([f.concern, HIGH.has(f.certainty)]).toEqual([f.concern, false]);
      expect(cites(r, "src/main.js", place)).toBe(false);
      expect(at("src/main.js", "replay.enabled")?.enablement?.replay).not.toBe("possible");
      // The start call is reported where it is written, tied to no init.
      const own = at(place, "replay.enabled");
      expect([own?.effective?.state, own?.certainty]).toEqual(["exposed", "unresolved"]);
      expect(own?.effective?.provenance.some((p) => p.kind === "unresolved" && p.reason.startsWith("not tied to an init found in this project"))).toBe(true);
    });
  }
  it("control: the start call at the top level of a file the entry imports after the init's file does make it record, at code", () => {
    const r = appWith(SB, main, { "src/index.js": `import "./main.js";\nimport "./late.js";\n`, "src/late.js": `${S}Sentry.getReplay()?.start();\n` }, ENTRY_PKG);
    const text = r.findings.find((f) => f.concern === "replay.text");
    expect([text?.effective?.state, text?.certainty, text?.enablement?.replay]).toEqual(["exposed", "code", "possible"]);
  });
  it("the same start inside a function (go() called at load) never raises certainty", () => {
    const r = app(SB, `import "./late.js";\n${main}`, { "src/late.js": start });
    const text = r.findings.find((f) => f.location.file === "src/main.js" && f.concern === "replay.text");
    expect([text?.effective?.state, text?.certainty]).toEqual(["exposed", "unresolved"]);
    const own = r.findings.find((f) => f.location.file === "src/late.js" && f.concern === "replay.enabled");
    expect([own?.effective?.state, own?.certainty, own?.conditions.map((c) => `${c.kind} ${c.text}`)]).toEqual(["exposed", "unresolved", ["function go"]]);
    expect(JSON.stringify(text?.effective?.provenance)).toContain("runs only when go runs");
  });
  it("exit code: with the start call only in a test setup file, no replay finding fails CI", () => {
    const r = app(SB, main, { "src/setupTests.js": start });
    const replayOnly = r.findings.filter((f) => f.concern.startsWith("replay."));
    expect(exitCodeFor(replayOnly, "note", [EVERY_SETTING])).toBe(0);
  });
});

describe("another app of a monorepo is another project", () => {
  const web0 = `${S}Sentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 0, integrations: [Sentry.replayIntegration({ maskAllText: false, maskAllInputs: false })] });\n`;
  it("a start call in apps/admin does not make apps/web (rates 0, no start of its own) record", () => {
    const r = scanFiles({
      "package.json": JSON.stringify({ name: "monorepo", private: true, main: "index.js" }),
      "index.js": "",
      "package-lock.json": lock(SB),
      "apps/web/package.json": JSON.stringify({ name: "web", main: "src/main.js", dependencies: SB }),
      "apps/web/src/main.js": web0,
      "apps/admin/package.json": JSON.stringify({ name: "admin", main: "src/main.js", dependencies: SB }),
      "apps/admin/src/main.js": `${S}Sentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 0, integrations: [Sentry.replayIntegration()] });\nSentry.getReplay()?.start();\n`,
    });
    const web = r.findings.filter((f) => f.location.file === "apps/web/src/main.js");
    const admin = r.findings.filter((f) => f.location.file === "apps/admin/src/main.js");
    expect(web.find((f) => f.concern === "replay.text")?.certainty).toBe("unresolved");
    for (const f of web.filter((x) => x.concern.startsWith("replay."))) expect([f.concern, HIGH.has(f.certainty)]).toEqual([f.concern, false]);
    // admin's own start, in admin's own entry, still counts for admin.
    expect(admin.find((f) => f.concern === "replay.enabled")?.enablement?.replay).toBe("possible");
  });
  const twoApps = (deps: Record<string, string>, web: string, admin: string): ScanReport =>
    scanFiles({
      "package.json": JSON.stringify({ name: "monorepo", private: true, main: "index.js" }),
      "index.js": "",
      "package-lock.json": lock(deps),
      "apps/web/package.json": JSON.stringify({ name: "web", main: "src/main.js", dependencies: deps }),
      "apps/web/src/main.js": web,
      "apps/admin/package.json": JSON.stringify({ name: "admin", main: "src/main.js", dependencies: deps }),
      "apps/admin/src/main.js": admin,
    });
  it("an unmasked recorder lazily added in apps/admin is not apps/web's value; admin's own init gets it", () => {
    const web = `${S}Sentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 1, integrations: [Sentry.replayIntegration()] });\n`;
    const admin = `${S}Sentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 1 });\n`;
    const r = twoApps(SB, web, `${admin}Sentry.addIntegration(Sentry.replayIntegration({ maskAllText: false }));\n`);
    const none = twoApps(SB, web, admin);
    const webText = r.findings.find((f) => f.location.file === "apps/web/src/main.js" && f.concern === "replay.text");
    const adminText = r.findings.find((f) => f.location.file === "apps/admin/src/main.js" && f.concern === "replay.text");
    expect(webText?.effective?.state === "exposed" && HIGH.has(webText.certainty)).toBe(false);
    expect(JSON.stringify(webText?.effective?.provenance ?? [])).not.toContain("apps/admin/");
    expect([adminText?.effective?.state, adminText?.certainty]).toEqual(["exposed", "code"]);
    // Admin's file is known not to run with web's init (admin's entry never loads it): for web the
    // call neither raises nor lowers; web reads exactly as without the call.
    expect(view(r, "apps/web/")).toEqual(view(none, "apps/web/"));
  });
  it("values set_config supplies in apps/admin are not apps/web's; web reads as without the call", () => {
    const r = twoApps(PH, ph("session_recording: { maskAllInputs: true }"), `${ph("")}posthog.set_config({ session_recording: { maskAllInputs: false } });\n`);
    const none = twoApps(PH, ph("session_recording: { maskAllInputs: true }"), ph(""));
    const inputs = (file: string) => r.findings.find((f) => f.location.file === file && f.concern === "replay.inputs");
    expect(JSON.stringify(inputs("apps/web/src/main.js")?.effective?.provenance ?? [])).not.toContain("apps/admin/");
    expect(view(r, "apps/web/")).toEqual(view(none, "apps/web/"));
    expect(inputs("apps/admin/src/main.js")?.effective?.state).toBe("exposed");
  });
});

describe("words a reader can act on", () => {
  const inventoryText = (deps: Record<string, string>, main: string): { json: string; text: string } => {
    const root = tempDir("evidence-reach-inv-");
    dirs.push(root);
    writeTree(root, {
      "package.json": JSON.stringify({ name: "app", private: true, main: "src/main.js", dependencies: deps }),
      "package-lock.json": lock(deps),
      "src/main.js": main,
    });
    const report = runInventory({ target: root, config: defaultConfig(), experimental: false }).report;
    return { json: JSON.stringify(report), text: renderPrettyInventory(report, { color: false, elapsedMs: null }) };
  };
  const unnamed = `${S}import { makeThing } from "./thing.js";\nSentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 1, integrations: [makeThing()] });\n`;
  it("on 11.x the v7-only class is not named as something that may be built; on 7.x it still is", () => {
    const v11 = inventoryText({ "@sentry/browser": "11.17.0" }, unnamed);
    expect(v11.json).not.toContain("new Replay(...)");
    expect(v11.text).not.toContain("new Replay(...)");
    expect(v11.json).toContain("another integration that sets it may be built where its config cannot be read");
    const v7 = inventoryText({ "@sentry/browser": "7.120.3" }, unnamed);
    expect(v7.json).toContain("new Replay(...): may be built where its config cannot be read");
  });
  it("the vendor line keeps 'not known' (the SDK appears off) apart from 'only under a condition'", () => {
    const off = inventoryText(SB, `${S}Sentry.init({ dsn: "${DSN}", enabled: false });\n`).text;
    expect(off).toContain("starts when its code runs: not known");
    expect(off).not.toContain("only under a condition, or not known");
    const cond = inventoryText(SB, `${S}if (window.consent) {\n  Sentry.init({ dsn: "${DSN}" });\n}\n`).text;
    expect(cond).toContain("starts when its code runs: only under a condition");
    expect(cond).not.toContain("not known");
  });
});

describe("one entry must reach both files; a value is reported where it is written", () => {
  const recorder0 = `${S}Sentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 0, integrations: [Sentry.replayIntegration({ maskAllText: false })] });\n`;
  const start = `${S}Sentry.getReplay()?.start();\n`;
  const add = `${S}Sentry.addIntegration(Sentry.replayIntegration({ maskAllText: false }));\n`;
  const find = (r: ScanReport, file: string, concern: string) => r.findings.find((f) => f.location.file === file && f.concern === concern);
  const state = (f: Finding | undefined) => [f?.effective?.state, f?.certainty];

  it("NEW-E: a page under examples/ that never loads the init gives it nothing at code; the start is reported on its own, and CI passes", () => {
    const r = app(SB, recorder0, { "examples/index.html": `<!doctype html><script type="module" src="./rec.js"></script>\n`, "examples/rec.js": start });
    expect(state(find(r, "src/main.js", "replay.text"))).toEqual(["exposed", "unresolved"]);
    expect(state(find(r, "examples/rec.js", "replay.enabled"))).toEqual(["exposed", "unresolved"]);
    expect(exitCodeFor(r.findings.filter((f) => f.concern.startsWith("replay.")), "note", [EVERY_SETTING])).toBe(0);
  });
  it("NEW-E: the second page of a multi-page app (admin.html loads only src/admin.js) gives the init nothing at code", () => {
    const vite = { ...SB, vite: "7.1.0" };
    const r = scanFiles({
      "package.json": JSON.stringify({ name: "app", private: true, dependencies: vite }),
      "package-lock.json": lock(vite),
      "index.html": `<!doctype html><script type="module" src="/src/main.js"></script>\n`,
      "admin.html": `<!doctype html><script type="module" src="/src/admin.js"></script>\n`,
      "src/main.js": recorder0,
      "src/admin.js": start,
    });
    expect(state(find(r, "src/main.js", "replay.text"))).toEqual(["exposed", "unresolved"]);
    expect(state(find(r, "src/admin.js", "replay.enabled"))).toEqual(["exposed", "unresolved"]);
    expect(exitCodeFor(r.findings.filter((f) => f.concern.startsWith("replay.")), "note", [EVERY_SETTING])).toBe(0);
  });
  it("NEW-F: a shared package whose init a shipped app loads counts that app's call again (the app's entry reaches both)", () => {
    const r = scanFiles({
      "package.json": JSON.stringify({ name: "monorepo", private: true, workspaces: ["apps/*", "packages/*"] }),
      "package-lock.json": lock(SB),
      "packages/obs/package.json": JSON.stringify({ name: "obs", private: true, main: "src/index.js", dependencies: SB }),
      "packages/obs/src/index.js": `${S}Sentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 1 });\n`,
      "apps/web/package.json": JSON.stringify({ name: "web", private: true, main: "src/main.js", dependencies: SB }),
      "apps/web/src/main.js": `import "../../../packages/obs/src/index.js";\n${add}`,
    });
    expect(state(find(r, "packages/obs/src/index.js", "replay.text"))).toEqual(["exposed", "code"]);
  });
  it("NEW-F: an init under a nested package.json counts a call of the file that imports it", () => {
    const r = app(SB, `import "./legacy/sentry.js";\n${start}`, { "src/legacy/package.json": JSON.stringify({ type: "module" }), "src/legacy/sentry.js": recorder0 });
    expect(state(find(r, "src/legacy/sentry.js", "replay.enabled"))).toEqual(["exposed", "code"]);
  });
  it("NEW-F: with no entry found, a call that adds an unmasked recorder is reported where it is written, never turned unknown", () => {
    const cra = { ...SB, "react-scripts": "5.0.1" };
    const r = scanFiles({
      "package.json": JSON.stringify({ name: "app", private: true, dependencies: cra }),
      "package-lock.json": lock(cra),
      "src/sentry.js": `${S}Sentry.init({ dsn: "${DSN}", replaysSessionSampleRate: 1 });\n`,
      "src/index.js": `import "./sentry.js";\n${add}`,
    });
    const own = find(r, "src/index.js", "replay.text");
    expect(state(own)).toEqual(["exposed", "unresolved"]);
    expect(JSON.stringify(own?.effective?.provenance ?? [])).toContain("replay.maskAllText");
  });
  it("admin's program imports web's main (which runs web's init) and buffers on its instance: it counts for web", () => {
    // Round 4 expected this to stay untied (another project). One entry (admin's) reaches both files,
    // so the call runs with that init: counting it is right (the checker's correction of round 4's test).
    const r = scanFiles({
      "package.json": JSON.stringify({ name: "monorepo", private: true, workspaces: ["apps/*"] }),
      "package-lock.json": lock(SB),
      "apps/web/package.json": JSON.stringify({ name: "web", private: true, main: "src/main.js", dependencies: SB }),
      "apps/web/src/main.js": SENTRY_RATES_0,
      "apps/admin/package.json": JSON.stringify({ name: "admin", private: true, main: "src/main.js", dependencies: SB }),
      "apps/admin/src/main.js": `import "./late.js";\n`,
      "apps/admin/src/late.js": `import { replay } from "../../web/src/main.js";\nreplay.startBuffering();\n`,
    });
    expect(state(find(r, "apps/web/src/main.js", "replay.enabled"))).toEqual(["exposed", "code"]);
  });
  it("the terminal says why a call's own site is unresolved", () => {
    const root = tempDir("evidence-reach-own-");
    dirs.push(root);
    writeTree(root, {
      "package.json": JSON.stringify({ name: "app", private: true, main: "src/main.js", dependencies: SB }),
      "package-lock.json": lock(SB),
      "src/main.js": recorder0,
      "examples/index.html": `<!doctype html><script type="module" src="./rec.js"></script>\n`,
      "examples/rec.js": start,
    });
    const text = renderPrettyInventory(runInventory({ target: root, config: defaultConfig(), experimental: false }).report, { color: false, elapsedMs: null });
    expect(text).toContain("examples/rec.js:2");
    expect(text).toContain("not linked to an init found in this project");
  });
});
