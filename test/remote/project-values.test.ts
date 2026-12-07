// --resolve-remote: fetched settings take the path declared dashboard values take (src/effective,
// projectValue), so what caps a declared value caps a fetched one; a sample rate of 0 the SDK acts on is
// recording off; a --posthog-token key is never used for a setup whose code holds another project key;
// a value written in code that the SDK takes `?? the project's` (null, undefined, a rate it discards) is
// read as unset; recording off in the project is said so on the setup line, and recording the code
// itself turns off is said as the code's, whatever the project says.
//
// No test makes a request: every run is given its own GET (CliIo.remoteGet).

import { describe, expect, it } from "vitest";
import { mainWithRemote, type CliIo } from "../../src/cli/main.ts";
import { US_ASSETS } from "../../src/remote/plan.ts";
import type { RemoteGet, RemoteResponse } from "../../src/remote/fetch.ts";
import { fakeIo } from "../cli/reports.ts";
import { tempDir, writeTree, type TreeSpec } from "../harness/tree.ts";

const KEY = "phc_testKeyAbCdEfGhIjKlMnOpQrStUvWxYz0123456789";
const CLI = "phc_cliKeyQwErTyUiOpAsDfGhJkLzXcVbNm0123456789";

function tree(init: string, opts: { version?: string; declared?: Record<string, string>; extra?: TreeSpec } = {}): string {
  const version = opts.version ?? "1.454.4";
  const root = tempDir("project-values");
  writeTree(root, {
    "package.json": JSON.stringify({ name: "shop", version: "1.0.0", private: true, dependencies: { "posthog-js": version } }),
    "package-lock.json": JSON.stringify({ name: "shop", lockfileVersion: 3, packages: { "": { name: "shop", dependencies: { "posthog-js": version } }, "node_modules/posthog-js": { version } } }),
    "index.html": `<!doctype html>\n<html><body>\n<script type="module">\nimport posthog from "posthog-js";\n${init}\n</script>\n</body></html>\n`,
    ...(opts.declared === undefined ? {} : { "settings.json": JSON.stringify({ declared: { dashboard: { posthog: opts.declared } } }) }),
    ...(opts.extra ?? {}),
  });
  return root;
}

const settings = (sessionRecording: unknown): RemoteResponse => ({ status: 200, text: async () => JSON.stringify({ sessionRecording }) });

function recorder(sessionRecording: unknown): { get: RemoteGet; urls: string[] } {
  const urls: string[] = [];
  return { urls, get: async (url) => (urls.push(url), settings(sessionRecording)) };
}

interface Run {
  code: number;
  findings: { ruleId: string; certainty: string; facts: string[]; inferences: string[] }[];
}

async function scan(root: string, args: readonly string[], get: RemoteGet = recorder(false).get): Promise<Run> {
  const io = fakeIo({ remoteGet: get, clock: () => new Date("2026-12-05T09:30:00.000Z") } as Partial<CliIo>);
  const code = await mainWithRemote(["scan", "--target", root, "--format", "json", ...args], io);
  const json = JSON.parse(io.out) as { findings: { ruleId: string; certainty: string; message: { facts: string[]; inferences: { text: string }[] } }[] };
  return { code, findings: json.findings.map((f) => ({ ruleId: f.ruleId, certainty: f.certainty, facts: f.message.facts, inferences: f.message.inferences.map((i) => i.text) })) };
}

const fetched = async (root: string, sessionRecording: unknown, extra: readonly string[] = []): Promise<Run> => scan(root, ["--resolve-remote", ...extra], recorder(sessionRecording).get);
const declaredRun = async (root: string): Promise<Run> => scan(root, ["--config", `${root}/settings.json`]);
const PROVEN = ["code", "sdk-default", "remote"];
const proven = (r: Run): string[] => r.findings.filter((f) => ["code", "sdk-default", "remote"].includes(f.certainty)).map((f) => `${f.ruleId}@${f.certainty}`);

