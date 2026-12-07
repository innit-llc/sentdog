// --resolve-remote: the PostHog replay settings fetched with the public project key (src/remote).
//
// No test makes a request: every run is given its own GET (CliIo.remoteGet), which records the URLs
// asked and answers from the test. The cases: recording off, recording on with no project masking,
// recording on with project masking, a failed fetch (timeout, 404, not JSON), no key, a key from the
// environment; and: nothing is fetched when the feature is off, the configuration file turns it on,
// the key is masked in every format, an ambiguous key stays "depends on dashboard", the hint line,
// one request per key, and the one module that names the network function.

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { parse } from "@babel/parser";
import { describe, expect, it } from "vitest";
import { main, mainWithRemote, type CliIo } from "../../src/cli/main.ts";
import { CONFIG_FILE_NAME } from "../../src/name.ts";
import { basesForHost, EU_ASSETS, maskKey, US_ASSETS } from "../../src/remote/plan.ts";
import type { RemoteGet, RemoteResponse } from "../../src/remote/fetch.ts";
import { fakeIo, type FakeIo } from "../cli/reports.ts";
import { tempDir, writeTree, type TreeSpec } from "../harness/tree.ts";

const KEY = "phc_testKeyAbCdEfGhIjKlMnOpQrStUvWxYz0123456789";
const OTHER = "phc_otherKeyZyXwVuTsRqPoNmLkJiHgFeDcBa9876543210";

function tree(init: string, extra: TreeSpec = {}, version = "1.454.4"): string {
  const root = tempDir("remote");
  writeTree(root, {
    "package.json": JSON.stringify({ name: "shop", version: "1.0.0", private: true, dependencies: { "posthog-js": version } }),
    "package-lock.json": JSON.stringify({ name: "shop", lockfileVersion: 3, packages: { "": { name: "shop", dependencies: { "posthog-js": version } }, "node_modules/posthog-js": { version } } }),
    "index.html": `<!doctype html>\n<html><body>\n<script type="module">\nimport posthog from "posthog-js";\n${init}\n</script>\n</body></html>\n`,
    ...extra,
  });
  return root;
}

const reply = (status: number, body: string): RemoteResponse => ({ status, text: async () => body });

/** A GET that records each URL and answers with `answer(url)`. */
function recorder(answer: (url: string) => RemoteResponse | Promise<RemoteResponse>): { get: RemoteGet; urls: string[] } {
  const urls: string[] = [];
  return { urls, get: async (url) => (urls.push(url), answer(url)) };
}

const settings = (sessionRecording: unknown): RemoteResponse => reply(200, JSON.stringify({ sessionRecording, supportedCompression: ["gzip-js"] }));

async function scan(root: string, args: readonly string[], get: RemoteGet, env: Record<string, string> = {}): Promise<FakeIo & { code: number }> {
  const io = fakeIo({ env, remoteGet: get, clock: () => new Date("2026-12-04T09:30:00.000Z") } as Partial<CliIo>);
  const code = await mainWithRemote(["scan", "--target", root, ...args], io);
  return Object.assign(io, { code });
}

function findings(out: string): { ruleId: string; certainty: string }[] {
  return (JSON.parse(out) as { findings: { ruleId: string; certainty: string }[] }).findings.map((f) => ({ ruleId: f.ruleId, certainty: f.certainty }));
}

const MASKS_IN_CODE = 'maskTextSelector: "*", blockSelector: "img, video", maskAllElementAttributes: true';

