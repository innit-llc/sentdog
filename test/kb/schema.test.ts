// The knowledge base follows the common shape, the formalised extensions and the machine fields, and
// every value has a source and a status. Also: nothing private reaches the shipped files.

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { publicContentIssues, validateKbVendor } from "../../src/kb/schema.ts";
import { PACKAGE_ROOT } from "../harness/paths.ts";

const KB_DIR = path.join(PACKAGE_ROOT, "kb");
const files = readdirSync(KB_DIR).filter((f) => f.endsWith(".json")).sort();
const load = (f: string) => JSON.parse(readFileSync(path.join(KB_DIR, f), "utf8")) as Record<string, any>;

describe("knowledge-base schema", () => {
  it("ships the 88 imported vendor files", () => {
    expect(files).toHaveLength(88);
  });

  for (const f of files) {
    it(`${f} validates with no issue`, () => {
      expect(validateKbVendor(load(f))).toEqual([]);
    });

    it(`${f} carries no private path, draft reference or open question`, () => {
      expect(publicContentIssues(load(f))).toEqual([]);
    });

    it(`${f}: every value has a status, and every verified value has evidence`, () => {
      const problems: string[] = [];
      const walk = (v: unknown, p: string) => {
        if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${p}/${i}`));
        else if (v && typeof v === "object") {
          const o = v as Record<string, unknown>;
          if ("status" in o) {
            if (!["verified-code", "verified-doc", "unverified"].includes(o["status"] as string)) problems.push(`${p}: status`);
            if (o["status"] !== "unverified" && (!Array.isArray(o["evidence"]) || o["evidence"].length === 0)) problems.push(`${p}: no evidence`);
          }
          for (const [k, x] of Object.entries(o)) walk(x, `${p}/${k}`);
        }
      };
      const kb = load(f);
      walk(kb, "");
      for (const [i, o] of (kb["options"] as any[]).entries()) {
        for (const [j, d] of (o.defaults as any[]).entries()) if (!("status" in d)) problems.push(`/options/${i}/defaults/${j}: no status`);
      }
      expect(problems).toEqual([]);
    });
  }

  it("Sentry and PostHog have every machine field the rules read", () => {
    const missing: string[] = [];
    for (const vendor of ["sentry", "posthog"]) {
      const kb = load(`${vendor}.json`);
      for (const [i, o] of (kb["options"] as any[]).entries()) {
        if (!o.dashboard.rule) missing.push(`${vendor} /options/${i} (${o.id}): dashboard.rule`);
        if (!o.locate && o.dashboard.rule?.kind !== "dashboard-only") missing.push(`${vendor} /options/${i} (${o.id}): locate`);
        for (const [j, d] of (o.defaults as any[]).entries()) {
          if (!d.appliesTo) missing.push(`${vendor} /options/${i}/defaults/${j}: appliesTo`);
        }
      }
    }
    expect(missing).toEqual([]);
  });

  it("the concern remapping is applied", () => {
    expect(load("amplitude.json")["options"].find((o: any) => o.id === "fetchRemoteConfig").concern).toBe("config.remote");
    expect(load("mixpanel.json")["options"].find((o: any) => o.id === "remote_settings_mode").concern).toBe("config.remote");
  });
});

// A block list records a matched element as an empty placeholder, so its text is not recorded
// either (SR-021 reads it beside the mask lists). Every option of the replay.media concern that holds
// selectors and blocks elements says so with KbOption.protects, or is named here with the reason.
const BLOCK_LISTS_WITHOUT_PROTECTS: Record<string, string> = {
  "amplitude/replay.privacyConfig.blockSelector": "read from code, but what Amplitude's recorder does with a blocked element's text is not yet evidenced from its tarball",
};

describe("block lists protect the text of the elements they match", () => {
  it("every replay.media option that holds selectors and blocks elements protects replay.text", () => {
    const missing: string[] = [];
    const listed: string[] = [];
    for (const f of files) {
      const kb = load(f);
      for (const o of kb.options as Record<string, any>[]) {
        if (o.concern !== "replay.media" || !/string/.test(String(o.type)) || !/block/i.test(`${o.id} ${o.where}`)) continue;
        const name = `${kb.vendor}/${o.id}`;
        listed.push(name);
        if (BLOCK_LISTS_WITHOUT_PROTECTS[name] !== undefined) expect(o.protects, name).toBeUndefined();
        else if (!(o.protects?.concerns ?? []).includes("replay.text")) missing.push(name);
      }
    }
    expect(missing).toEqual([]);
    expect(listed.sort()).toEqual(["amplitude/replay.privacyConfig.blockSelector", "grafana-faro/faro.replay.blockSelector", "mixpanel/record_block_selector", "openpanel/openpanel.sessionReplay.blockSelector", "posthog/replay.blockSelector", "rollbar/rollbar.replay.blockSelector", "rrweb/rrweb.blockClass", "rrweb/rrweb.blockSelector", "sentry/replay.block", "statsig/statsig.rrweb.blockSelector"]);
  });
});

describe("the schema check finds what it should", () => {
  const minimal = () => ({
    vendor: "rrweb",
    checked: "2026-01-02",
    packages: [{ name: "example-recorder", role: "entry", latest: "1.0.0", linesChecked: ["1.0.0"], weeklyDownloads: null }],
    initShapes: [{ id: "example-init", shape: "record({ ... })", importFrom: ["example-recorder"], configArgIndex: 0 }],
    options: [
      {
        id: "example.flag",
        concern: "replay.text",
        where: "record({ flag })",
        type: "boolean",
        defaults: [
          {
            versions: ">=1.0.0 <=1.0.0",
            value: true,
            checkedVersions: ["1.0.0"],
            status: "verified-code",
            evidence: [{ kind: "tarball", package: "example-recorder", version: "1.0.0", file: "dist/index.js", line: 3, excerpt: "flag = true" }],
          },
        ],
        riskyValues: [false],
        effect: "synthetic",
        dashboard: { canSet: false, precedence: "code only", evidence: [] },
      },
    ],
    markers: [],
    regions: [],
    keys: [],
    scrubbingHooks: [],
    notVisibleFromCode: [],
  });

  it("accepts a minimal valid file", () => {
    expect(validateKbVendor(minimal())).toEqual([]);
  });

  it("refuses prose or a status word in a key's pattern field, and checks a secret part's group", () => {
    const kb: any = minimal();
    const key = (name: string, pattern: string | null, extra: object = {}) => ({ name, pattern, publicByDesign: false, status: "verified-doc", evidence: [{ kind: "doc", url: "https://example.io/keys", quote: "keys", retrieved: "2026-12-01" }], ...extra });
    const part = { group: 1, pattern: "^[0-9a-f]{32}$", status: "verified-doc", evidence: [{ kind: "doc", url: "https://example.io/keys", quote: "keys", retrieved: "2026-12-01" }] };
    kb.keys = [
      key("a", "alphanumeric, no dashes"),
      key("b", "unverified"),
      key("c", "letters and digits"),
      key("d", "^https://([0-9a-f]{32}):([0-9a-f]{32})@example\\.io$", { issuedPart: { ...part, secretPart: { group: 1, pattern: "^[0-9a-f]{32}$" } } }),
      key("e", "^https://([0-9a-f]{32}):([0-9a-f]{32})@example\\.io$", { issuedPart: { ...part, secretPart: { group: 2, pattern: "^[0-9a-f]{32}$" } } }),
      key("f", "tok_[A-Za-z0-9]+"),
      key("g", "UUID (unverified)"),
      key("h", "UUID v4"),
      key("i", "^(?:pk|sk)_(?:live|test)_[A-Za-z0-9]{24}$"),
    ];
    expect(validateKbVendor(kb).map((i) => i.pointer)).toEqual(["/keys/0/pattern", "/keys/1/pattern", "/keys/2/pattern", "/keys/3/issuedPart/secretPart/group", "/keys/6/pattern", "/keys/7/pattern"]);
  });

  it("reports a verified value without evidence, an unknown concern and a bad range, sorted by pointer", () => {
    const kb: any = minimal();
    kb.options[0].defaults[0].evidence = [];
    kb.options[0].concern = "replay.everything";
    kb.options[0].defaults[0].appliesTo = { kind: "semver", range: "^1.0.0" };
    const issues = validateKbVendor(kb);
    expect(issues.map((i) => i.pointer)).toEqual(["/options/0/concern", "/options/0/defaults/0/appliesTo/range", "/options/0/defaults/0/evidence"]);
    expect([...issues].sort((a, b) => (a.pointer < b.pointer ? -1 : 1))).toEqual(issues);
  });

  it("requires ifOption for dashboard-wins-if and an existing shape for a locator", () => {
    const kb: any = minimal();
    kb.options[0].dashboard.rule = { kind: "dashboard-wins-if" };
    kb.options[0].locate = [{ in: "init-config", shapeId: "no-such-shape", property: ["flag"] }];
    expect(validateKbVendor(kb).map((i) => i.pointer)).toEqual(["/options/0/dashboard/rule/ifOption", "/options/0/locate/0/shapeId"]);
  });

  it("locates a listed default only to read a value that turns it off: its only risky predicate is unset", () => {
    const kb: any = minimal();
    kb.options[0].listed = true;
    kb.options[0].locate = [{ in: "init-config", shapeId: "example-init", property: ["allowList"] }];
    kb.options[0].risky = [{ op: "unset" }];
    expect(validateKbVendor(kb)).toEqual([]);
    kb.options[0].risky = [{ op: "unset" }, { op: "equals", value: true }];
    expect(validateKbVendor(kb).map((i) => i.pointer)).toEqual(["/options/0/listed"]);
    delete kb.options[0].risky;
    expect(validateKbVendor(kb).map((i) => i.pointer)).toEqual(["/options/0/listed"]);
  });

  it("checks a config locator's firstOf keys: a non-empty list of { key, since? }", () => {
    const kb: any = minimal();
    kb.options[0].locate = [{ in: "init-config", shapeId: "example-init", property: ["old", "flag"], firstOf: [{ key: "settings", since: "1.0.0" }, { key: "opts" }] }];
    expect(validateKbVendor(kb)).toEqual([]);
    kb.options[0].locate[0].firstOf = [{ key: "", since: "1.0" }, { key: "x", other: 1 }];
    expect(validateKbVendor(kb).map((i) => i.pointer)).toEqual(["/options/0/locate/0/firstOf/0/key", "/options/0/locate/0/firstOf/0/since", "/options/0/locate/0/firstOf/1/other"]);
    kb.options[0].locate[0].firstOf = [];
    expect(validateKbVendor(kb).map((i) => i.pointer)).toEqual(["/options/0/locate/0/firstOf"]);
  });

  it("accepts ifExposed: true only on dashboard-wins-if", () => {
    const kb: any = minimal();
    kb.options[0].dashboard.rule = { kind: "dashboard-wins-if", ifOption: kb.options[0].id, ifExposed: true };
    expect(validateKbVendor(kb)).toEqual([]);
    kb.options[0].dashboard.rule = { kind: "dashboard-wins-if", ifOption: kb.options[0].id, ifExposed: false };
    expect(validateKbVendor(kb).map((i) => i.pointer)).toEqual(["/options/0/dashboard/rule/ifExposed"]);
    kb.options[0].dashboard.rule = { kind: "code-wins", ifExposed: true };
    expect(validateKbVendor(kb).map((i) => i.pointer)).toEqual(["/options/0/dashboard/rule/ifExposed"]);
  });

  it("checks a framework row's entryFunction: a function name, only on a row the framework loads", () => {
    const kb: any = minimal();
    const row = { framework: "nextjs", files: ["instrumentation.ts"], side: "server", status: "verified-doc", evidence: [{ kind: "doc", url: "https://example.com/docs", quote: "register", retrieved: "2026-12-02" }] };
    kb.frameworkInitFiles = [{ ...row, loadedBy: "framework", entryFunction: "register" }];
    kb.frameworkEntries = [{ ...row, entryFunction: "register" }];
    expect(validateKbVendor(kb)).toEqual([]);
    kb.frameworkInitFiles = [{ ...row, loadedBy: "user", entryFunction: "register" }, { ...row, loadedBy: "framework", entryFunction: "register()" }, { ...row, entryFunction: "register" }];
    kb.frameworkEntries = [{ ...row, loadedBy: "sdk", entryFunction: "register" }];
    expect(validateKbVendor(kb).map((i) => i.pointer)).toEqual(["/frameworkEntries/0/entryFunction", "/frameworkInitFiles/0/entryFunction", "/frameworkInitFiles/1/entryFunction", "/frameworkInitFiles/2/entryFunction"]);
  });

  it("checks a framework row's runtimes: only with entryFunction, an environment variable, a runtime that always runs, entries naming one of the values", () => {
    const kb: any = minimal();
    const row = { framework: "nextjs", files: ["instrumentation.ts"], side: "server", loadedBy: "framework", entryFunction: "register", status: "verified-doc", evidence: [{ kind: "doc", url: "https://example.com/docs", quote: "register", retrieved: "2026-12-02" }] };
    const runtimes = { env: "NEXT_RUNTIME", values: ["nodejs", "edge"], needEntry: [{ value: "edge", files: ["middleware.ts"], runtimeExports: ["edge"] }] };
    kb.frameworkInitFiles = [{ ...row, runtimes }];
    expect(validateKbVendor(kb)).toEqual([]);
    const { entryFunction: _f, ...noFunction } = row;
    kb.frameworkInitFiles = [
      { ...noFunction, runtimes },
      { ...row, runtimes: { ...runtimes, env: "process.env.NEXT_RUNTIME" } },
      { ...row, runtimes: { ...runtimes, needEntry: [{ value: "browser", files: [], runtimeExports: [] }] } },
      { ...row, runtimes: { ...runtimes, needEntry: [runtimes.needEntry[0], { value: "nodejs", files: [], runtimeExports: [] }] } },
      { ...row, runtimes: { ...runtimes, extra: true } },
    ];
    expect(validateKbVendor(kb).map((i) => i.pointer)).toEqual([
      "/frameworkInitFiles/0/runtimes",
      "/frameworkInitFiles/1/runtimes/env",
      "/frameworkInitFiles/2/runtimes/needEntry/0/value",
      "/frameworkInitFiles/3/runtimes/needEntry",
      "/frameworkInitFiles/4/runtimes/extra",
    ]);
  });

  it("checks an entry's leaveWith: other runtimes, conditions where the value is honoured and (optionally) where it is ignored", () => {
    const kb: any = minimal();
    const row = { framework: "nextjs", files: ["instrumentation.ts"], side: "server", loadedBy: "framework", entryFunction: "register", status: "verified-doc", evidence: [{ kind: "doc", url: "https://example.com/docs", quote: "register", retrieved: "2026-12-02" }] };
    const entry = (leaveWith: unknown): unknown => ({ ...row, runtimes: { env: "NEXT_RUNTIME", values: ["nodejs", "edge"], needEntry: [{ value: "edge", files: ["middleware.ts"], runtimeExports: ["edge"], leaveWith }] } });
    const honoured = [{ kind: "package", name: "next", range: ">=15.5.0" }];
    kb.frameworkInitFiles = [entry({ runtimes: ["nodejs"], honoured }), entry({ runtimes: ["nodejs"], honoured, ignored: [{ kind: "package", name: "next", range: "<15.2.0" }] })];
    expect(validateKbVendor(kb)).toEqual([]);
    kb.frameworkInitFiles = [
      entry({ runtimes: [], honoured }),
      entry({ runtimes: ["edge"], honoured }),
      entry({ runtimes: ["nodejs"], honoured: [] }),
      entry({ runtimes: ["nodejs"], honoured, ignored: [] }),
      entry({ runtimes: ["nodejs"], honoured: [{ kind: "package", name: "next", range: "soon" }] }),
      entry({ runtimes: ["nodejs"], honoured, when: honoured }),
    ];
    const at = (i: number): string => `/frameworkInitFiles/${i}/runtimes/needEntry/0/leaveWith`;
    expect(validateKbVendor(kb).map((i) => i.pointer)).toEqual([`${at(0)}/runtimes`, `${at(1)}/runtimes`, `${at(2)}/honoured`, `${at(3)}/ignored`, `${at(4)}/honoured/0/range`, `${at(5)}/when`]);
  });

  it("checks a shape's concerns list and a data call's packages (machine fields)", () => {
    const kb: any = minimal();
    kb.initShapes[0].match = { kind: "call", exportPaths: [["record"]], globalPaths: [], configArgIndex: 0, keyArgIndex: null, concerns: ["replay.text"] };
    kb.dataCalls = [{ method: "identify", carries: "user-id", argIndex: 0, property: [], packages: ["example-recorder"], status: "verified-code", evidence: [{ kind: "tarball", package: "example-recorder", version: "1.0.0", file: "dist/index.js", line: 9, excerpt: "identify(id)" }] }];
    expect(validateKbVendor(kb)).toEqual([]);
    kb.initShapes[0].match.concerns = ["replay.everything"];
    kb.dataCalls[0].packages = [];
    expect(validateKbVendor(kb).map((i) => i.pointer)).toEqual(["/dataCalls/0/packages", "/initShapes/0/match/concerns/0"]);
    kb.initShapes[0].match.concerns = [];
    expect(validateKbVendor(kb).map((i) => i.pointer)).toContain("/initShapes/0/match/concerns");
  });

  it("checks a call shape's instance callbacks: a property path, a parameter index and evidence, on an init shape", () => {
    const kb: any = minimal();
    const evidence = [{ kind: "tarball", package: "example-recorder", version: "1.0.0", file: "dist/index.js", line: 7, excerpt: "this.config.ready(this);" }];
    kb.initShapes[0].match = { kind: "call", exportPaths: [["default", "record"]], globalPaths: [], configArgIndex: 0, keyArgIndex: null, instanceCallbacks: [{ property: ["ready"], paramIndex: 0, evidence }] };
    expect(validateKbVendor(kb)).toEqual([]);
    kb.initShapes[0].match.instanceCallbacks = [{ property: [], paramIndex: -1, evidence: [] }];
    expect(validateKbVendor(kb).map((i) => i.pointer)).toEqual(["/initShapes/0/match/instanceCallbacks/0/evidence", "/initShapes/0/match/instanceCallbacks/0/paramIndex", "/initShapes/0/match/instanceCallbacks/0/property"]);
    kb.initShapes[0].match.instanceCallbacks = [{ property: ["ready"], paramIndex: 0, evidence }];
    kb.initShapes[0].match.role = "later";
    expect(validateKbVendor(kb).map((i) => i.pointer)).toEqual(["/initShapes/0/match/instanceCallbacks"]);
  });

  it("checks a script shape's unless settings: named without data-, only on a shape known by its attributes", () => {
    const kb: any = minimal();
    kb.initShapes[0].match = { kind: "script-src", urlPatterns: ["*/tracker.js"], attributes: ["data-site"], unlessConfigKeys: ["project-name"] };
    expect(validateKbVendor(kb)).toEqual([]);
    kb.initShapes[0].match.unlessConfigKeys = ["data-project-name"];
    expect(validateKbVendor(kb).map((i) => i.pointer)).toEqual(["/initShapes/0/match/unlessConfigKeys"]);
    kb.initShapes[0].match.unlessConfigKeys = [];
    expect(validateKbVendor(kb).map((i) => i.pointer)).toEqual(["/initShapes/0/match/unlessConfigKeys"]);
    kb.initShapes[0].match = { kind: "script-src", urlPatterns: ["cdn.example.com/tracker.js"], unlessConfigKeys: ["domain"] };
    expect(validateKbVendor(kb).map((i) => i.pointer)).toEqual(["/initShapes/0/match/unlessConfigKeys"]);
  });

  it("accepts a region row's site values only when its evidence quotes them, and reserved profile fields only with email, name or phone", () => {
    const kb: any = minimal();
    kb.regions = [{ hostPattern: "intake.example.eu", region: "EU", status: "verified-code", evidence: [{ kind: "tarball", package: "example-recorder", version: "1.0.0", file: "dist/index.js", line: 4, excerpt: 'const SITE_EU = "example.eu";' }], siteValues: ["example.eu"] }];
    kb.reservedFields = [{ name: "$mail", holds: "email", status: "verified-doc", evidence: [{ kind: "doc", url: "https://example.com/docs", quote: "$mail holds the email", retrieved: "2026-11-30" }] }];
    expect(validateKbVendor(kb)).toEqual([]);
    kb.regions[0].siteValues = ["example.com", ""];
    kb.reservedFields[0].holds = "address";
    kb.reservedFields.push({ ...kb.reservedFields[0], holds: "email" });
    expect(validateKbVendor(kb).map((i) => i.pointer)).toEqual(["/regions/0/siteValues/0", "/regions/0/siteValues/1", "/reservedFields/0/holds", "/reservedFields/1/name"]);
  });

  it("checks a data call's field named by its method: a user-traits row with no name argument", () => {
    const kb: any = minimal();
    const evidence = [{ kind: "tarball", package: "example-recorder", version: "1.0.0", file: "dist/index.d.ts", line: 9, excerpt: "setEmail(email: string): void;" }];
    kb.dataCalls = [{ method: "user.setEmail", carries: "user-traits", argIndex: 0, property: [], fields: { sets: "email" }, status: "verified-code", evidence }];
    expect(validateKbVendor(kb)).toEqual([]);
    kb.dataCalls[0].nameArgIndex = 0;
    expect(validateKbVendor(kb).map((i) => i.pointer)).toEqual(["/dataCalls/0/fields/sets"]);
    delete kb.dataCalls[0].nameArgIndex;
    kb.dataCalls[0].carries = "user-id";
    expect(validateKbVendor(kb).map((i) => i.pointer)).toEqual(["/dataCalls/0/fields/sets"]);
    kb.dataCalls[0].carries = "user-traits";
    kb.dataCalls[0].fields.sets = "";
    expect(validateKbVendor(kb).map((i) => i.pointer)).toEqual(["/dataCalls/0/fields/sets"]);
  });

  it("refuses an unverified off switch: a gate decides whether rules run", () => {
    const kb: any = minimal();
    kb.sdkGates = [
      {
        id: "example.off",
        scope: "sdk",
        target: { shapeIds: ["example-init"], option: "example.flag" },
        when: [{ op: "equals", value: false }],
        versions: ">=1.0.0 <=1.0.0",
        status: "unverified",
        evidence: [],
      },
    ];
    expect(validateKbVendor(kb).map((i) => i.message)).toEqual(["a gate decides whether rules run, so it is never unverified"]);
  });

  it("checks what an option protects: other concerns, a selector type, and evidence (SR-021)", () => {
    const kb: any = minimal();
    const ev = [{ kind: "tarball", package: "example-recorder", version: "1.0.0", file: "dist/index.js", line: 9, excerpt: "recordChild = !needBlock" }];
    kb.options[0] = { ...kb.options[0], id: "example.block", concern: "replay.media", type: "string[]", protects: { concerns: ["replay.text"], evidence: ev } };
    expect(validateKbVendor(kb)).toEqual([]);
    kb.options[0].protects = { concerns: ["replay.media", "no.such"], evidence: [] };
    kb.options[0].type = "boolean";
    expect(validateKbVendor(kb).map((i) => i.pointer)).toEqual(["/options/0/protects", "/options/0/protects/concerns/0", "/options/0/protects/concerns/1", "/options/0/protects/evidence"]);
  });

  it("flags open questions and private paths for the shipped form", () => {
    const kb: any = { ...minimal(), openQuestions: ["q"], notVisibleFromCode: ["see /home/someone/notes"] };
    expect(publicContentIssues(kb).map((i) => i.pointer)).toEqual(["/notVisibleFromCode/0", "/openQuestions"]);
  });
});