// Every setting a fetched answer can carry, written as declared dashboard values.
const RISKY_PROJECT = {
  masking: { maskAllInputs: false, maskTextSelector: "", blockSelector: "", maskAllElementAttributes: false },
  sampleRate: "1",
  consoleLogRecordingEnabled: true,
  networkPayloadCapture: { recordHeaders: true, recordBody: true },
};
const RISKY_DECLARED = {
  disable_session_recording: "false",
  "replay.maskAllInputs": "false",
  "replay.maskTextSelector": "",
  "replay.blockSelector": "",
  "replay.maskAllElementAttributes": "false",
  "replay.sampleRate": "1",
  enable_recording_console_log: "true",
  "replay.recordHeaders": "true",
  "replay.recordBody": "true",
};

describe("K3: code the scan cannot read caps a project value, declared or fetched alike", () => {
  for (const [what, init] of [
    ["a later set_config with an unread argument", `posthog.init("${KEY}", {});\nposthog.set_config(window.cfg);`],
    ["a later set_config spreading an unread object", `posthog.init("${KEY}", {});\nposthog.set_config({ ...window.cfg });`],
    ["a set_config with an unread argument in the loaded callback", `posthog.init("${KEY}", { loaded: (ph) => ph.set_config(window.cfg) });`],
    ["an unread spread in the init options", `posthog.init("${KEY}", { ...window.cfg });`],
  ] as const) {
    it(`${what}: nothing fails CI, fetched or declared`, async () => {
      const root = tree(init, { declared: RISKY_DECLARED });
      const remote = await fetched(root, RISKY_PROJECT);
      const declared = await declaredRun(root);
      expect(proven(remote)).toEqual([]);
      expect(remote.code).toBe(0);
      expect(proven(declared)).toEqual([]);
      expect(declared.code).toBe(0);
    });
  }

  it("read in full, the same project values fail CI, fetched and declared alike", async () => {
    const root = tree(`posthog.init("${KEY}", {});`, { declared: RISKY_DECLARED });
    const remote = await fetched(root, RISKY_PROJECT);
    const declared = await declaredRun(root);
    expect(remote.code).toBe(1);
    expect(declared.code).toBe(1);
    expect(proven(remote).map((f) => f.replace("@remote", "@code"))).toEqual(proven(declared));
  });
});

describe("K2: a sample rate of 0 the SDK acts on is recording off", () => {
  for (const version of ["1.300.0", "1.356.2", "1.357.0", "1.454.4"]) {
    it(`the project's rate "0.00" at ${version}: lowered, listed as recording off, nothing fails CI`, async () => {
      const root = tree(`posthog.init("${KEY}", {});`, { version });
      const run = await fetched(root, { masking: null, sampleRate: "0.00" });
      expect(run.code).toBe(0);
      expect(proven(run)).toEqual([]);
      expect(run.findings.length).toBeGreaterThan(0);
      for (const f of run.findings) expect(f.inferences.join("\n")).toContain("Recording off in the project: a sample rate of 0 (fetched 2026-12-05T09:30:00Z)");
    });
  }

  it("a declared rate of 0 with recording declared on: lowered the same way", async () => {
    const root = tree(`posthog.init("${KEY}", {});`, { declared: { disable_session_recording: "false", "replay.sampleRate": "0" } });
    const run = await declaredRun(root);
    expect(run.code).toBe(0);
    expect(proven(run)).toEqual([]);
  });

  it("the code's rate of 0 wins over the project's from posthog-js 1.357.0: lowered", async () => {
    const root = tree(`posthog.init("${KEY}", { session_recording: { sampleRate: 0 } });`);
    const run = await fetched(root, { masking: null, sampleRate: "1" });
    expect(run.code).toBe(0);
    expect(proven(run)).toEqual([]);
  });

  it("the code's rate of 1 wins over the project's 0.10: the note names no project rate", async () => {
    const root = tree(`posthog.init("${KEY}", { session_recording: { sampleRate: 1 } });`);
    const run = await fetched(root, { masking: null, sampleRate: "0.10" });
    expect(run.code).toBe(1);
    const said = run.findings.flatMap((f) => [...f.facts, ...f.inferences]).join("\n");
    expect(said).not.toContain("sample rate of 0.1");
  });

  it("before posthog-js 1.357.0 the code's rate does not win: the project's 0 is recording off", async () => {
    const root = tree(`posthog.init("${KEY}", { session_recording: { sampleRate: 1 } });`, { version: "1.356.2" });
    const run = await fetched(root, { masking: null, sampleRate: 0 });
    expect(run.code).toBe(0);
    expect(proven(run)).toEqual([]);
  });
});

