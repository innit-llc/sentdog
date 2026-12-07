// The configuration file.
//
// Contract:
// - loadConfig reads `--config <file>` when given (the one file outside the target the tool may
//   read, because the user named it), else CONFIG_FILE_NAME in the target root when present.
// - Unknown keys and wrong types throw ConfigError (exit 2). Each declared value keeps its line.
// - `entries` names the app's entry files, relative to the target root (also when --config names a
//   file elsewhere). Each must be a file inside the target: a path that leaves it (`..`, an absolute
//   path, a link that resolves outside) or one that does not exist is a ConfigError (exit 2).
// - validateDeclaredDashboard checks `declared.dashboard` against the knowledge base: a vendor it
//   knows, and a setting the dashboard can set (an option id with dashboard.canSet).
//
// ToolConfig.file never holds an absolute path: a file inside the target is shown relative to it,
// a file outside it by its base name only.

import { readFileSync } from "node:fs";
import path from "node:path";
import { ConfigError } from "../errors.ts";
import { CONFIG_FILE_NAME } from "../name.ts";
import type { Declared, KnowledgeBase, RelPath, Severity, TargetFs, ToolConfig } from "../types.ts";

/** The configuration used when there is no file. */
export function defaultConfig(): ToolConfig {
  return {
    file: null,
    include: [],
    exclude: [],
    declared: {
      distribution: null,
      consentRequired: null,
      requireRegion: null,
      sensitivePaths: null,
      dashboard: {},
    },
    rules: {},
    experimental: false,
  };
}

// ---------------------------------------------------------------------------------------------
// A JSON reader that keeps the line of every value

type JsonNode =
  | { kind: "object"; line: number; entries: { key: string; line: number; value: JsonNode }[] }
  | { kind: "array"; line: number; items: JsonNode[] }
  | { kind: "string"; line: number; value: string }
  | { kind: "number"; line: number; value: number }
  | { kind: "boolean"; line: number; value: boolean }
  | { kind: "null"; line: number };

class JsonSyntax extends Error {
  readonly line: number;
  constructor(message: string, line: number) {
    super(message);
    this.line = line;
  }
}

function parseJsonWithLines(text: string): JsonNode {
  let i = 0;
  let line = 1;
  const ws = (): void => {
    while (i < text.length) {
      const c = text[i];
      if (c === "\n") line += 1;
      else if (c !== " " && c !== "\t" && c !== "\r") break;
      i += 1;
    }
  };
  const fail = (what: string): never => {
    throw new JsonSyntax(`not valid JSON: ${what}`, line);
  };
  const str = (): string => {
    const start = i;
    i += 1;
    while (i < text.length && text[i] !== '"') {
      if (text[i] === "\\") i += 1;
      if (text[i] === "\n") fail("line break inside a string");
      i += 1;
    }
    if (i >= text.length) fail("unterminated string");
    i += 1;
    try {
      return JSON.parse(text.slice(start, i)) as string;
    } catch {
      return fail("bad string escape");
    }
  };
  const value = (): JsonNode => {
    ws();
    const at = line;
    const c = text[i];
    if (c === "{") {
      i += 1;
      const entries: { key: string; line: number; value: JsonNode }[] = [];
      ws();
      if (text[i] === "}") {
        i += 1;
        return { kind: "object", line: at, entries };
      }
      for (;;) {
        ws();
        if (text[i] !== '"') fail("expected a key in double quotes");
        const keyLine = line;
        const key = str();
        ws();
        if (text[i] !== ":") fail(`expected ":" after "${key}"`);
        i += 1;
        const v = value();
        if (entries.some((e) => e.key === key)) throw new JsonSyntax(`"${key}" is given twice`, keyLine);
        entries.push({ key, line: keyLine, value: v });
        ws();
        if (text[i] === ",") {
          i += 1;
          continue;
        }
        if (text[i] === "}") {
          i += 1;
          return { kind: "object", line: at, entries };
        }
        fail('expected "," or "}"');
      }
    }
    if (c === "[") {
      i += 1;
      const items: JsonNode[] = [];
      ws();
      if (text[i] === "]") {
        i += 1;
        return { kind: "array", line: at, items };
      }
      for (;;) {
        items.push(value());
        ws();
        if (text[i] === ",") {
          i += 1;
          continue;
        }
        if (text[i] === "]") {
          i += 1;
          return { kind: "array", line: at, items };
        }
        fail('expected "," or "]"');
      }
    }
    if (c === '"') return { kind: "string", line: at, value: str() };
    const lit = /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(text.slice(i));
    if (lit === null) return fail("unexpected character");
    i += lit[0].length;
    if (lit[0] === "true" || lit[0] === "false") return { kind: "boolean", line: at, value: lit[0] === "true" };
    if (lit[0] === "null") return { kind: "null", line: at };
    return { kind: "number", line: at, value: Number(lit[0]) };
  };
  const root = value();
  ws();
  if (i < text.length) fail("text after the end of the document");
  return root;
}

