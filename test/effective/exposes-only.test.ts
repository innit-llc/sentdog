// KbOption.exposesOnly (Smartlook `record({ emails, numbers, forms, ips })`):
// an option whose risky values unmask one part of its concern that the SDK masks by default. A risky
// value is an exposure of the concern; any other value, written or default, protects nothing and
// decides nothing: it reads as "unknown" and does not undo another option's decision.
// - Smartlook `record.emails` / `record.numbers` (bundled marks): page text is never "protected" by them.
// - OpenReplay `or.obscureTextEmails`, marked here only as a vehicle for the mechanism (a hypothetical
//   reading): beside `privateMode: true` the concern stays protected, so the mark's "unknown" is weak.
//   The bundled knowledge base reads it as never risky (`risky: []`): privateMode wipes all page text
//   before the e-mail starring is read, and without privateMode all page text is recorded anyway.

import { rmSync } from "node:fs";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config/config.ts";
import { createTargetFs } from "../../src/io/target-fs.ts";
import { loadKnowledgeBase } from "../../src/kb/load.ts";
import { validateKbVendor } from "../../src/kb/schema.ts";
import { runInventory } from "../../src/pipeline.ts";
import type { KbOption } from "../../src/types.ts";
import { tempDir, writeTree } from "../harness/tree.ts";

const kb = loadKnowledgeBase();
const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function option(vendor: string, id: string): KbOption {
  const o = kb.vendors.find((v) => v.vendor === vendor)?.options.find((x) => x.id === id);
  if (o === undefined) throw new Error(`no option ${vendor} ${id}`);
  return o;
}

/** replay.text of the one init in a page: "<state> <certainty> <exposedBy>". */
function replayText(pkg: string, version: string, script: string): string {
  const root = tempDir("exposes-only");
  dirs.push(root);
  const deps = { [pkg]: version };
  writeTree(root, {
    "package.json": JSON.stringify({ name: "app", version: "1.0.0", dependencies: deps }),
    "package-lock.json": JSON.stringify({ name: "app", lockfileVersion: 3, packages: { "": { name: "app", dependencies: deps }, [`node_modules/${pkg}`]: { version } } }),
    "index.html": `<script type="module">\n${script}\n</script>\n`,
  });
  const inits = runInventory({ target: root, config: loadConfig(createTargetFs(root), null), experimental: false }).report.inits;
  expect(inits).toHaveLength(1);
  const s = inits[0]?.effective.find((x) => x.concern === "replay.text");
  return s === undefined ? "none" : `${s.state} ${s.certainty} ${(s.exposedBy ?? []).join(",")}`.trim();
}

const smartlook = (record: string | null): string =>
  replayText("smartlook-client", "10.0.0", ['import Smartlook from "smartlook-client";', 'Smartlook.init("0123456789abcdef0123456789abcdef01234567", { region: "eu" });', ...(record === null ? [] : [`Smartlook.record({ ${record} });`])].join("\n"));

describe("Smartlook record({ emails, numbers }) only ever expose page text", () => {
  it("are marked in the bundled knowledge base", () => {
    for (const id of ["record.emails", "record.numbers"]) expect(option("smartlook", id).exposesOnly).toBe(true);
  });
  it("left out, or written false, page text is not protected: it stays unknown", () => {
    expect(smartlook(null)).toBe("unknown unresolved");
    expect(smartlook("emails: false, numbers: false")).toBe("unknown unresolved");
  });
  it("true is an exposure, at most dashboard (the project settings can stop recording)", () => {
    expect(smartlook("emails: true")).toBe("exposed dashboard record.emails");
    expect(smartlook("numbers: true, emails: false")).toBe("exposed dashboard record.numbers");
  });
});

describe("a value that is not risky does not undo another option's decision", () => {
  const saved: Partial<KbOption> = {};
  beforeEach(() => {
    const o = option("openreplay", "or.obscureTextEmails");
    saved.risky = o.risky;
    o.risky = [{ op: "equals", value: false }];
    o.exposesOnly = true;
  });
  afterEach(() => {
    const o = option("openreplay", "or.obscureTextEmails");
    if (saved.risky === undefined) delete o.risky;
    else o.risky = saved.risky;
    delete o.exposesOnly;
  });
  const openreplay = (config: string): string =>
    replayText("@openreplay/tracker", "19.1.3", ['import Tracker from "@openreplay/tracker";', `const tracker = new Tracker({ projectKey: "fixtureProjectKey01", ${config} });`, "tracker.start();"].join("\n"));

  it("privateMode true keeps page text protected beside the mark's default or a written true", () => {
    expect(openreplay("privateMode: true")).toBe("protected code");
    expect(openreplay("privateMode: true, obscureTextEmails: true")).toBe("protected code");
  });
  it("a risky value of the marked option still exposes", () => {
    expect(openreplay("privateMode: true, obscureTextEmails: false")).toBe("exposed code or.obscureTextEmails");
  });
});

describe("the knowledge-base check of exposesOnly", () => {
  const smartlookJson = (): Record<string, unknown> & { options: Record<string, unknown>[] } => JSON.parse(JSON.stringify(kb.vendors.find((v) => v.vendor === "smartlook")));
  const issues = (v: Record<string, unknown>): string[] => validateKbVendor(v).filter((i) => i.pointer.includes("exposesOnly")).map((i) => i.message).sort();
  it("accepts the bundled marks", () => expect(issues(smartlookJson())).toEqual([]));
  it("rejects a value other than true, a mark with no risky predicates, and a mark on an activating-only option", () => {
    const v = smartlookJson();
    const opt = (id: string) => v.options.find((o) => o["id"] === id) as Record<string, unknown>;
    opt("record.emails")["exposesOnly"] = false;
    delete opt("record.numbers")["risky"];
    opt("record.forms")["exposesOnly"] = true;
    opt("record.forms")["activatesOnly"] = true;
    expect(issues(v)).toEqual(["an option that only activates others exposes nothing itself", "must be true when present", "needs risky predicates (the values that expose)"]);
  });
});

describe("OpenReplay obscureTextEmails as bundled: it never decides whether page text is recorded", () => {
  const openreplay = (config: string): string =>
    replayText("@openreplay/tracker", "19.1.3", ['import Tracker from "@openreplay/tracker";', "const settings = globalThis.settings;", `const tracker = new Tracker({ projectKey: "fixtureProjectKey01", ${config} });`, "tracker.start();"].join("\n"));

  it("is never risky in the bundled knowledge base", () => expect(option("openreplay", "or.obscureTextEmails").risky).toEqual([]));
  it("privateMode true keeps page text protected whatever obscureTextEmails says", () => {
    expect(openreplay("privateMode: true, obscureTextEmails: false")).toBe("protected code");
    expect(openreplay("privateMode: true, obscureTextEmails: true")).toBe("protected code");
    expect(openreplay("privateMode: true, obscureTextEmails: settings.emails")).toBe("protected code");
  });
  it("without privateMode page text is recorded, starred e-mails or not", () => {
    expect(openreplay("obscureTextEmails: true")).toBe("exposed sdk-default or.privateMode");
    expect(openreplay("privateMode: false, obscureTextEmails: true")).toBe("exposed code or.privateMode");
  });
});