describe("--resolve-remote: what the fetched settings change", () => {
  it("recording off in the project: the replay findings stay listed, lowered, and do not fail CI", async () => {
    const root = tree(`posthog.init("${KEY}", { session_recording: { maskAllInputs: false, ${MASKS_IN_CODE} } });`);
    const { get } = recorder(() => settings(false));
    const run = await scan(root, ["--resolve-remote", "--format", "json"], get);
    expect(findings(run.out)).toEqual([{ ruleId: "SR-002", certainty: "unresolved" }]);
    expect(run.code).toBe(0);
    const json = JSON.parse(run.out) as { findings: { message: { facts: string[] } }[]; remote: unknown };
    expect(json.findings[0]?.message.facts).toContain("recording off in the project (fetched 2026-12-04T09:30:00Z)");
    expect(json.remote).toEqual([{ vendor: "posthog", setup: "index.html:5", fetched: true, fetchedAt: "2026-12-04T09:30:00Z", url: `${US_ASSETS}/array/${maskKey(KEY)}/config`, keyFrom: "code", result: "recording off in the project" }]);
    const pretty = await scan(root, ["--resolve-remote"], get);
    expect(pretty.out).toContain("replay: recording off in the project (fetched 2026-12-04T09:30:00Z)");
    expect(pretty.out).toContain("Unclear because: recording off in the project (fetched 2026-12-04T09:30:00Z)");
  });

  it("recording on with no project masking: an unmasked default fails CI as a fetched setting", async () => {
    const root = tree(`posthog.init("${KEY}", { api_host: "https://eu.i.posthog.com" });`);
    const { get, urls } = recorder(() => settings({ masking: null, sampleRate: null }));
    const off = findings(runOff(root));
    expect(off.filter((f) => f.ruleId === "SR-001")).toEqual([{ ruleId: "SR-001", certainty: "dashboard" }]);
    const run = await scan(root, ["--resolve-remote", "--format", "json"], get);
    expect(urls).toEqual([`${EU_ASSETS}/array/${KEY}/config`]);
    const got = findings(run.out);
    expect(got).toContainEqual({ ruleId: "SR-001", certainty: "remote" });
    expect(got).toContainEqual({ ruleId: "SR-003", certainty: "remote" });
    // Inputs stay masked by the SDK's default when the project sends no masking.
    expect(got.some((f) => f.ruleId === "SR-002")).toBe(false);
    expect(run.code).toBe(1);
  });

  it("recording on with project masking: what the project masks is no finding; what code writes still wins", async () => {
    const root = tree(`posthog.init("${KEY}", { session_recording: { maskAllInputs: false } });`);
    const { get } = recorder(() => settings({ masking: { maskAllInputs: true, maskTextSelector: "*", blockSelector: "img", maskAllElementAttributes: true } }));
    const run = await scan(root, ["--resolve-remote", "--format", "json"], get);
    expect(findings(run.out)).toEqual([{ ruleId: "SR-002", certainty: "remote" }]);
  });

  for (const [what, answer, said] of [
    ["a timeout", (): Promise<RemoteResponse> => new Promise(() => {}), "no answer within"],
    ["a 404", (): RemoteResponse => reply(404, "not found"), "HTTP 404"],
    ["an answer that is not JSON", (): RemoteResponse => reply(200, "<html>"), "not JSON"],
  ] as const) {
    it(`a failed fetch (${what}) keeps "depends on dashboard" and says why`, async () => {
      const root = tree(`posthog.init("${KEY}", {});`);
      const { get, urls } = recorder(answer);
      const io = fakeIo({ remoteGet: get, clock: () => new Date(0) } as Partial<CliIo>);
      // A short timeout for the test: the CLI's own is 5 s.
      const { resolveRemoteSettings } = await import("../../src/remote/fetch.ts");
      const { planRemote } = await import("../../src/remote/plan.ts");
      const { runInventory } = await import("../../src/pipeline.ts");
      const { defaultConfig } = await import("../../src/config/config.ts");
      const run = runInventory({ target: root, config: defaultConfig(), experimental: false });
      const plans = planRemote(run.report.inits, [], {}, (f) => run.fs.readText(f));
      const fetched = await resolveRemoteSettings(plans, { get, timeoutMs: 20 });
      const site = Object.values(fetched.sites)[0];
      expect(site?.fetched).toBe(false);
      expect(site !== undefined && !site.fetched ? site.reason : "").toContain(said);
      // Tried once more only where a retry can help (a timeout); a 404 or a bad answer is final.
      expect(urls.length).toBe(what === "a timeout" ? 2 : 1);
      expect(io.out).toBe("");
      if (what !== "a timeout") {
        const run = await scan(root, ["--resolve-remote", "--format", "json"], get);
        expect(findings(run.out)).toEqual(findings(runOff(root)));
        expect(JSON.parse(run.out).remote[0].fetched).toBe(false);
        const pretty = await scan(root, ["--resolve-remote"], get);
        expect(pretty.out).toContain('not fetched: the settings could not be fetched');
        expect(pretty.out).toContain('its replay findings stay "depends on dashboard"');
      }
    });
  }

  it("no key: nothing is fetched and the setup says so", async () => {
    const root = tree("posthog.init(window.projectKey, {});");
    const { get, urls } = recorder(() => settings(false));
    const run = await scan(root, ["--resolve-remote", "--format", "json"], get);
    expect(urls).toEqual([]);
    expect(findings(run.out)).toEqual(findings(runOff(root)));
    expect(JSON.parse(run.out).remote[0]).toMatchObject({ fetched: false, result: "the key is built by an expression, so the scan cannot tell which project it is" });
  });

  it("a key from the environment the code names: read only when set, and hidden in every output", async () => {
    const root = tree("posthog.init(import.meta.env.VITE_POSTHOG_KEY, {});");
    const { get, urls } = recorder(() => settings(false));
    const unset = await scan(root, ["--resolve-remote", "--format", "json"], get);
    expect(urls).toEqual([]);
    expect(JSON.parse(unset.out).remote[0].result).toContain("import.meta.env.VITE_POSTHOG_KEY, which is not set");
    const set = await scan(root, ["--resolve-remote", "--format", "json"], get, { VITE_POSTHOG_KEY: KEY, OTHER_VARIABLE: OTHER });
    expect(urls).toEqual([`${US_ASSETS}/array/${KEY}/config`]);
    expect(JSON.parse(set.out).remote[0]).toMatchObject({ fetched: true, keyFrom: "env" });
    expect(set.out).not.toContain(KEY);
  });
});