// ---------------------------------------------------------------------------------------------
// Validation

const RULE_ID = /^[A-Z]{2}-\d{3}$/;
const RULE_VALUES: readonly ("off" | Severity)[] = ["off", "error", "warning", "note"];
const DISTRIBUTIONS = ["saas", "self-hosted", "both"] as const;

function objectEntries(node: JsonNode, where: string, err: (line: number, message: string) => never) {
  if (node.kind !== "object") return err(node.line, `${where} must be an object`);
  return node.entries;
}

function only(entries: readonly { key: string; line: number }[], allowed: readonly string[], where: string, err: (line: number, message: string) => never): void {
  for (const e of entries) {
    if (!allowed.includes(e.key)) err(e.line, `unknown key "${e.key}" in ${where} (allowed: ${allowed.join(", ")})`);
  }
}

function stringList(node: JsonNode, where: string, err: (line: number, message: string) => never): string[] {
  if (node.kind !== "array" || node.items.some((x) => x.kind !== "string")) return err(node.line, `${where} must be a list of strings`);
  return node.items.map((x) => (x as { value: string }).value);
}

function fromJson(root: JsonNode, displayPath: string): ToolConfig {
  const err = (line: number, message: string): never => {
    throw new ConfigError(displayPath, line, message);
  };
  const config = defaultConfig();
  const top = objectEntries(root, "the configuration", err);
  only(top, ["include", "exclude", "entries", "declared", "rules", "experimental", "resolveRemote"], "the configuration", err);
  const declared: {
    distribution: Declared<"saas" | "self-hosted" | "both"> | null;
    consentRequired: Declared<boolean> | null;
    requireRegion: Declared<string> | null;
    sensitivePaths: Declared<readonly string[]> | null;
    dashboard: Record<string, Record<string, Declared<string>>>;
  } = { distribution: null, consentRequired: null, requireRegion: null, sensitivePaths: null, dashboard: {} };
  const rules: Record<string, Declared<"off" | Severity>> = {};
  let include: string[] = [];
  let exclude: string[] = [];
  let experimental = false;
  let resolveRemote: Declared<boolean> | null = null;
  let entries: Declared<RelPath>[] | null = null;
  for (const { key, value } of top) {
    if (key === "include") include = stringList(value, '"include"', err);
    else if (key === "entries") {
      stringList(value, '"entries"', err);
      entries = (value as { items: { value: string; line: number }[] }).items.map((x) => ({ value: entryPath(x.value, x.line, err), line: x.line }));
    }
    else if (key === "exclude") exclude = stringList(value, '"exclude"', err);
    else if (key === "experimental") {
      if (value.kind !== "boolean") err(value.line, '"experimental" must be true or false');
      experimental = (value as { value: boolean }).value;
    } else if (key === "resolveRemote") {
      if (value.kind !== "boolean") err(value.line, '"resolveRemote" must be true or false');
      resolveRemote = { value: (value as { value: boolean }).value, line: value.line };
    } else if (key === "rules") {
      for (const r of objectEntries(value, '"rules"', err)) {
        if (!RULE_ID.test(r.key)) err(r.line, `"${r.key}" is not a rule id (expected e.g. SR-001)`);
        if (r.value.kind !== "string" || !(RULE_VALUES as readonly string[]).includes(r.value.value)) {
          err(r.value.line, `rule "${r.key}" must be one of ${RULE_VALUES.join(", ")}`);
        }
        rules[r.key] = { value: (r.value as { value: string }).value as "off" | Severity, line: r.value.line };
      }
    } else if (key === "declared") {
      const d = objectEntries(value, '"declared"', err);
      only(d, ["distribution", "consentRequired", "requireRegion", "sensitivePaths", "dashboard"], '"declared"', err);
      for (const { key: dk, value: dv } of d) {
        if (dk === "distribution") {
          if (dv.kind !== "string" || !(DISTRIBUTIONS as readonly string[]).includes(dv.value)) err(dv.line, `"declared.distribution" must be one of ${DISTRIBUTIONS.join(", ")}`);
          declared.distribution = { value: (dv as { value: string }).value as "saas" | "self-hosted" | "both", line: dv.line };
        } else if (dk === "consentRequired") {
          if (dv.kind !== "boolean") err(dv.line, '"declared.consentRequired" must be true or false');
          declared.consentRequired = { value: (dv as { value: boolean }).value, line: dv.line };
        } else if (dk === "requireRegion") {
          if (dv.kind !== "string" || dv.value.trim() === "") err(dv.line, '"declared.requireRegion" must be a region name, e.g. "eu"');
          declared.requireRegion = { value: (dv as { value: string }).value, line: dv.line };
        } else if (dk === "sensitivePaths") {
          declared.sensitivePaths = { value: stringList(dv, '"declared.sensitivePaths"', err), line: dv.line };
        } else {
          for (const vendor of objectEntries(dv, '"declared.dashboard"', err)) {
            const settings: Record<string, Declared<string>> = {};
            for (const s of objectEntries(vendor.value, `"declared.dashboard.${vendor.key}"`, err)) {
              if (s.value.kind !== "string") err(s.value.line, `"declared.dashboard.${vendor.key}.${s.key}" must be a string`);
              settings[s.key] = { value: (s.value as { value: string }).value, line: s.value.line };
            }
            declared.dashboard[vendor.key] = settings;
          }
        }
      }
    }
  }
  return { ...config, file: displayPath, include, exclude, declared, rules, experimental, ...(entries === null ? {} : { entries }), ...(resolveRemote === null ? {} : { resolveRemote }) };
}