describe("K1: a --posthog-token key is used only where the code holds no project key the scan reaches", () => {
  for (const [what, init, extra] of [
    ["a let", `let k = "${KEY}";\nposthog.init(k, {});`, {}],
    ["an import", 'import { PH } from "./keys.js";\nposthog.init(PH, {});', { "keys.js": `export const PH = "${KEY}";\n` }],
    ["an object property", `const cfg = { key: "${KEY}" };\nposthog.init(cfg.key, {});`, {}],
    ["a fallback", `posthog.init(window.k || "${KEY}", {});`, {}],
  ] as const) {
    it(`${what}: the command line's key is not asked for, and nothing is raised`, async () => {
      const root = tree(init, { extra: extra as TreeSpec });
      const { get, urls } = recorder({ masking: null });
      const run = await scan(root, ["--resolve-remote", "--posthog-token", CLI], get);
      expect(urls).not.toContain(`${US_ASSETS}/array/${CLI}/config`);
      expect(run.findings.filter((f) => f.certainty === "remote")).toEqual([]);
      expect(run.code).toBe(0);
    });
  }

  it("a setup whose key the scan does not reach at all takes the one command-line key", async () => {
    const root = tree("posthog.init(window.k, {});");
    const { get, urls } = recorder({ masking: null });
    await scan(root, ["--resolve-remote", "--posthog-token", CLI], get);
    expect(urls).toEqual([`${US_ASSETS}/array/${CLI}/config`]);
  });
});

describe("B1: a value written in code that the SDK takes `?? the project's` is read as unset (code-wins-per-field rows)", () => {
  // posthog-js 1.457.1 session-recording.js:298-300 (1.357.0 :164-166): `_validateSampleRate(local) ??
  // remote`, and _validateSampleRate (:278-287; 1.357.0 :144-153) gives null for a nullish rate or one that
  // is not a number in 0..1 (text read with parseFloat).
  for (const written of ["null", "undefined", "2", "-0.5", '"none"']) {
    it(`sampleRate: ${written} at 1.454.4, the project's "0.00": recording off, fetched and declared alike`, async () => {
      const root = tree(`posthog.init("${KEY}", { session_recording: { sampleRate: ${written} } });`, { declared: { disable_session_recording: "false", "replay.sampleRate": "0" } });
      const remote = await fetched(root, { masking: null, sampleRate: "0.00" });
      expect(remote.code).toBe(0);
      expect(proven(remote)).toEqual([]);
      for (const f of remote.findings) expect(f.inferences.join("\n")).toContain("Recording off in the project: a sample rate of 0 (fetched 2026-12-05T09:30:00Z)");
      const declared = await declaredRun(root);
      expect(declared.code).toBe(0);
      expect(proven(declared)).toEqual([]);
    });
  }

  it("sampleRate: 2 with the project's 0.20: the note names the project's rate, the one the SDK acts on", async () => {
    const root = tree(`posthog.init("${KEY}", { session_recording: { sampleRate: 2 } });`);
    const run = await fetched(root, { masking: null, sampleRate: "0.20" });
    const said = run.findings.flatMap((f) => [...f.facts, ...f.inferences]).join("\n");
    expect(said).toContain("a sample rate of 0.2");
  });

  it("sampleRate: 0.5 written as text is a rate the SDK takes (parseFloat): it wins over the project's 0", async () => {
    const root = tree(`posthog.init("${KEY}", { session_recording: { sampleRate: "0.5" } });`);
    const run = await fetched(root, { masking: null, sampleRate: "0.00" });
    expect(run.code).toBe(1);
  });

  // 1.457.1 lazy-loaded-session-recorder.js:639 (1.300.0 :383): `client ?? server` for maskTextSelector.
  it("maskTextSelector: null with the project's \"*\": text masked by the project, SR-001 is not raised", async () => {
    const root = tree(`posthog.init("${KEY}", { session_recording: { maskTextSelector: null } });`, { declared: { disable_session_recording: "false", "replay.maskTextSelector": "*" } });
    const remote = await fetched(root, { masking: { maskTextSelector: "*" } });
    expect(proven(remote).filter((f) => f.startsWith("SR-001@"))).toEqual([]);
    const declared = await declaredRun(root);
    expect(proven(declared).filter((f) => f.startsWith("SR-001@"))).toEqual([]);
  });

  // 1.457.1 lazy-loaded-session-recorder.js:638: `client ?? server` for maskAllInputs.
  it("maskAllInputs: null with the project's false: inputs recorded as the project says, SR-002 raised", async () => {
    const root = tree(`posthog.init("${KEY}", { session_recording: { maskAllInputs: null } });`, { declared: { disable_session_recording: "false", "replay.maskAllInputs": "false" } });
    const remote = await fetched(root, { masking: { maskAllInputs: false } });
    expect(proven(remote)).toContain("SR-002@remote");
    const declared = await declaredRun(root);
    expect(proven(declared).filter((f) => f.startsWith("SR-002@"))).toHaveLength(1);
  });

  // 1.457.1 lazy-loaded-session-recorder.js:735-737: `client ?? !!server` for console logs.
  it("enable_recording_console_log: null with the project's true: console output recorded, SR-007 raised", async () => {
    const root = tree(`posthog.init("${KEY}", { enable_recording_console_log: null });`, { declared: { disable_session_recording: "false", enable_recording_console_log: "true" } });
    const remote = await fetched(root, { masking: null, consoleLogRecordingEnabled: true });
    expect(proven(remote)).toContain("SR-007@remote");
    const declared = await declaredRun(root);
    expect(proven(declared).filter((f) => f.startsWith("SR-007@"))).toHaveLength(1);
  });

  it("a version older than the row's `since` reads the code's value alone: maskTextSelector: null at 1.200.0 stays as written", async () => {
    const root = tree(`posthog.init("${KEY}", { session_recording: { maskTextSelector: null } });`, { version: "1.200.0", declared: { disable_session_recording: "false", "replay.maskTextSelector": "*" } });
    const run = await declaredRun(root);
    expect(proven(run).filter((f) => f.startsWith("SR-001@"))).toHaveLength(1);
  });
});