describe("--resolve-remote: never above what the scan gives without it, where the SDK or the code is not read for certain", () => {
  const sameAsOff = async (root: string, sessionRecording: unknown): Promise<void> => {
    const { get } = recorder(() => settings(sessionRecording));
    const run = await scan(root, ["--resolve-remote", "--format", "json"], get);
    expect(findings(run.out)).toEqual(findings(runOff(root)));
  };
  const ALL_MASKED = { masking: { maskAllInputs: true, maskTextSelector: "*", blockSelector: "img", maskAllElementAttributes: true } };

  for (const version of ["1.228.0", "1.230.3"]) {
    it(`the project's blockSelector is not read before posthog-js 1.231.0 (${version}): SR-003 as without the feature`, async () => {
      const root = tree(`posthog.init("${KEY}", {});`, {}, version);
      const { get } = recorder(() => settings(ALL_MASKED));
      const on = findings((await scan(root, ["--resolve-remote", "--format", "json"], get)).out).filter((f) => f.ruleId === "SR-003");
      expect(on).toEqual(findings(runOff(root)).filter((f) => f.ruleId === "SR-003"));
      expect(on.length).toBe(1);
    });
  }

  it("a project masking without maskAllInputs is not read as the SDK default before posthog-js 1.230.3", async () => {
    const root = tree(`posthog.init("${KEY}", {});`, {}, "1.229.0");
    const { get } = recorder(() => settings({ masking: { maskTextSelector: "*" } }));
    const on = findings((await scan(root, ["--resolve-remote", "--format", "json"], get)).out).filter((f) => f.ruleId === "SR-002");
    expect(on).toEqual(findings(runOff(root)).filter((f) => f.ruleId === "SR-002"));
  });

  it("network headers and bodies from the project are not read before posthog-js 1.115.1", async () => {
    await sameAsOff(tree(`posthog.init("${KEY}", { session_recording: { ${MASKS_IN_CODE}, maskAllInputs: true } });`, {}, "1.110.0"), { networkPayloadCapture: { recordHeaders: true, recordBody: true } });
  });

  it("the project's sampling rate is read wherever the project's settings are (before posthog-js 1.357.0 the SDK acts on it alone)", async () => {
    const sampleRateFrom = async (version: string): Promise<string[]> => {
      const root = tree(`posthog.init("${KEY}", { session_recording: { ${MASKS_IN_CODE} } });`, {}, version);
      const { get } = recorder(() => settings({ masking: { maskAllInputs: false } }));
      const json = JSON.parse((await scan(root, ["--resolve-remote", "--format", "json"], get)).out) as { findings: { enablement: { provenance: { kind: string; optionId?: string }[] } }[] };
      return (json.findings[0]?.enablement.provenance ?? []).filter((p) => p.optionId === "replay.sampleRate").map((p) => p.kind);
    };
    expect(await sampleRateFrom("1.356.2")).toEqual(["remote"]);
    expect(await sampleRateFrom("1.357.0")).toEqual(["remote"]);
  });

  for (const [what, init] of [
    ["an unread spread in the init options", `posthog.init("${KEY}", { ...window.o });`],
    ["an unread spread after api_host", `posthog.init("${KEY}", { api_host: "https://eu.i.posthog.com", ...window.o });`],
    ["an unread spread in session_recording", `posthog.init("${KEY}", { session_recording: { ...window.sr } });`],
    ["init options the scan cannot read", `posthog.init("${KEY}", window.options);`],
  ] as const) {
    it(`${what}: fetched settings fail nothing in CI (at most "could not resolve")`, async () => {
      const { get } = recorder(() => settings({ masking: { maskAllInputs: false } }));
      const run = await scan(tree(init), ["--resolve-remote", "--format", "json"], get);
      expect(findings(run.out).filter((f) => ["code", "sdk-default", "remote"].includes(f.certainty))).toEqual([]);
      expect(run.code).toBe(0);
    });
  }
});

