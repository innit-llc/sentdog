// Where action.yml's upload files the results. GitHub's upload action (codeql-action upload-sarif)
// files them under its `ref` and `sha` inputs, which default to GITHUB_REF and GITHUB_SHA. Under
// `pull_request_target` those are the base branch and its latest commit, so the action must give the
// upload the pull request's own ref and head commit there, never the defaults; for a pull request
// from a fork (whose `ref` and `sha` the upload action says it ignores), or when the scanned checkout
// is not the pull request's head commit (the trigger's default checkout is the base branch's, whose
// results would show as the pull request's analysis), it must not upload at all. Every other trigger
// keeps the defaults (both inputs empty).
//
// The steps are read from action.yml as written: each step's `if:` is evaluated and its `env:` and
// `with:` are rendered from a `github` context per trigger with a small evaluator of the expression
// forms the file uses (paths, string literals, ==, !=, &&, ||, !, parentheses; anything else fails
// the test), and the step that decides the ref is run with bash. Running the action on GitHub is the
// private CI's test.

import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { TOOL_NAME } from "../../src/name.ts";
import { PACKAGE_ROOT } from "../harness/paths.ts";
import { tempDir } from "../harness/tree.ts";

const TEXT = readFileSync(path.join(PACKAGE_ROOT, "action.yml"), "utf8");

// ---------------------------------------------------------------------------------------------
// Reading action.yml: the inputs' defaults and the composite steps (the subset of YAML it uses).

interface Step {
  id?: string;
  if?: string;
  uses?: string;
  run?: string;
  env: Record<string, string>;
  with: Record<string, string>;
}

const indentOf = (l: string): number => l.length - l.trimStart().length;

/** A plain or double-quoted scalar, without a trailing comment. */
function scalar(raw: string): string {
  const v = raw.trim();
  if (v.startsWith('"')) return JSON.parse(v) as string;
  if (v.startsWith("'")) return v.slice(1, -1).replace(/''/g, "'");
  return v.replace(/\s+#.*$/, "");
}

function parseSteps(text: string): Step[] {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => l === "  steps:");
  const steps: Step[] = [];
  let step: Step | null = null;
  let map: Record<string, string> | null = null;
  let block: string[] | null = null;
  let blockIndent = 0;
  for (const l of lines.slice(start + 1)) {
    if (block !== null) {
      if (l.trim() === "" || indentOf(l) >= blockIndent) {
        block.push(l);
        continue;
      }
      (step as Step).run = `${block.map((b) => b.slice(blockIndent)).join("\n").trimEnd()}\n`;
      block = null;
    }
    if (l.trim() === "" || l.trim().startsWith("#")) continue;
    if (indentOf(l) < 4) break;
    let body = l;
    if (/^ {4}- /.test(l)) {
      step = { env: {}, with: {} };
      steps.push(step);
      map = null;
      body = `      ${l.slice(6)}`;
    }
    const m = /^( +)([\w-]+):(?: (.*))?$/.exec(body);
    if (m === null || step === null) throw new Error(`action.yml: line not read: ${l}`);
    const [, sp, key, value] = m as unknown as [string, string, string, string | undefined];
    if (sp.length === 8 && map !== null) {
      map[key] = scalar(value ?? "");
      continue;
    }
    if (sp.length !== 6) throw new Error(`action.yml: unexpected indentation: ${l}`);
    map = null;
    if (key === "env" || key === "with") map = step[key];
    else if (key === "run" && value === "|") {
      block = [];
      blockIndent = 8;
    } else if (key === "id" || key === "if" || key === "uses" || key === "run") step[key] = scalar(value ?? "");
  }
  if (block !== null && step !== null) step.run = `${block.map((b) => b.slice(blockIndent)).join("\n").trimEnd()}\n`;
  return steps;
}