describe("B2: recording off in the project is said so on the setup line, never \"appears off in code\"", () => {
  const setupLine = (out: string): string => out.split("\n").find((l) => l.includes("replay:")) ?? "";
  const render = async (root: string, args: readonly string[], format: "pretty" | "md", get: RemoteGet = recorder(false).get): Promise<string> => {
    const io = fakeIo({ remoteGet: get, clock: () => new Date("2026-12-05T09:30:00.000Z") } as Partial<CliIo>);
    await mainWithRemote(["scan", "--target", root, "--format", format, ...args], io);
    return io.out;
  };

  for (const [what, declared, why] of [
    ["the switch declared off", { disable_session_recording: "true" }, ""],
    ["a declared rate of 0", { "replay.sampleRate": "0" }, ": a sample rate of 0"],
  ] as const) {
    for (const format of ["pretty", "md"] as const) {
      it(`${what} (${format})`, async () => {
        const root = tree(`posthog.init("${KEY}", {});`, { declared });
        const line = setupLine(await render(root, ["--config", `${root}/settings.json`], format));
        expect(line).toContain(`replay: recording off in the project${why} as declared (`);
        expect(line).not.toContain("appears off in code");
      });
    }
  }

  it("fetched: the time it was fetched (pretty and md)", async () => {
    const root = tree(`posthog.init("${KEY}", {});`);
    for (const format of ["pretty", "md"] as const) {
      const line = setupLine(await render(root, ["--resolve-remote"], format, recorder({ masking: null, sampleRate: "0" }).get));
      expect(line).toContain("replay: recording off in the project: a sample rate of 0 (fetched 2026-12-05T09:30:00Z)");
    }
  });

  it("the inventory's line for the setup says it too, with no \"appears off\" reason under it", async () => {
    const root = tree(`posthog.init("${KEY}", {});`, { declared: { "replay.sampleRate": "0" } });
    const io = fakeIo({} as Partial<CliIo>);
    await mainWithRemote(["inventory", "--target", root, "--config", `${root}/settings.json`], io);
    const sdkLine = io.out.split("\n").find((l) => l.includes("SDK: ")) ?? "";
    expect(sdkLine).toContain("replay: recording off in the project: a sample rate of 0 as declared (");
    expect(io.out).not.toContain("appears off");
  });

  it("a rate of 0 written in code still reads \"appears off in code\"", async () => {
    const root = tree(`posthog.init("${KEY}", { session_recording: { sampleRate: 0 } });`, { declared: { disable_session_recording: "false" } });
    const line = setupLine(await render(root, ["--config", `${root}/settings.json`], "pretty"));
    expect(line).toContain("replay: appears off in code");
  });
});

