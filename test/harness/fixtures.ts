// The fixture layout and its expectation markers.
//
// Layout: test/fixtures/<group>/<subject>/<fixture>
//   <group>    a rule id (SR-001), "_init" (init shapes), or "_presence" (products shown as present
//              and never judged; the subject is the product's id in the presence list: a hit shows
//              exactly that product, an ok shows no vendor at all, and neither has a finding or a
//              marker; variants are optional. A hit whose slug starts "also-judged" shows that vendor
//              once, judged, naming the forms its judged file does not read; "without-setup" shows a
//              judged vendor used through its own setup's forms with no setup call found; "own-setup"
//              shows a judged vendor set up where its loader is, nothing else)
//   <subject>  a vendor id (sentry, datadog-rum), or "_names", "_keys", "_other", or a send call (OW-001)
//   <fixture>  <kind>-<slug>[.mut-<variant>][.<ext>]: a single file, or a directory (no extension)
//              kind: hit (reports), ok (reports nothing at all), later (_init only: later calls)
//              variant: rename | reflow | restructure; every hit-* under a rule id has all three
//   _project/  optional, at the subject or group level: package.json, lockfile and other context
//              copied next to a single-file fixture (the nearest one wins).
//   _config.json  optional, at a directory fixture's root or in _project/: the tool configuration
//              the fixture is scanned with (declared product facts), in the configuration
//              file's format. The only way a fixture declares one; the CLI's own file name is never
//              used here, so the tool's name stays in src/name.ts.
//   _remote.json  optional, at a directory fixture's root: the PostHog project settings response the
//              fixture is scanned with, as if fetched with --resolve-remote for every setup that has a
//              key (fixtureRemote: no request is made; the time is fixed).
//
// Markers, in a comment on the line they refer to (any comment syntax: //, /* */, {/* */}, <!-- -->, #):
//   expect: <RULE-ID> <certainty> [suppressed]
//                                      a finding of that rule and certainty starts on this line;
//                                      "suppressed": a suppression comment applies to it
//   expect-init: <vendor> <shapeId>    an init site of that shape starts on this line (_init)
//   expect-later: <method>             a later call of that method starts on this line (_init)
//   expect-hidden: literals            every quoted text of 12 or more characters on this line (a
//                                      secret written there) appears in no output of any command,
//                                      in any format; any fixture, hit or ok, may carry it
// Secret keys: a fixture never holds a realistic vendor secret key (test/language/secret-values). It
// writes a synthetic key marker where the key goes (syntheticKeyMarker in secret-values.ts), and the
// copy that is scanned holds a made-up value of the knowledge base's shape in its place, on the same
// line (materialise); markers are read from that copy, so an expect-hidden line hides the value.
// A hit has at least one expect, expect-init or expect-later marker; an ok has none. The runner
// compares those markers and the output exactly.

