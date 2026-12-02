// No string the tool can print holds build history or research process: `kb show`, `explain` and a
// scan's report in every format (text, JSON, SARIF, Markdown, --verbose) print only the strings of the
// source, the knowledge base and the scanned code, so the source's string literals, every printed field
// of the knowledge base and the rendered `kb show` and `explain` texts are read here. A printed string
// states the settled fact; an open point reads "not verified: <what>". The patterns are shared with
// the import and the export of the public tree (src/kb/schema.ts). Corpus tree ids are refused in every
// public file, comments included, by the citations test.

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { renderExplain, renderKbShow } from "../../src/cli/explain.ts";
import { loadKnowledgeBase } from "../../src/kb/load.ts";
import { buildHistoryMatches, isPrintedKbPointer, publicContentIssues } from "../../src/kb/schema.ts";
import { createStyle } from "../../src/report/style.ts";
import { RULES } from "../../src/rules/index.ts";
import { PACKAGE_ROOT } from "../harness/paths.ts";
import { sourceTexts } from "./text-sources.ts";

const KB_DIR = path.join(PACKAGE_ROOT, "kb");
const plain = createStyle(false);

function kbFiles(): { file: string; json: unknown }[] {
  const out = readdirSync(KB_DIR)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => ({ file: `kb/${f}`, json: JSON.parse(readFileSync(path.join(KB_DIR, f), "utf8")) as unknown }));
  out.push({ file: "kb/presence/list.json", json: JSON.parse(readFileSync(path.join(KB_DIR, "presence", "list.json"), "utf8")) as unknown });
  return out;
}

/** Printed strings of a knowledge-base file, with their pointers. */
function printedStrings(json: unknown): { pointer: string; text: string }[] {
  const out: { pointer: string; text: string }[] = [];
  const walk = (v: unknown, p: string): void => {
    if (typeof v === "string") {
      if (isPrintedKbPointer(p)) out.push({ pointer: p, text: v });
    } else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${p}/${i}`));
    else if (v !== null && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, `${p}/${k}`);
  };
  walk(json, "");
  return out;
}

describe("no build history in printed text", () => {
  it("the checker recognises build history (strings of the 0.1.0 candidate's knowledge base)", () => {
    for (const s of [
      "Per-version default: the survey's 'per-version default' note is confirmed",
      "Sends data to a second vendor; no concern fits exactly (open question).",
      "Added so that CN-001's Sends line says what still goes out",
      "Redaction list read from the doc page only (WebFetch summary of the page).",
      "code (or a consent platform / GTM consent tag; not researched)",
      "Added from the draft's faro.replay.maskAllInputs row",
      "Differs from Segment analytics-next (not checked there in this research).",
      "Added for ID-003 (Jitsu Classic, @jitsu/sdk-js).",
      "The draft's one row is split per package",
      "its rows restricted to the server packages (R3).",
      "takes its defaults from @launchdarkly/js-server-sdk-common 2.26.8 (K1).",
      "Survey said 'API not quoted here'; now quoted.",
      "Doc does not state image handling (fetch summary).",
      "Split from nr.session_replay.inline_images (whose where names both)",
      "m2f: opik-openai opened;",
      "(6.0.0 assumed, K1 open question 6)",
      "K1 section 4 and correction 6; lowers certainty only (dashboard).",
      "K7 section 3 and correction 1: the wrapped clients send",
      "Row 0: every published rrweb release in the range was opened",
      "Bisect (K8): first with the option 8.15.0",
      "Added (not in the draft).",
      "inference: no network send of impression events found in index.ts; OW-001 covers app forwarding.",
      'Plugin evidence: [{"kind":"cdn","url":"https://example.com/plugin.js","line":67}]',
      "Network and console capture settings (not researched)",
    ]) expect(buildHistoryMatches(s), s).not.toEqual([]);
  });

  it("settled facts, rule ids and ordinary words are not build history", () => {
    for (const s of [
      "Function run on every captured event; may edit properties. Added 1.187.0.",
      "Added in 2.0.0, the option defaults to off.",
      "AC-002 reads it; SR-001, ER-004 and SR-020 are rule ids",
      "files kept in Cloudflare R2 (the bucket) and an R2: prefix",
      "no default row; the rows are per package",
      "a draft message is saved before it is sent",
      "an m4a file and an m2 macro",
      "Not verified: the first 6.x version without a default processor (read as 6.0.0).",
      "open questions stay out of the shipped form",
    ]) expect(buildHistoryMatches(s), s).toEqual([]);
  });

  it("the knowledge base's printed strings (import and export refuse the same)", () => {
    const hits: string[] = [];
    for (const { file, json } of kbFiles()) {
      for (const i of publicContentIssues(json)) if (i.message.startsWith("printed text holds build history")) hits.push(`${file}#${i.pointer}: ${i.message}`);
    }
    expect(hits).toEqual([]);
  });

  it("a rule id in printed knowledge-base text names a rule the tool has", () => {
    const ids = new Set<string>(RULES.map((r) => r.id));
    const hits: string[] = [];
    for (const { file, json } of kbFiles()) {
      for (const s of printedStrings(json)) for (const m of s.text.matchAll(/\b[A-Z]{2}-\d{3}\b/g)) if (!ids.has(m[0])) hits.push(`${file}#${s.pointer}: ${m[0]}`);
    }
    expect(hits).toEqual([]);
  });

  it("the strings of the source (rule text, report and CLI wording)", () => {
    // A string that is only a rule id is data the code compares, not prose.
    const hits = sourceTexts()
      .filter((t) => !t.where.endsWith(" comment") && !/^[A-Z]{2}-\d{3}$/.test(t.text))
      .flatMap((t) => buildHistoryMatches(t.text).map((m) => `${t.where}: ${m.what} (${m.match})`));
    expect(hits).toEqual([]);
  });

  it("the rendered kb show and explain texts", () => {
    const kb = loadKnowledgeBase();
    const texts: { where: string; text: string }[] = RULES.map((r) => ({ where: `explain ${r.id}`, text: renderExplain(r.id, plain, kb) }));
    for (const v of kb.vendors) {
      texts.push({ where: `kb show ${v.vendor}`, text: renderKbShow(v.vendor, null, plain, kb) });
      for (const o of v.options) texts.push({ where: `kb show ${v.vendor} --option ${o.id}`, text: renderKbShow(v.vendor, o.id, plain, kb) });
    }
    // Evidence lines quote the vendor's own words (source, excerpt, quote, searched-for text).
    const own = (text: string): string => text.split("\n").filter((l) => !/^\s+(?:source|excerpt|quote|searched for): /.test(l)).join("\n");
    const hits = texts.flatMap((t) => buildHistoryMatches(own(t.text)).map((m) => `${t.where}: ${m.what} (${m.match})`));
    expect(hits).toEqual([]);
  });
});