/** An entry as written, made target-relative and POSIX (`./` and `a/../` folded); one that leaves the target is an error. */
function entryPath(written: string, line: number, err: (line: number, message: string) => never): RelPath {
  const slashes = written.replace(/\\/g, "/");
  if (slashes.trim() === "") return err(line, '"entries" must name files, not an empty text');
  if (path.posix.isAbsolute(slashes) || path.win32.isAbsolute(written)) return err(line, '"entries" names an absolute path; name each entry relative to the target');
  const norm = path.posix.normalize(slashes).replace(/\/+$/, "");
  if (norm === ".." || norm.startsWith("../") || norm === ".") return err(line, `"entries": "${written}" is outside the target`);
  return norm;
}

/** Every declared entry is a file inside the target (a link that resolves outside it is refused). */
function checkEntries(fs: TargetFs, config: ToolConfig): void {
  const file = config.file ?? CONFIG_FILE_NAME;
  for (const e of config.entries ?? []) {
    if (fs.readBytes(e.value) !== null) continue;
    const why = fs.refusal(e.value);
    if (why === "outside-target") throw new ConfigError(file, e.line, `"entries": "${e.value}" is outside the target`);
    throw new ConfigError(file, e.line, fs.exists(e.value) ? `"entries": "${e.value}" is not a file that can be read` : `"entries": "${e.value}" does not exist in the target`);
  }
}

function parseConfigText(text: string, displayPath: string): ToolConfig {
  let root: JsonNode;
  try {
    root = parseJsonWithLines(text.replace(/^﻿/, ""));
  } catch (e) {
    if (e instanceof JsonSyntax) throw new ConfigError(displayPath, e.line, e.message);
    throw e;
  }
  return fromJson(root, displayPath);
}

/** Reads the configuration: `explicitPath` (absolute, from --config) or the default file in the target. */
export function loadConfig(fs: TargetFs, explicitPath: string | null): ToolConfig {
  if (explicitPath === null) {
    const text = fs.readText(CONFIG_FILE_NAME);
    if (text === null) {
      const refusal = fs.refusal(CONFIG_FILE_NAME);
      if (refusal !== "outside-target" && refusal !== "not-utf8" && !fs.exists(CONFIG_FILE_NAME)) return defaultConfig();
      throw new ConfigError(CONFIG_FILE_NAME, null, `could not be read (${fs.refusal(CONFIG_FILE_NAME) ?? "unreadable"})`);
    }
    return checked(fs, parseConfigText(text, CONFIG_FILE_NAME));
  }
  const rel = path.relative(fs.root, explicitPath);
  const inside = rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
  const display = inside ? rel.split(path.sep).join("/") : path.basename(explicitPath);
  let text: string | null;
  if (inside) text = fs.readText(display);
  else {
    try {
      text = readFileSync(explicitPath, "utf8");
    } catch {
      text = null;
    }
  }
  if (text === null) throw new ConfigError(display, null, "could not be read");
  return checked(fs, parseConfigText(text, display));
}

function checked(fs: TargetFs, config: ToolConfig): ToolConfig {
  checkEntries(fs, config);
  return config;
}

/** Every declared dashboard setting names a knowledge-base vendor and a setting its dashboard can set. */
export function validateDeclaredDashboard(config: ToolConfig, kb: KnowledgeBase): void {
  const file = config.file ?? CONFIG_FILE_NAME;
  for (const vendorId of Object.keys(config.declared.dashboard).sort()) {
    const vendor = kb.vendors.find((v) => v.vendor === vendorId);
    const settings = config.declared.dashboard[vendorId] ?? {};
    const firstLine = Object.values(settings)[0]?.line ?? null;
    if (vendor === undefined) throw new ConfigError(file, firstLine, `"declared.dashboard.${vendorId}": unknown vendor (known: ${kb.vendors.map((v) => v.vendor).join(", ")})`);
    const settable = vendor.options.filter((o) => o.dashboard.canSet).map((o) => o.id).sort();
    for (const [id, declared] of Object.entries(settings)) {
      if (!settable.includes(id)) {
        throw new ConfigError(file, declared.line, `"declared.dashboard.${vendorId}.${id}" is not a dashboard setting of ${vendorId} (settings: ${settable.join(", ") || "none"})`);
      }
    }
  }
}