import { cpSync, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { defaultConfig, loadConfig } from "../../src/config/config.ts";
import { createTargetFs } from "../../src/io/target-fs.ts";
import { CERTAINTY_ORDER, type Certainty, type RemoteSiteResult, type ToolConfig } from "../../src/types.ts";
import { runInventory } from "../../src/pipeline.ts";
import { maskedUrl, planRemote } from "../../src/remote/plan.ts";
import { materialiseSecretsIn } from "./secret-values.ts";
import { tempDir } from "./tree.ts";

export type FixtureKind = "hit" | "ok" | "later";
export type Variant = "rename" | "reflow" | "restructure";
export const VARIANTS: readonly Variant[] = ["rename", "reflow", "restructure"];

export interface FixtureName {
  kind: FixtureKind;
  slug: string;
  variant: Variant | null;
  /** "" for a directory fixture, else the extension without the dot (may contain dots: "test.ts"). */
  ext: string;
}

const NAME_RE = /^(hit|ok|later)-([a-z0-9]+(?:-[a-z0-9]+)*)(?:\.mut-(rename|reflow|restructure))?(?:\.([A-Za-z0-9]+(?:\.[A-Za-z0-9]+)*))?$/;
const GROUP_RE = /^(?:[A-Z]{2}-\d{3}|_init|_presence)$/;
const SUBJECT_RE = /^(?:_[a-z]+|[a-z0-9$]+(?:[-.][a-z0-9]+)*)$/;

export function parseFixtureName(name: string): FixtureName | null {
  const m = NAME_RE.exec(name);
  if (!m) return null;
  return { kind: m[1] as FixtureKind, slug: m[2] as string, variant: (m[3] as Variant | undefined) ?? null, ext: m[4] ?? "" };
}

export interface Fixture {
  /** Path under test/fixtures, POSIX. */
  rel: string;
  abs: string;
  group: string;
  subject: string;
  name: FixtureName;
  isDir: boolean;
}

export interface LayoutProblem {
  path: string;
  problem: string;
}

/** Lists fixtures and checks the layout. Pure over a listing, so it can be tested on a synthetic one. */
export function checkLayout(entries: readonly { rel: string; isDir: boolean }[]): { fixtures: Omit<Fixture, "abs">[]; problems: LayoutProblem[] } {
  const fixtures: Omit<Fixture, "abs">[] = [];
  const problems: LayoutProblem[] = [];
  for (const e of entries) {
    const parts = e.rel.split("/");
    if (parts.length !== 3) {
      if (e.rel === "README.md") continue;
      if (parts.length < 3 && !e.isDir) problems.push({ path: e.rel, problem: "files belong at <group>/<subject>/<fixture>" });
      continue;
    }
    const [group, subject, name] = parts as [string, string, string];
    if (!GROUP_RE.test(group)) problems.push({ path: e.rel, problem: `group "${group}" is not a rule id, _init or _presence` });
    if (!SUBJECT_RE.test(subject) && subject !== "_project") problems.push({ path: e.rel, problem: `subject "${subject}" is not a vendor id or _name` });
    if (subject === "_project" || name === "_project") continue;
    const parsed = parseFixtureName(name);
    if (!parsed) {
      problems.push({ path: e.rel, problem: `"${name}" is not <hit|ok|later>-<slug>[.mut-<variant>][.<ext>]` });
      continue;
    }
    if (parsed.kind === "later" && group !== "_init") problems.push({ path: e.rel, problem: "later-* fixtures belong under _init" });
    if (parsed.variant !== null && parsed.kind !== "hit") problems.push({ path: e.rel, problem: "only hit-* fixtures have variants" });
    if (e.isDir && parsed.ext !== "") problems.push({ path: e.rel, problem: "a directory fixture has no extension" });
    fixtures.push({ rel: e.rel, group, subject, name: parsed, isDir: e.isDir });
  }
  const key = (f: Omit<Fixture, "abs">): string => `${f.group}/${f.subject}/${f.name.kind}-${f.name.slug}`;
  const byBase = new Map<string, Omit<Fixture, "abs">[]>();
  for (const f of fixtures) byBase.set(key(f), [...(byBase.get(key(f)) ?? []), f]);
  for (const [base, group] of [...byBase.entries()].sort()) {
    const original = group.filter((f) => f.name.variant === null);
    if (original.length !== 1) {
      problems.push({ path: base, problem: original.length === 0 ? "variant without its original" : "more than one original" });
    }
    const first = group[0];
    if (first && first.name.kind === "hit" && first.group !== "_init" && first.group !== "_presence") {
      for (const v of VARIANTS) {
        if (!group.some((f) => f.name.variant === v)) problems.push({ path: base, problem: `missing variant .mut-${v}` });
      }
    }
  }
  return { fixtures, problems: problems.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)) };
}

export function listFixtureTree(root: string): { rel: string; isDir: boolean }[] {
  if (!existsSync(root)) return [];
  const out: { rel: string; isDir: boolean }[] = [];
  const walk = (dir: string, rel: string, depth: number): void => {
    for (const name of readdirSync(dir).sort()) {
      const abs = path.join(dir, name);
      const r = rel === "" ? name : `${rel}/${name}`;
      const isDir = statSync(abs).isDirectory();
      out.push({ rel: r, isDir });
      if (isDir && depth < 2) walk(abs, r, depth + 1);
    }
  };
  walk(root, "", 0);
  return out;
}

export type Expectation =
  /** `suppressed`: the finding is reported with status "suppressed" (a suppression comment applies). */
  | { marker: "expect"; ruleId: string; certainty: Certainty; suppressed?: true; file: string; line: number }
  | { marker: "expect-init"; vendor: string; shapeId: string; file: string; line: number }
  | { marker: "expect-later"; method: string; file: string; line: number };

// Marker arguments are words of [A-Za-z0-9_.$/-]; leave a space before a comment closer such as -->.
const MARKER_RE = /\b(expect|expect-init|expect-later|expect-hidden):\s*([\w.$/-]+)(?:\s+([\w.$/-]+))?(?:\s+(suppressed)\b)?/g;

/** A text an expect-hidden line writes in quotes, which no output may hold. */
export interface HiddenText {
  text: string;
  file: string;
  line: number;
}

