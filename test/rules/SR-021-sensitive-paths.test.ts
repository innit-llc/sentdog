// SR-021: a view declared in declared.sensitivePaths with no replay masking marker, for a replay
// whose text masking is off. The declared file is read although it never mentions an SDK.

import { rmSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { CONFIG_FILE_NAME } from "../../src/name.ts";
import { tempDir, writeTree, type TreeSpec } from "../harness/tree.ts";
import { runCli } from "../report/ci-tree.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const DEPS = { "@sentry/react": "10.30.0" };
const base = (mask: string, view: string, extra: TreeSpec = {}, config: unknown = { declared: { sensitivePaths: ["src/billing/**"] } }): TreeSpec => ({
  "package.json": JSON.stringify({ name: "sample-app", version: "1.0.0", private: true, main: "src/main.tsx", dependencies: DEPS }, null, 2),
  "package-lock.json": JSON.stringify({ name: "sample-app", lockfileVersion: 3, packages: { "": { name: "sample-app", dependencies: DEPS }, "node_modules/@sentry/react": { version: "10.30.0" } } }, null, 2),
  [CONFIG_FILE_NAME]: JSON.stringify(config, null, 2),
  "src/main.tsx": [
    'import * as Sentry from "@sentry/react";',
    'import { Invoice } from "./billing/Invoice";',
    "Sentry.init({",
    '  dsn: "https://public@o1.ingest.de.sentry.io/1",',
    "  replaysSessionSampleRate: 0.1,",
    `  integrations: [Sentry.replayIntegration({ ${mask} })],`,
    "});",
    "export const page = Invoice;",
    "",
  ].join("\n"),
  "src/billing/Invoice.tsx": view,
  ...extra,
});
const VIEW = ["export function Invoice() {", "  return (", "    <section>", "      <h1>Invoice</h1>", "    </section>", "  );", "}", ""].join("\n");

type Json = Record<string, any>;
function sr021(spec: TreeSpec): Json[] {
  const root = tempDir("sr021");
  dirs.push(root);
  writeTree(root, spec);
  return (JSON.parse(runCli(["scan", "--target", root, "--format", "json"]).out) as Json).findings.filter((f: Json) => f.ruleId === "SR-021");
}

describe("SR-021: declared-sensitive view is not masked", () => {
  it("reports the view's first element, set in code, as high, naming the declaration", () => {
    const got = sr021(base("maskAllText: false", VIEW));
    expect(got.map((f) => `${f.certainty} ${f.severity} ${f.location.file}:${f.location.startLine}`)).toEqual(["code error src/billing/Invoice.tsx:3"]);
    expect(got[0]?.message.facts[0]).toBe(`src/billing/Invoice.tsx is declared sensitive (${CONFIG_FILE_NAME}:3, declared.sensitivePaths)`);
  });

  it("says nothing when the view carries a masking marker, when text is masked, or when nothing is declared", () => {
    expect(sr021(base("maskAllText: false", VIEW.replace("<section>", '<section className="sentry-mask">')))).toEqual([]);
    expect(sr021(base("maskAllText: false", VIEW.replace("<h1>", '<h1 className="sentry-block">')))).toEqual([]);
    expect(sr021(base("maskAllText: true", VIEW))).toEqual([]);
    expect(sr021(base("maskAllText: false", VIEW, {}, {}))).toEqual([]);
  });

  it("is at most unclear when a marker elsewhere may wrap the view, or the class is an expression", () => {
    const wrapper = { "src/Shell.tsx": ['export function Shell(p: { children: unknown }) {', '  return <main className="sentry-mask">{p.children as never}</main>;', "}", ""].join("\n") };
    expect(sr021(base("maskAllText: false", VIEW, wrapper)).map((f) => f.certainty)).toEqual(["unresolved"]);
    expect(sr021(base("maskAllText: false", VIEW.replace("<section>", "<section className={cls}>"))).map((f) => f.certainty)).toEqual(["unresolved"]);
    // A marker the knowledge base has not verified never decides: it only lowers certainty.
    expect(sr021(base("maskAllText: false", VIEW.replace("<section>", "<section data-sentry-mask>"))).map((f) => f.certainty)).toEqual(["unresolved"]);
  });
});

describe("SR-021: declared.sensitivePaths entries", () => {
  it("an entry that names a folder, with or without a trailing slash or a leading ./, covers the files under it", () => {
    for (const entry of ["src/billing", "src/billing/", "./src/billing", "src/*", "."]) {
      const got = sr021(base("maskAllText: false", VIEW, {}, { declared: { sensitivePaths: [entry] } }));
      expect(got.map((f) => `${f.certainty} ${f.location.file}`), entry).toEqual(["code src/billing/Invoice.tsx"]);
    }
    // A file entry still names that file only, and a folder name is not a prefix of another name.
    expect(sr021(base("maskAllText: false", VIEW, {}, { declared: { sensitivePaths: ["src/billing/Invoice.tsx"] } })).length).toBe(1);
    expect(sr021(base("maskAllText: false", VIEW, {}, { declared: { sensitivePaths: ["src/bill"] } }))).toEqual([]);
  });
});

// The init's mask selectors and the markers written through helpers, constants and wrappers.
describe("SR-021 reads every mask selector and marker before it calls a view unmasked", () => {
  it("reads replay.mask beside maskAllText: a definite selector that matches the view reports nothing, any other selector caps it", () => {
    const table = VIEW.replace("<section>", '<section className="ledger">');
    expect(sr021(base('maskAllText: false, mask: [".ledger"]', table))).toEqual([]);
    expect(sr021(base('maskAllText: false, mask: ["section.ledger"]', table))).toEqual([]);
    expect(sr021(base('maskAllText: false, mask: [".other"]', table)).map((f) => f.certainty)).toEqual(["unresolved"]);
    expect(sr021(base("maskAllText: false, mask: selectors", table)).map((f) => f.certainty)).toEqual(["unresolved"]);
  });

  it("a word a class expression always holds is a marker; one under a condition only caps the finding", () => {
    const own = (cls: string): string => VIEW.replace("<section>", `<section className={${cls}}>`);
    for (const cls of ['clsx("sentry-mask", p.cls)', 'cn("a", ["sentry-mask"])', 'classNames({ "sentry-mask": true })', "`${p.cls} sentry-mask`", '"sentry-mask " + p.cls', 'p.on ? "sentry-mask a" : "b sentry-mask"']) {
      expect(sr021(base("maskAllText: false", own(cls))), cls).toEqual([]);
    }
    for (const cls of ['clsx({ "sentry-mask": p.on })', 'p.on && "sentry-mask"', "`${p.cls}sentry-mask`", '"sentry-mask" + p.cls', 'wrap("sentry-mask")']) {
      expect(sr021(base("maskAllText: false", own(cls))).map((f) => f.certainty), cls).toEqual(["unresolved"]);
    }
  });

  it("a marker name written anywhere else (a wrapper's helper, a constant, the view itself in another form) caps the finding at unclear", () => {
    const wrapper = { "src/ui/Masked.tsx": ['import clsx from "clsx";', "export function Masked(p: { children: unknown; className?: string }) {", '  return <div className={clsx("sentry-mask", p.className)}>{p.children as never}</div>;', "}", ""].join("\n") };
    expect(sr021(base("maskAllText: false", VIEW, wrapper)).map((f) => f.certainty)).toEqual(["unresolved"]);
    const constant = { "src/ui/privacy.ts": 'export const HIDDEN = "sentry-mask";\n' };
    expect(sr021(base("maskAllText: false", VIEW, constant)).map((f) => f.certainty)).toEqual(["unresolved"]);
    const spread = ['const hide = { "data-sentry-block": "" };', ...VIEW.replace("<section>", "<section {...hide}>").split("\n")].join("\n");
    const got = sr021(base("maskAllText: false", spread));
    expect(got.map((f) => f.certainty)).toEqual(["unresolved"]);
    expect(got[0]?.message.inferences.map((i: Json) => i.text)).toContain("data-sentry-block is written in the view in a form this check does not read on an element, and an element may carry it");
    // A longer name that only contains a marker's name is not that marker.
    expect(sr021(base("maskAllText: false", VIEW, { "src/ui/names.ts": 'export const X = "sentry-masking-off";\n' })).map((f) => f.certainty)).toEqual(["code"]);
  });
});

// CM4 re-check of B1: a block list covers the text of the elements it matches (a blocked element is
// recorded as an empty placeholder), and an unblock or unmask list may undo a covering mask or block.
describe("SR-021 counts a block that covers the view as covering its text", () => {
  const table = VIEW.replace("<section>", '<section className="ledger">');

  it("a definite block selector that matches the view reports nothing; any other block selector caps it", () => {
    expect(sr021(base('maskAllText: false, block: [".ledger"]', table))).toEqual([]);
    expect(sr021(base('maskAllText: false, block: ["section"]', table))).toEqual([]);
    expect(sr021(base('maskAllText: false, block: [".other"]', table)).map((f) => f.certainty)).toEqual(["unresolved"]);
    expect(sr021(base("maskAllText: false, block: blocked", table)).map((f) => f.certainty)).toEqual(["unresolved"]);
    const got = sr021(base('maskAllText: false, block: [".other"]', table));
    expect(got[0]?.message.inferences.map((i: Json) => i.text)).toContain("A mask or block selector is written for the init and may match an element that wraps this view");
  });

  it("an unblock or unmask list written for the init keeps a covered view at most unclear, naming what covers it", () => {
    expect(sr021(base('maskAllText: false, block: [".ledger"], unblock: []', table))).toEqual([]);
    const unblocked = sr021(base('maskAllText: false, block: [".ledger"], unblock: [".ledger"]', table));
    expect(unblocked.map((f) => f.certainty)).toEqual(["unresolved"]);
    expect(unblocked[0]?.message.facts[1]).toBe("replay.block lists .ledger, which matches <section> of it");
    expect(unblocked[0]?.message.inferences.map((i: Json) => i.text).join("\n")).toContain("replay.unblock may undo the mask or block for an element of the view");
    expect(sr021(base('maskAllText: false, mask: [".ledger"], unmask: [".row"]', table)).map((f) => f.certainty)).toEqual(["unresolved"]);
    const marked = sr021(base('maskAllText: false, unmask: [".row"]', VIEW.replace("<section>", '<section className="sentry-mask">')));
    expect(marked.map((f) => f.certainty)).toEqual(["unresolved"]);
    expect(marked[0]?.message.facts[1]).toBe("An element of it carries sentry-mask");
  });

  it("reads PostHog's session_recording.blockSelector the same way", () => {
    const deps = { "posthog-js": "1.300.0" };
    const posthog = (recording: string): TreeSpec => ({
      "package.json": JSON.stringify({ name: "sample-app", version: "1.0.0", private: true, main: "src/main.tsx", dependencies: deps }, null, 2),
      "package-lock.json": JSON.stringify({ name: "sample-app", lockfileVersion: 3, packages: { "": { name: "sample-app", dependencies: deps }, "node_modules/posthog-js": { version: "1.300.0" } } }, null, 2),
      [CONFIG_FILE_NAME]: JSON.stringify({ declared: { sensitivePaths: ["src/billing/**"] } }, null, 2),
      "src/main.tsx": ['import posthog from "posthog-js";', 'import { Invoice } from "./billing/Invoice";', `posthog.init("phc_sample", { api_host: "https://eu.i.posthog.com", session_recording: { ${recording} } });`, "export const page = Invoice;", ""].join("\n"),
      "src/billing/Invoice.tsx": table,
    });
    expect(sr021(posthog("maskAllInputs: true")).map((f) => f.certainty)).toEqual(["dashboard"]);
    expect(sr021(posthog('blockSelector: ".ledger"'))).toEqual([]);
    expect(sr021(posthog('blockSelector: ".other"')).map((f) => f.certainty)).toEqual(["unresolved"]);
  });
});