function inputDefaults(text: string): Record<string, string> {
  const lines = text.split("\n");
  const out: Record<string, string> = {};
  let name: string | null = null;
  for (const l of lines.slice(lines.indexOf("inputs:") + 1)) {
    if (l.trim() === "") continue;
    if (indentOf(l) === 0) break;
    const head = /^ {2}([\w-]+):$/.exec(l);
    if (head !== null) {
      name = head[1] as string;
      out[name] = "";
      continue;
    }
    const def = /^ {4}default: (.*)$/.exec(l);
    if (def !== null && name !== null) out[name] = scalar(def[1] as string);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// The expression forms action.yml uses, evaluated as GitHub does for them (strings compared without
// regard to case, a missing property is null, && and || give one of their operands).

type Value = string | number | boolean | null | { [k: string]: Value } | Value[];

function evaluate(expr: string, ctx: Value): Value {
  const tokens = expr.match(/\s*(\|\||&&|==|!=|!|\(|\)|'(?:[^']|'')*'|[A-Za-z_][\w-]*(?:\.[A-Za-z_][\w-]*)*|\S)/g)?.map((t) => t.trim()) ?? [];
  let i = 0;
  const peek = (): string | undefined => tokens[i];
  const truthy = (v: Value): boolean => !(v === null || v === false || v === 0 || v === "");
  const str = (v: Value): string => (v === null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));
  const primary = (): Value => {
    const t = tokens[i++];
    if (t === undefined) throw new Error(`expression ends early: ${expr}`);
    if (t === "(") {
      const v = or();
      if (tokens[i++] !== ")") throw new Error(`")" expected: ${expr}`);
      return v;
    }
    if (t.startsWith("'")) return t.slice(1, -1).replace(/''/g, "'");
    if (t === "true" || t === "false") return t === "true";
    if (t === "null") return null;
    if (!/^[A-Za-z_][\w-]*(?:\.[A-Za-z_][\w-]*)*$/.test(t)) throw new Error(`form not read by this evaluator: ${t} in ${expr}`);
    let v: Value = ctx;
    for (const part of t.split(".")) v = v !== null && typeof v === "object" && !Array.isArray(v) ? (v[part] ?? null) : null;
    return v;
  };
  const unary = (): Value => {
    if (peek() === "!") {
      i++;
      return !truthy(unary());
    }
    return primary();
  };
  const cmp = (): Value => {
    const a = unary();
    const op = peek();
    if (op !== "==" && op !== "!=") return a;
    i++;
    const same = str(a).toLowerCase() === str(unary()).toLowerCase();
    return op === "==" ? same : !same;
  };
  const and = (): Value => {
    let v = cmp();
    while (peek() === "&&") {
      i++;
      const r = cmp();
      v = truthy(v) ? r : v;
    }
    return v;
  };
  const or = (): Value => {
    let v = and();
    while (peek() === "||") {
      i++;
      const r = and();
      v = truthy(v) ? v : r;
    }
    return v;
  };
  const v = or();
  if (i !== tokens.length) throw new Error(`form not read by this evaluator: ${tokens.slice(i).join(" ")} in ${expr}`);
  return v;
}

/** A value with `${{ }}` parts, rendered to the string the step receives. */
function render(value: string, ctx: Value): string {
  return value.replace(/\$\{\{([\s\S]*?)\}\}/g, (_, e: string) => {
    const v = evaluate(e, ctx);
    return v === null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
  });
}

const condition = (step: Step, ctx: Value): boolean => {
  if (step.if === undefined) return true;
  const v = evaluate(step.if.replace(/^\$\{\{([\s\S]*)\}\}$/, "$1"), ctx);
  return !(v === null || v === false || v === 0 || v === "");
};

// ---------------------------------------------------------------------------------------------

const STEPS = parseSteps(TEXT);
const REF_STEP = STEPS.find((s) => s.id === "upload-ref") as Step;
const UPLOAD = STEPS.find((s) => s.uses?.startsWith("github/codeql-action/upload-sarif@") === true) as Step;
const REPO = "owner/app";
const SARIF = `/runner/temp/${TOOL_NAME}-action/${TOOL_NAME}.sarif`;
const HEAD = "c".repeat(40);
const BASE = "b".repeat(40);

interface UploadRun {
  /** Whether the upload step runs. */
  runs: boolean;
  /** The upload step's inputs as rendered (null when it does not run). */
  with: Record<string, string> | null;
  stdout: string;
}

const roots: string[] = [];
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});

/** A folder for GITHUB_WORKSPACE that is not a git checkout. */
function plainFolder(): string {
  const dir = tempDir("upload-ref-plain");
  roots.push(dir);
  return dir;
}

/**
 * A git checkout of one commit (the commit's sha256 form when asked), with `sub` as a folder in it;
 * returns the folder and its HEAD. The user's git configuration is not read.
 */