describe("--resolve-remote: a key through a const of the same file, or the provider's apiKey prop", () => {
  const asked = async (root: string, env: Record<string, string> = {}): Promise<{ urls: string[]; remote: { fetched: boolean; result: string }[] }> => {
    const { get, urls } = recorder(() => settings(false));
    const run = await scan(root, ["--resolve-remote", "--format", "json"], get, env);
    return { urls, remote: JSON.parse(run.out).remote };
  };
  const one = `${US_ASSETS}/array/${KEY}/config`;

  it("a const at the module's top level holding the key", async () => {
    expect((await asked(tree(`const POSTHOG_KEY = "${KEY}";\nposthog.init(POSTHOG_KEY, {});`))).urls).toEqual([one]);
  });

  it("a const in a block of the module, beside the setup", async () => {
    expect((await asked(tree(`try {\n  const k = "${KEY}";\n  posthog.init(k, {});\n} catch {}`))).urls).toEqual([one]);
  });

  it("a const in the function that runs the setup", async () => {
    expect((await asked(tree(`function start() {\n  const projectKey = "${KEY}";\n  posthog.init(projectKey, {});\n}\nstart();`))).urls).toEqual([one]);
  });

  it("a const holding a direct environment read (process.env.X, process.env[\"X\"], import.meta.env.X)", async () => {
    for (const read of ["process.env.PH_KEY", 'process.env["PH_KEY"]', "import.meta.env.PH_KEY"]) {
      expect((await asked(tree(`const key = ${read};\nposthog.init(key, {});`), { PH_KEY: KEY })).urls).toEqual([one]);
    }
  });

  it("the provider's apiKey prop, written or through a const", async () => {
    const provider = (key: string, before = ""): TreeSpec => ({
      "src/main.jsx": `import { PostHogProvider } from "posthog-js/react";\n${before}export function App() {\n  return <PostHogProvider apiKey={${key}} options={{}}><div /></PostHogProvider>;\n}\n`,
    });
    expect((await asked(tree("", provider(`"${KEY}"`)))).urls).toEqual([one]);
    expect((await asked(tree("", provider("PH", `const PH = "${KEY}";\n`)))).urls).toEqual([one]);
  });

  for (const [what, init, extra] of [
    ["a let, even never reassigned", `let k = "${KEY}";\nposthog.init(k, {});`, {}],
    ["a const in another file", 'import { KEY_FROM_FILE } from "./keys.js";\nposthog.init(KEY_FROM_FILE, {});', { "keys.js": `export const KEY_FROM_FILE = "${KEY}";\n` }],
    ["a fallback", `const k = process.env.PH_KEY ?? "${KEY}";\nposthog.init(k, {});`, {}],
    ["two names", `const a = "${KEY}";\nconst b = a;\nposthog.init(b, {});`, {}],
    ["a const of an outer function", `function outer() {\n  const k = "${KEY}";\n  return function inner() { posthog.init(k, {}); };\n}\nouter()();`, {}],
  ] as const) {
    it(`not read: ${what}`, async () => {
      const got = await asked(tree(init, extra as TreeSpec), { PH_KEY: KEY });
      expect(got.urls).toEqual([]);
      expect(got.remote.every((r) => !r.fetched)).toBe(true);
    });
  }
});