describe("RR6: recording turned off in code is said as code's, whatever the project says", () => {
  const PROJECT_SAYS = "project settings can turn it on with no change to the code";
  const out = async (cmd: "scan" | "inventory", root: string, args: readonly string[], format: "pretty" | "md" | null, get: RemoteGet): Promise<string> => {
    const io = fakeIo({ remoteGet: get, clock: () => new Date("2026-12-05T09:30:00.000Z") } as Partial<CliIo>);
    await mainWithRemote([cmd, "--target", root, ...(format === null ? [] : ["--format", format]), ...args], io);
    return io.out;
  };
  const replayLine = (text: string): string => text.split("\n").find((l) => l.includes("replay:")) ?? "";

  // The code's switch is kept by posthog-js whatever the project says (1.457.1 session-recording.js:151-153);
  // the code's rate wins from 1.357.0 (:300).
  const CODE_OFF = [
    ["disable_session_recording: true in the init", `posthog.init("${KEY}", { disable_session_recording: true });`],
    ["disable_session_recording: true in a later set_config", `posthog.init("${KEY}", {});\nposthog.set_config({ disable_session_recording: true });`],
    ["sampleRate: 0 in the init", `posthog.init("${KEY}", { session_recording: { sampleRate: 0 } });`],
  ] as const;
  const PROJECT_OFF = [
    ["the switch off", { disable_session_recording: "true" }, false],
    ["a sample rate of 0", { disable_session_recording: "false", "replay.sampleRate": "0" }, { masking: null, sampleRate: "0" }],
  ] as const;

  for (const [code, init] of CODE_OFF) {
    for (const [project, declared, answer] of PROJECT_OFF) {
      for (const how of ["declared", "fetched"] as const) {
        it(`${code}, the project's ${project} ${how}: "appears off in code" on every setup line, no finding says the project can turn it on`, async () => {
          const root = tree(init, how === "declared" ? { declared } : {});
          const args = how === "declared" ? ["--config", `${root}/settings.json`] : ["--resolve-remote"];
          const get = recorder(answer).get;
          for (const format of ["pretty", "md"] as const) {
            const text = await out("scan", root, [...args, "--verbose"], format, get);
            expect(replayLine(text)).toContain("replay: appears off in code");
            expect(replayLine(text)).not.toContain("in the project");
            expect(text).not.toContain(PROJECT_SAYS);
            expect(text).not.toContain("turned on in the project");
          }
          // The inventory reads declared values only (it fetches nothing).
          if (how === "declared") {
            const inventory = await out("inventory", root, args, null, get);
            expect(replayLine(inventory)).toContain("replay: appears off in code");
            expect(replayLine(inventory)).not.toContain("in the project");
          }
          // Findings and the exit code are what they were: listed, lowered, nothing fails CI.
          const run = how === "declared" ? await declaredRun(root) : await fetched(root, answer);
          expect(run.code).toBe(0);
          expect(proven(run)).toEqual([]);
          expect(run.findings.length).toBeGreaterThan(0);
          expect(run.findings.flatMap((f) => [...f.facts, ...f.inferences]).join("\n")).not.toContain(PROJECT_SAYS);
        });
      }
    }
  }

  // "Off in the project" where the code does not turn it off on every path, or may turn it on again.
  for (const [what, init] of [
    ["disable_session_recording: false in code", `posthog.init("${KEY}", { disable_session_recording: false });`],
    ["disable_session_recording only on one path", `posthog.init("${KEY}", { disable_session_recording: window.x ? true : undefined });`],
    ["a set_config off with a startSessionRecording call", `posthog.init("${KEY}", {});\nposthog.set_config({ disable_session_recording: true });\nposthog.startSessionRecording();`],
  ] as const) {
    it(`${what}, the project's switch off: still recording off in the project`, async () => {
      const root = tree(init, { declared: { disable_session_recording: "true" } });
      const text = await out("scan", root, ["--config", `${root}/settings.json`, "--verbose"], "pretty", recorder(false).get);
      expect(replayLine(text)).toContain("replay: recording off in the project as declared (");
      expect(text).toContain(PROJECT_SAYS);
    });
  }
});