function checkout(objectFormat: "sha1" | "sha256" = "sha1", sub = "app"): { dir: string; head: string } {
  const dir = tempDir("upload-ref-checkout");
  roots.push(dir);
  const env = { PATH: process.env["PATH"] ?? "", HOME: dir, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: path.join(dir, "no-config") };
  const git = (...args: string[]): string => execFileSync("git", ["-C", dir, ...args], { env, encoding: "utf8" }).trim();
  git("init", "-q", `--object-format=${objectFormat}`);
  mkdirSync(path.join(dir, sub), { recursive: true });
  writeFileSync(path.join(dir, sub, "main.js"), "export {};\n");
  git("add", "-A");
  git("-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", "commit", "-q", "-m", "fixture");
  return { dir, head: git("rev-parse", "HEAD") };
}

/**
 * The ref step and the upload step, for one `github` context, after a scan that exited `exitCode`,
 * with GITHUB_WORKSPACE at `workspace` (a folder that is not a git checkout when none is given).
 */
function uploadFor(github: Value, inputs: Record<string, string> = {}, exitCode = "1", workspace = plainFolder()): UploadRun {
  const ctx: { [k: string]: Value } = {
    github,
    inputs: { ...inputDefaults(TEXT), ...inputs },
    steps: { scan: { outputs: { "exit-code": exitCode, "sarif-file": SARIF } } },
  };
  let stdout = "";
  if (condition(REF_STEP, ctx)) {
    const dir = tempDir("upload-ref");
    try {
      const script = path.join(dir, "step.sh");
      const output = path.join(dir, "github-output.txt");
      writeFileSync(script, REF_STEP.run as string);
      writeFileSync(output, "");
      const env = Object.fromEntries(Object.entries(REF_STEP.env).map(([k, v]) => [k, render(v, ctx)]));
      // GitHub runs a composite step's bash with `--noprofile --norc -eo pipefail`.
      stdout = execFileSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", script], { env: { PATH: process.env["PATH"] ?? "", GITHUB_OUTPUT: output, GITHUB_WORKSPACE: workspace, ...env }, encoding: "utf8" });
      const outputs: { [k: string]: Value } = {};
      for (const line of readFileSync(output, "utf8").split("\n")) {
        const eq = line.indexOf("=");
        if (eq > 0) outputs[line.slice(0, eq)] = line.slice(eq + 1);
      }
      (ctx["steps"] as { [k: string]: Value })["upload-ref"] = { outputs };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  const runs = condition(UPLOAD, ctx);
  return { runs, with: runs ? Object.fromEntries(Object.entries(UPLOAD.with).map(([k, v]) => [k, render(v, ctx)])) : null, stdout };
}

const pr = (number: Value, sha: Value, headRepo: Value): Value => ({ number, head: { sha, repo: headRepo === null ? null : { full_name: headRepo } }, base: { sha: BASE, repo: { full_name: REPO } } });
const context = (event_name: string, event: Value, ref: string): Value => ({ event_name, repository: REPO, ref, sha: BASE, event });

describe("where action.yml's upload files the results, per trigger", () => {
  it("reads the steps it renders: a ref step before the upload, which takes its ref and sha from it", () => {
    expect(STEPS.map((s) => s.id ?? s.uses?.split("@")[0] ?? "run")).toEqual(["scan", "upload-ref", "github/codeql-action/upload-sarif", "run"]);
    expect(UPLOAD.with).toEqual({
      sarif_file: "${{ steps.scan.outputs.sarif-file }}",
      category: "${{ inputs.category }}",
      ref: "${{ steps.upload-ref.outputs.ref }}",
      sha: "${{ steps.upload-ref.outputs.sha }}",
    });
    // The event's values reach the script only through the environment.
    expect(REF_STEP.run).not.toMatch(/\$\{\{/);
  });

  it("keeps the upload action's defaults (no ref, no sha) for push, pull_request, workflow_dispatch and schedule", () => {
    const cases: [string, Value, string][] = [
      ["push", {}, "refs/heads/main"],
      ["pull_request", { pull_request: pr(7, HEAD, REPO) }, "refs/pull/7/merge"],
      ["pull_request", { pull_request: pr(8, HEAD, "fork-owner/app") }, "refs/pull/8/merge"],
      ["workflow_dispatch", {}, "refs/heads/main"],
      ["schedule", {}, "refs/heads/main"],
    ];
    for (const [name, event, ref] of cases) {
      const r = uploadFor(context(name, event, ref));
      expect(r.runs, name).toBe(true);
      expect(r.with, name).toEqual({ sarif_file: SARIF, category: TOOL_NAME, ref: "", sha: "" });
      expect(r.stdout, name).toBe("");
    }
  });

  it("files a pull_request_target run that scanned the pull request's head commit under its own ref and that commit, never the base branch's", () => {
    const co = checkout();
    const r = uploadFor(context("pull_request_target", { pull_request: pr(42, co.head, REPO) }, "refs/heads/main"), {}, "1", co.dir);
    expect(r.runs).toBe(true);
    expect(r.with).toEqual({ sarif_file: SARIF, category: TOOL_NAME, ref: "refs/pull/42/head", sha: co.head });
    expect(r.stdout).toBe("");
    // A target folder inside the checkout reads the checkout's commit.
    expect(uploadFor(context("pull_request_target", { pull_request: pr(43, co.head, REPO) }, "refs/heads/main"), { target: "app" }, "1", co.dir).with).toMatchObject({ ref: "refs/pull/43/head", sha: co.head });
    const co256 = checkout("sha256");
    expect(co256.head).toMatch(/^[0-9a-f]{64}$/);
    expect(uploadFor(context("pull_request_target", { pull_request: pr(5, co256.head, REPO) }, "refs/heads/main"), {}, "1", co256.dir).with).toMatchObject({ ref: "refs/pull/5/head", sha: co256.head });
  });

  it("does not upload a pull_request_target run whose checkout is not the pull request's head commit (the trigger's default checkout of the base branch), and says so", () => {
    const co = checkout();
    expect(co.head).not.toBe(HEAD);
    const r = uploadFor(context("pull_request_target", { pull_request: pr(42, HEAD, REPO) }, "refs/heads/main"), {}, "1", co.dir);
    expect(r.runs).toBe(false);
    expect(r.stdout).toMatch(new RegExp(`^::warning::${TOOL_NAME} did not upload the results: the scanned checkout is ${co.head}, not the pull request's head commit ${HEAD}`));
  });

  it("does not upload a pull_request_target run when the scanned folder is not a git checkout (its commit cannot be read), and says so", () => {
    const r = uploadFor(context("pull_request_target", { pull_request: pr(42, HEAD, REPO) }, "refs/heads/main"), {}, "1", plainFolder());
    expect(r.runs).toBe(false);
    expect(r.stdout).toMatch(new RegExp(`^::warning::${TOOL_NAME} did not upload the results: the scanned checkout is not a commit git can read, not the pull request's head commit ${HEAD}`));
  });

  it("does not upload a pull_request_target run for a pull request from a fork, or one that names no pull request, and says so", () => {
    const cases: [string, Value][] = [
      ["fork", { pull_request: pr(9, HEAD, "fork-owner/app") }],
      ["deleted fork", { pull_request: pr(9, HEAD, null) }],
      ["no pull request", {}],
      ["sha not a commit id", { pull_request: pr(9, `${HEAD}$(touch x)`, REPO) }],
      ["number not a number", { pull_request: pr("9/merge", HEAD, REPO) }],
    ];
    for (const [name, event] of cases) {
      const r = uploadFor(context("pull_request_target", event, "refs/heads/main"));
      expect(r.runs, name).toBe(false);
      expect(r.stdout, name).toMatch(new RegExp(`^::warning::${TOOL_NAME} did not upload the results`));
    }
  });

  it("gives the upload a ref and a sha together or neither (the upload action stops on one without the other)", () => {
    const co = checkout();
    const events: [string, Value][] = [
      ["push", {}],
      ["pull_request", { pull_request: pr(7, co.head, REPO) }],
      ["pull_request_target", { pull_request: pr(7, co.head, REPO) }],
    ];
    for (const [name, event] of events) {
      const w = uploadFor(context(name, event, "refs/heads/main"), {}, "1", co.dir).with as Record<string, string>;
      expect(w["ref"] === "", name).toBe(w["sha"] === "");
    }
  });

  it("skips both steps when the upload is turned off or the tool could not run", () => {
    const prt = context("pull_request_target", { pull_request: pr(42, HEAD, REPO) }, "refs/heads/main");
    expect(uploadFor(prt, { upload: "false" })).toEqual({ runs: false, with: null, stdout: "" });
    expect(uploadFor(prt, {}, "2")).toEqual({ runs: false, with: null, stdout: "" });
    expect(uploadFor(context("push", {}, "refs/heads/main"), {}, "0").runs).toBe(true);
  });

  it("the evaluator refuses a form it does not read (so a new expression in action.yml cannot pass unread)", () => {
    expect(() => evaluate("contains(github.ref, 'x')", {})).toThrow(/not read/);
    expect(evaluate("a.b == 'X' && !c", { a: { b: "x" }, c: "" })).toBe(true);
    expect(evaluate("a || 'z'", { a: "" })).toBe("z");
  });
});