describe("--resolve-remote: a finding raised by fetched settings says when the project records only some sessions", () => {
  it("names the sample rate, a linked flag, triggers and a minimum duration; the finding still fails CI", async () => {
    const root = tree(`posthog.init("${KEY}", {});`);
    const limited = { masking: null, sampleRate: "0.25", linkedFlag: "beta", urlTriggers: [{ url: "/x", matching: "regex" }], eventTriggers: ["signup"], minimumDurationMilliseconds: 2000 };
    const { get } = recorder(() => settings(limited));
    const json = await scan(root, ["--resolve-remote", "--format", "json"], get);
    expect(findings(json.out).filter((f) => f.ruleId === "SR-001").map((f) => ["code", "sdk-default", "remote"].includes(f.certainty))).toEqual([true]);
    const pretty = (await scan(root, ["--resolve-remote"], get)).out;
    expect(pretty).toContain("Project setting: fetched 2026-12-04T09:30:00Z; the project records only some sessions (a sample rate of 0.25, a linked feature flag, URL triggers, event triggers, a minimum duration of 2000 ms), and each one it records carries this.");
    const plain = (await scan(root, ["--resolve-remote"], recorder(() => settings({ masking: null })).get)).out;
    expect(plain).toContain("Project setting: fetched 2026-12-04T09:30:00Z.");
  });
});