describe("R1: maskAllInputs written null or undefined reaches the recorder as written, unless the SDK builds its masking", () => {
  // posthog-js 1.457.1 lazy-loaded-session-recorder.js: :2523 the recorder's default `maskAllInputs: true`;
  // :2546-2571 every written session_recording option is copied into the recorder's options as written
  // (null and undefined included); :628-651 `_masking` is undefined unless a masking field is set in code
  // (`client ?? server`) or present in the project's settings; :2624-2625 only then `?? true`. rrweb
  // (dist/recorder.js:1) masks every input only for `true`. At the row's `since`, 1.230.3
  // sessionrecording.js :790, :799-811, :322-336, :828-829 read the same.
  const WRITTEN = ["null", "undefined", "void 0"];
  const sr002 = (r: Run): string[] => r.findings.filter((f) => f.ruleId === "SR-002").map((f) => f.certainty);

  for (const version of ["1.230.3", "1.454.4", "1.457.1"]) {
    for (const written of WRITTEN) {
      for (const [what, answer] of [["no masking", { masking: null }], ["no masking field", {}]] as const) {
        it(`${written} at ${version}, the project fetched with ${what}: SR-002 at "remote", fails CI`, async () => {
          const root = tree(`posthog.init("${KEY}", { session_recording: { maskAllInputs: ${written} } });`, { version });
          const run = await fetched(root, answer);
          expect(sr002(run)).toEqual(["remote"]);
          expect(run.code).toBe(1);
        });
      }
    }
  }

  for (const version of ["1.230.3", "1.454.4", "1.457.1"]) {
    it(`null at ${version}, nothing fetched or declared: SR-002 listed as depending on the project settings`, async () => {
      const root = tree(`posthog.init("${KEY}", { session_recording: { maskAllInputs: null } });`, { version });
      const run = await scan(root, []);
      expect(sr002(run)).toEqual(["dashboard"]);
      expect(run.code).toBe(0);
    });
  }

  it("null with a text selector written in code: the SDK builds its masking and masks inputs (no SR-002), fetched or not", async () => {
    const root = tree(`posthog.init("${KEY}", { session_recording: { maskAllInputs: null, maskTextSelector: "*" } });`);
    expect(sr002(await fetched(root, { masking: null }))).toEqual([]);
    expect(sr002(await scan(root, []))).toEqual([]);
  });

  it("null with a project masking that has no maskAllInputs: the SDK builds its masking and masks inputs (no SR-002)", async () => {
    const root = tree(`posthog.init("${KEY}", { session_recording: { maskAllInputs: null } });`);
    expect(sr002(await fetched(root, { masking: { maskTextSelector: "*" } }))).toEqual([]);
  });

  it("null with a declared project value: the project's value decides (true: none; false: SR-002 at \"code\")", async () => {
    const on = tree(`posthog.init("${KEY}", { session_recording: { maskAllInputs: null } });`, { declared: { disable_session_recording: "false", "replay.maskAllInputs": "true" } });
    expect(sr002(await declaredRun(on))).toEqual([]);
    const off = tree(`posthog.init("${KEY}", { session_recording: { maskAllInputs: null } });`, { declared: { disable_session_recording: "false", "replay.maskAllInputs": "false" } });
    expect(sr002(await declaredRun(off)).filter((c) => PROVEN.includes(c))).toHaveLength(1);
  });

  it("nothing written: the recorder's default masks inputs, fetched with no masking (no SR-002)", async () => {
    const root = tree(`posthog.init("${KEY}", { session_recording: {} });`);
    expect(sr002(await fetched(root, { masking: null }))).toEqual([]);
  });
});