/** The quoted texts of 12 or more characters on a line (', " or `; the marker's own comment holds none). */
export function quotedTexts(lineText: string): string[] {
  // Every quoted text in turn (a short one too, so its closing quote never opens another), then the long ones.
  return [...lineText.matchAll(/(["'`])((?:(?!\1)[^\\\n]|\\.)*)\1/g)].map((m) => m[2] as string).filter((t) => t.length >= 12);
}

export function parseMarkers(file: string, text: string): { expectations: Expectation[]; problems: string[]; hidden: HiddenText[] } {
  const expectations: Expectation[] = [];
  const problems: string[] = [];
  const hidden: HiddenText[] = [];
  text.split("\n").forEach((lineText, i) => {
    const line = i + 1;
    for (const m of lineText.matchAll(MARKER_RE)) {
      const [, marker, a, b, c] = m as unknown as [string, string, string, string | undefined, string | undefined];
      if (marker === "expect-hidden") {
        const texts = quotedTexts(lineText);
        if (a !== "literals" || texts.length === 0) problems.push(`${file}:${line}: "expect-hidden: literals" on a line that writes a quoted text expected`);
        else hidden.push(...texts.map((t) => ({ text: t, file, line })));
      } else if (marker === "expect") {
        if (!/^[A-Z]{2}-\d{3}$/.test(a) || b === undefined || !(CERTAINTY_ORDER as readonly string[]).includes(b)) {
          problems.push(`${file}:${line}: "expect: <RULE-ID> <certainty>" expected`);
        } else expectations.push({ marker, ruleId: a, certainty: b as Certainty, ...(c === "suppressed" ? { suppressed: true as const } : {}), file, line });
      } else if (marker === "expect-init") {
        if (b === undefined) problems.push(`${file}:${line}: "expect-init: <vendor> <shapeId>" expected`);
        else expectations.push({ marker, vendor: a, shapeId: b, file, line });
      } else {
        expectations.push({ marker: "expect-later", method: a, file, line });
      }
    }
  });
  return { expectations, problems, hidden };
}

/**
 * Copies a fixture into a fresh target: a directory as is, a file with the nearest _project/ beside
 * it; then replaces each synthetic key marker in the copy with its value (materialiseSecretsIn).
 */
export function materialise(fixturesRoot: string, f: Omit<Fixture, "abs">): string {
  const target = tempDir("fixture");
  const abs = path.join(fixturesRoot, ...f.rel.split("/"));
  if (f.isDir) cpSync(abs, target, { recursive: true, verbatimSymlinks: true });
  else {
    for (const projectDir of [path.join(fixturesRoot, f.group, f.subject, "_project"), path.join(fixturesRoot, f.group, "_project")]) {
      if (existsSync(projectDir)) {
        cpSync(projectDir, target, { recursive: true, verbatimSymlinks: true });
        break;
      }
    }
    cpSync(abs, path.join(target, path.basename(abs)));
  }
  materialiseSecretsIn(target);
  return target;
}

/** The fixture's own configuration file, read in the configuration file's format. */
export const FIXTURE_CONFIG = "_config.json";

/** The configuration a materialised fixture is scanned with: its _config.json, else the default. */
export function fixtureConfig(target: string): ToolConfig {
  const file = path.join(target, FIXTURE_CONFIG);
  return existsSync(file) ? loadConfig(createTargetFs(target), file) : defaultConfig();
}

/** The fixture's project settings response (`_remote.json`), as if fetched with --resolve-remote. */
export const FIXTURE_REMOTE = "_remote.json";

/** The configuration with the settings of `_remote.json` given to every PostHog setup with a key, or the configuration as it is when there is none. */
export function fixtureRemote(target: string, config: ToolConfig): ToolConfig {
  const file = path.join(target, FIXTURE_REMOTE);
  if (!existsSync(file)) return config;
  const body = JSON.parse(readFileSync(file, "utf8")) as { sessionRecording: false | Record<string, unknown> };
  const run = runInventory({ target, config, experimental: false });
  const plans = planRemote(run.report.inits, [], {}, (f) => run.fs.readText(f));
  const sites: Record<string, RemoteSiteResult> = {};
  for (const p of plans) {
    sites[p.siteId] =
      p.key === null
        ? { fetched: false, reason: p.reason ?? "no key", tried: [] }
        : { fetched: true, fetchedAt: "2026-01-01T00:00:00Z", url: maskedUrl(p.bases[0] as string, p.key.value), keyFrom: p.key.from, sessionRecording: body.sessionRecording };
  }
  return { ...config, remote: { sites } };
}

/** All markers in a materialised target, with target-relative file paths. */
export function collectMarkers(target: string): { expectations: Expectation[]; problems: string[]; hidden: HiddenText[] } {
  const expectations: Expectation[] = [];
  const problems: string[] = [];
  const hidden: HiddenText[] = [];
  const walk = (dir: string, rel: string): void => {
    for (const name of readdirSync(dir).sort()) {
      const abs = path.join(dir, name);
      const r = rel === "" ? name : `${rel}/${name}`;
      if (statSync(abs).isDirectory()) walk(abs, r);
      else {
        const parsed = parseMarkers(r, readFileSync(abs, "utf8"));
        expectations.push(...parsed.expectations);
        problems.push(...parsed.problems);
        hidden.push(...parsed.hidden);
      }
    }
  };
  walk(target, "");
  return { expectations, problems, hidden };
}

/**
 * Fixtures that state an SDK fact the knowledge base does not record yet (never decided from an
 * unverified fact). They run against the synthetic knowledge base of their own tests and are skipped,
 * with this reason, against the knowledge base of the build.
 */
export const KB_GAPS: Readonly<Record<string, string>> = {
  "_init/sentry/hit-astro-auto-init": "the knowledge base does not record the export form of the Astro integration call (sentry-astro-auto-init has no machine match)",
};