describe("--resolve-remote: when it runs and what it sends", () => {
  it("a --posthog-token key is not used for a setup whose code writes another key", async () => {
    const root = tree(`posthog.init("${OTHER}", {});`);
    const { get, urls } = recorder(() => settings(false));
    await scan(root, ["--resolve-remote", "--posthog-token", KEY, "--format", "json"], get);
    expect(urls).toEqual([`${US_ASSETS}/array/${OTHER}/config`]);
  });

  it("off: no GET at all, and the same bytes as main()", async () => {
    const root = tree(`posthog.init("${KEY}", {});`);
    const { get, urls } = recorder(() => settings(false));
    for (const format of ["pretty", "json", "sarif", "md"]) {
      const io = fakeIo({ remoteGet: get } as Partial<CliIo>);
      const code = await mainWithRemote(["scan", "--target", root, "--format", format], io);
      const plain = fakeIo();
      expect(code).toBe(main(["scan", "--target", root, "--format", format], plain));
      expect(io.out).toBe(plain.out);
    }
    expect(urls).toEqual([]);
  });

  it('"resolveRemote": true in the configuration file turns it on', async () => {
    const root = tree(`posthog.init("${KEY}", {});`, { [CONFIG_FILE_NAME]: JSON.stringify({ resolveRemote: true }) });
    const { get, urls } = recorder(() => settings(false));
    const run = await scan(root, ["--format", "json"], get);
    expect(urls.length).toBe(1);
    expect(JSON.parse(run.out).remote[0].fetched).toBe(true);
  });

  it("the key is masked in every format, and a --posthog-token key never appears", async () => {
    const root = tree('posthog.init("not-a-project-key", {});');
    const { get } = recorder(() => settings({ masking: null }));
    for (const format of ["pretty", "json", "sarif", "md"]) {
      const run = await scan(root, ["--resolve-remote", "--posthog-token", KEY, "--format", format], get);
      expect(run.out).toContain(`/array/${maskKey(KEY)}/config`);
      expect(run.out).not.toContain(KEY);
      expect(run.err).not.toContain(KEY);
    }
    expect(maskKey(KEY)).toBe("phc_te…89");
  });

  it("a key that cannot be tied to one setup stays \"depends on dashboard\" with the reason", async () => {
    const root = tree(`posthog.init(window.a, {});\nposthog.init(window.b, {}, "second");`);
    const { get, urls } = recorder(() => settings(false));
    const run = await scan(root, ["--resolve-remote", "--posthog-token", KEY, "--format", "json"], get);
    expect(urls).toEqual([]);
    const remote = JSON.parse(run.out).remote as { fetched: boolean; result: string }[];
    expect(remote.length).toBe(2);
    for (const r of remote) {
      expect(r.fetched).toBe(false);
      expect(r.result).toContain("1 --posthog-token key for 2 setups: no key can be tied to this one");
    }
  });

  it("one request per key, shared by the setups that use it", async () => {
    const root = tree(`posthog.init("${KEY}", {});\nposthog.init("${KEY}", {}, "second");`);
    const { get, urls } = recorder(() => settings(false));
    const run = await scan(root, ["--resolve-remote", "--format", "json"], get);
    expect(urls).toEqual([`${US_ASSETS}/array/${KEY}/config`]);
    expect((JSON.parse(run.out).remote as { fetched: boolean }[]).map((r) => r.fetched)).toEqual([true, true]);
  });

  it("the hint counts only the findings of setups whose key the scan can read", () => {
    const one = runOffPretty(tree(`posthog.init("${KEY}", {});`));
    const two = runOffPretty(tree(`posthog.init("${KEY}", {});\nposthog.init(window.projectKey, {}, "second");`));
    const count = (out: string): number => Number(/(\d+) PostHog replay findings? of (?:the setup|setups) whose key/.exec(out)?.[1]);
    expect(count(one)).toBeGreaterThan(0);
    expect(count(two)).toBe(count(one));
  });

  it("off, with a key in code and replay findings on the dashboard: one closing line says --resolve-remote can settle them", () => {
    const root = tree(`posthog.init("${KEY}", {});`);
    const out = runOffPretty(root);
    const lines = out.trimEnd().split("\n");
    expect(lines[lines.length - 1]).toMatch(/^\d+ PostHog replay findings? of (?:the setup|setups) whose key the scan can read depends? on the project settings: --resolve-remote fetches those settings with the public project key and can settle (it|them)\.$/);
    expect(runOffPretty(tree("posthog.init(window.projectKey, {});"))).not.toContain("--resolve-remote");
  });

  it("the host: as posthog-js derives it from api_host", () => {
    expect(basesForHost("https://us.i.posthog.com")).toEqual([US_ASSETS]);
    expect(basesForHost("https://app.posthog.com/")).toEqual([US_ASSETS]);
    expect(basesForHost("https://eu.i.posthog.com")).toEqual([EU_ASSETS]);
    expect(basesForHost("https://ph.example.com/ingest/")).toEqual(["https://ph.example.com/ingest", US_ASSETS, EU_ASSETS]);
    expect(basesForHost("/ingest")).toBeNull();
  });

  it("only src/remote/fetch.ts names the network function", () => {
    const src = path.resolve(__dirname, "../../src");
    const naming: string[] = [];
    const walk = (dir: string): void => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const abs = path.join(dir, e.name);
        if (e.isDirectory()) walk(abs);
        else if (e.name.endsWith(".ts") && namesFetch(readFileSync(abs, "utf8"))) naming.push(path.relative(src, abs).split(path.sep).join("/"));
      }
    };
    walk(src);
    expect(naming).toEqual(["remote/fetch.ts"]);
    expect(namesFetch("const x = 1; // fetch is mentioned in a comment\nconst s = 'fetch';")).toBe(false);
    expect(namesFetch("globalThis.fetch(u);")).toBe(true);
  });
});

/** True when the code uses an identifier or property named `fetch` (comments and strings do not count). */
function namesFetch(code: string): boolean {
  const ast = parse(code, { sourceType: "module", plugins: ["typescript"] });
  let found = false;
  const visit = (n: unknown): void => {
    if (found || n === null || typeof n !== "object") return;
    if (Array.isArray(n)) return n.forEach(visit);
    const node = n as Record<string, unknown>;
    if (node["type"] === "Identifier" && node["name"] === "fetch") found = true;
    for (const [k, v] of Object.entries(node)) if (k !== "loc" && k !== "leadingComments" && k !== "trailingComments" && k !== "innerComments") visit(v);
  };
  visit(ast.program);
  return found;
}

function runOff(root: string): string {
  const io = fakeIo();
  main(["scan", "--target", root, "--format", "json"], io);
  return io.out;
}

function runOffPretty(root: string): string {
  const io = fakeIo();
  main(["scan", "--target", root], io);
  return io.out;
}