describe("R2: an empty text or media selector masks or blocks nothing", () => {
  // posthog-js 1.457.1 lazy-loaded-session-recorder.js:639-640 (`client ?? server` keeps ""), :2626-2627
  // (`?? undefined` keeps ""); rrweb in dist/recorder.js:1 masks text and blocks elements only `if(n)` for
  // the selector n: "" matches nothing.
  const of = (r: Run, rule: string): string[] => r.findings.filter((f) => f.ruleId === rule).map((f) => f.certainty);
  const provenOf = (r: Run, rule: string): string[] => of(r, rule).filter((c) => PROVEN.includes(c));

  for (const [option, rule, id] of [["maskTextSelector", "SR-001", "replay.maskTextSelector"], ["blockSelector", "SR-003", "replay.blockSelector"]] as const) {
    it(`${option}: null with the project's "": ${rule} proven, fetched and declared alike`, async () => {
      const root = tree(`posthog.init("${KEY}", { session_recording: { ${option}: null } });`, { declared: { disable_session_recording: "false", [id]: "" } });
      expect(of(await fetched(root, { masking: { maskAllInputs: true, [option]: "" } }), rule)).toEqual(["remote"]);
      expect(provenOf(await declaredRun(root), rule)).toHaveLength(1);
    });

    it(`${option}: "" written in code, recording declared on: ${rule} proven`, async () => {
      const root = tree(`posthog.init("${KEY}", { session_recording: { ${option}: "" } });`, { declared: { disable_session_recording: "false" } });
      expect(provenOf(await declaredRun(root), rule)).toHaveLength(1);
    });
  }

  it('maskTextSelector: "" in code wins over the project\'s "*": SR-001 at "code", fails CI', async () => {
    const root = tree(`posthog.init("${KEY}", { session_recording: { maskTextSelector: "" } });`);
    const run = await fetched(root, { masking: { maskAllInputs: true, maskTextSelector: "*" } });
    expect(provenOf(run, "SR-001")).toHaveLength(1);
    expect(run.code).toBe(1);
  });
});

describe("R4: a sample rate written as text is read with parseFloat, and a rate the SDK does not read is not shown", () => {
  // posthog-js 1.457.1 session-recording.js:278-287 (1.357.0 :144-153): `isNumber(rate) ? rate :
  // parseFloat(rate)`, then the range check; 1.356.2 session-recording.js:153: the project's rate read with
  // parseFloat, the code's not read at all (from 1.357.0 :164-166).
  const setupLine = async (root: string, args: readonly string[], get: RemoteGet = recorder(false).get): Promise<string> => {
    const io = fakeIo({ remoteGet: get, clock: () => new Date("2026-12-05T09:30:00.000Z") } as Partial<CliIo>);
    await mainWithRemote(["scan", "--target", root, "--format", "pretty", ...args], io);
    return io.out.split("\n").find((l) => l.includes("replay:")) ?? "";
  };

  for (const version of ["1.357.0", "1.454.4", "1.457.1"]) {
    it(`sampleRate: "0x1" in code at ${version}, the project on: a rate of 0, recording off in code, nothing fails CI`, async () => {
      const root = tree(`posthog.init("${KEY}", { session_recording: { sampleRate: "0x1" } });`, { version });
      const run = await fetched(root, { masking: null });
      expect(run.code).toBe(0);
      expect(proven(run)).toEqual([]);
      expect(run.findings.length).toBeGreaterThan(0);
      expect(await setupLine(root, ["--resolve-remote"], recorder({ masking: null }).get)).toContain("replay: appears off in code");
    });
  }

  it('the project\'s "0x1" at 1.356.2: a rate of 0, recording off in the project, nothing fails CI', async () => {
    const root = tree(`posthog.init("${KEY}", {});`, { version: "1.356.2" });
    const run = await fetched(root, { masking: null, sampleRate: "0x1" });
    expect(run.code).toBe(0);
    expect(proven(run)).toEqual([]);
  });

  it("a rate of 0 written in code at 1.356.2 (not read by that version) is not shown as the share of sessions", async () => {
    const root = tree(`posthog.init("${KEY}", { session_recording: { sampleRate: 0 } });`, { version: "1.356.2" });
    const off = await setupLine(root, []);
    expect(off).not.toContain("0 %");
    const on = await setupLine(root, ["--resolve-remote"], recorder({ masking: null }).get);
    expect(on).toContain("replay: on");
    expect(on).not.toContain("0 %");
  });

  it('"0x1" written in code is shown as the rate the SDK reads (0 %), not as set at run time', async () => {
    const root = tree(`posthog.init("${KEY}", { session_recording: { sampleRate: "0x1" } });`, { version: "1.457.1" });
    const line = await setupLine(root, []);
    expect(line).toContain("(0 % of sessions)");
    expect(line).not.toContain("set at run time");
  });
});
