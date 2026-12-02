// Test-only stand-ins for the stages other groups build (knowledge-base lookup, semver, import
// resolution, versions), so the later stages can be tested in process before integration, and
// builders for synthetic init sites and knowledge bases written from scratch. The stand-ins follow
// the contracts' comments in the stub files; they are not the real implementations.

import type {
  CalleeRef,
  Concern,
  InitSite,
  KbDefault,
  KbDefaultLookup,
  KbFrameworkFiles,
  KbInitShape,
  KbLookupKey,
  KbOption,
  KbRegion,
  KbVendor,
  KnowledgeBase,
  LaterCall,
  LockfileIndex,
  PackageVersion,
  RelPath,
  ResolvedValue,
  SourceLocation,
  TargetFs,
  ToolConfig,
  VendorId,
} from "../../src/types.ts";
import { CONFIG_FILE_NAME } from "../../src/name.ts";

// ---------------------------------------------------------------------------------------------
// semver (group c), only what the tests use: x.y.z and space-separated comparators, "*", "a || b"

function parts(v: string): number[] | null {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(v.trim());
  return m === null ? null : [Number(m[1]), Number(m[2]), Number(m[3])];
}

export function compareVersions(a: string, b: string): number {
  const pa = parts(a) ?? [0, 0, 0];
  const pb = parts(b) ?? [0, 0, 0];
  for (let i = 0; i < 3; i += 1) if (pa[i] !== pb[i]) return (pa[i] as number) - (pb[i] as number);
  return 0;
}

export function parseVersion(v: string) {
  const p = parts(v);
  return p === null ? null : { major: p[0] as number, minor: p[1] as number, patch: p[2] as number, prerelease: [] };
}

export function satisfies(version: string, range: string): boolean | null {
  if (parts(version) === null) return null;
  if (range.trim() === "*") return true;
  return range.split("||").some((alt) =>
    alt.trim().split(/\s+/).every((c) => {
      const m = /^(>=|<=|>|<|=)?(\d+\.\d+\.\d+)$/.exec(c);
      if (m === null) return false;
      const d = compareVersions(version, m[2] as string);
      switch (m[1]) {
        case ">=":
          return d >= 0;
        case "<=":
          return d <= 0;
        case ">":
          return d > 0;
        case "<":
          return d < 0;
        default:
          return d === 0;
      }
    }),
  );
}

// ---------------------------------------------------------------------------------------------
// knowledge-base lookup (group d)

export function vendorOf(kb: KnowledgeBase, vendor: VendorId): KbVendor | null {
  return kb.vendors.find((v) => v.vendor === vendor) ?? null;
}

export function optionsForConcern(kb: KnowledgeBase, vendor: VendorId, concern: Concern): KbOption[] {
  return (vendorOf(kb, vendor)?.options ?? []).filter((o) => o.concern === concern).sort((a, b) => (a.id < b.id ? -1 : 1));
}

function capOf(d: KbDefault): KbDefaultLookup["certaintyCap"] {
  if (d.appliesTo?.kind === "delivered-script") return "vendor-default";
  return d.status === "verified-code" ? "sdk-default" : "vendor-default";
}

export function lookupDefault(kb: KnowledgeBase, key: KbLookupKey, optionId: string): KbDefaultLookup {
  const vendor = vendorOf(kb, key.vendor);
  const option = vendor?.options.find((o) => o.id === optionId);
  const none: KbDefaultLookup = { vendor: key.vendor, optionId, found: "none", value: null, status: null, matched: null, checked: vendor?.checked ?? "", certaintyCap: "unresolved" };
  if (option === undefined) return none;
  const usable = option.defaults.filter((d) => d.status !== "unverified");
  const version = key.version?.version ?? null;
  if (version === null) {
    const values = new Set(usable.map((d) => JSON.stringify(d.value)));
    const first = usable[0];
    if (first === undefined || values.size !== 1) return none;
    return { ...none, found: "exact", value: first.machine ?? first.value, status: first.status, matched: first.versions, certaintyCap: capOf(first) };
  }
  const exact = usable.find((d) => satisfies(version, d.versions) === true);
  if (exact !== undefined) return { ...none, found: "exact", value: exact.machine ?? exact.value, status: exact.status, matched: exact.versions, certaintyCap: capOf(exact) };
  return none;
}

// ---------------------------------------------------------------------------------------------
// import resolution (group b): relative paths with extension and index probing, through TargetFs

const EXTS = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts", ".vue", ".svelte", ".astro"];

function joinPosix(dir: string, rel: string): string | null {
  const out = dir === "" ? [] : dir.split("/");
  for (const seg of rel.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      if (out.length === 0) return null;
      out.pop();
    } else out.push(seg);
  }
  return out.join("/");
}

export function resolveImportPath(fs: TargetFs, fromFile: RelPath, source: string): RelPath | null {
  if (!source.startsWith(".")) return null;
  const dir = fromFile.includes("/") ? fromFile.slice(0, fromFile.lastIndexOf("/")) : "";
  const base = joinPosix(dir, source);
  if (base === null) return null;
  const candidates = [base, ...EXTS.map((e) => base + e), ...EXTS.map((e) => `${base}/index${e}`)];
  for (const c of candidates) {
    if (c !== "" && fs.exists(c) && fs.readText(c) !== null) return c;
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// versions (group c): the declared range of the nearest package.json, without its ^ or ~

export function resolvePackageVersion(fs: TargetFs, _index: LockfileIndex, fromFile: RelPath, pkg: string): PackageVersion {
  const dir = fromFile.includes("/") ? fromFile.slice(0, fromFile.lastIndexOf("/")) : "";
  const pj = dir === "" ? "package.json" : `${dir}/package.json`;
  const json = JSON.parse(fs.readText(pj) ?? "{}") as Record<string, Record<string, string> | undefined>;
  const range = json["dependencies"]?.[pkg] ?? json["devDependencies"]?.[pkg] ?? null;
  const version = range === null ? null : range.replace(/^[\^~]/, "");
  return { package: pkg, version: version !== null && /^\d+\.\d+\.\d+$/.test(version) ? version : null, range, source: { kind: "range", packageJson: pj, range: range ?? "", unreadLockfile: null } };
}

export function buildLockfileIndex(): LockfileIndex {
  return { lockfiles: [], entries: [], problems: [] };
}

// ---------------------------------------------------------------------------------------------
// Builders

export function loc(line: number, column = 1, file = "src/monitoring.ts"): SourceLocation {
  return { file, startLine: line, startColumn: column, endLine: line, endColumn: column + 1 };
}

const at = (line: number, file?: string) => ({ at: loc(line, 1, file), via: [] });

export const v = {
  lit: (value: string | number | boolean | null, line = 1, file?: string): ResolvedValue => ({ kind: "literal", value, origin: at(line, file) }),
  undef: (line = 1): ResolvedValue => ({ kind: "undefined", origin: at(line) }),
  env: (name: string, line = 1): ResolvedValue => ({ kind: "env", name, source: "process.env", origin: at(line) }),
  unknown: (text: string, line = 1): ResolvedValue => ({ kind: "unknown", reason: "expression", text, origin: at(line) }),
  fn: (line = 1): ResolvedValue => ({ kind: "function", origin: at(line) }),
  arr: (elements: ResolvedValue[], line = 1): ResolvedValue => ({ kind: "array", elements, origin: at(line) }),
  regex: (pattern: string, line = 1): ResolvedValue => ({ kind: "regex", pattern, flags: "", origin: at(line) }),
  oneOf: (options: ResolvedValue[], testText = "cond", line = 1): ResolvedValue => ({ kind: "one-of", operator: "?:", options, testText, origin: at(line) }),
  obj: (props: Record<string, ResolvedValue>, line = 1, opaque: ResolvedValue[] = []): ResolvedValue => ({
    kind: "object",
    properties: Object.entries(props).map(([key, value]) => ({ key, value, keyAt: value.origin.at })),
    opaque,
    origin: at(line),
  }),
  call: (callee: CalleeRef, args: ResolvedValue[], line = 1): Extract<ResolvedValue, { kind: "call" }> => ({ kind: "call", callee, isNew: false, args, origin: at(line) }),
};

export function later(method: string, args: ResolvedValue[], line: number): LaterCall {
  return { method, callee: { module: null, path: [method] }, args, location: loc(line), conditions: [], binding: "same-binding" };
}

export function site(over: Partial<InitSite> & { vendor?: VendorId } = {}): InitSite {
  const vendor = over.vendor ?? "acme";
  const location = over.location ?? loc(10);
  return {
    id: `${vendor}:${location.file}:${location.startLine}:${location.startColumn}`,
    vendor: vendor as VendorId,
    shapeId: "acme-init",
    package: "@acme/browser",
    delivery: "npm",
    scriptUrl: null,
    location,
    config: v.obj({}),
    key: null,
    integrations: [],
    laterCalls: [],
    conditions: [],
    inString: false,
    ...over,
  };
}

export function lookupKey(version: string | null = "2.0.0", vendor: VendorId = "acme" as VendorId): KbLookupKey {
  return {
    vendor,
    defaultsPackage: "@acme/browser",
    version: version === null ? null : { package: "@acme/browser", version, range: `^${version}`, source: { kind: "lockfile", file: "package-lock.json", manager: "npm", formatVersion: "3", line: 1 } },
    delivery: "npm",
    defaultsDate: null,
  };
}

export function kbDefault(versions: string, value: unknown, status: KbDefault["status"] = "verified-code", extra: Partial<KbDefault> = {}): KbDefault {
  return { versions, value, checkedVersions: [], status, evidence: [{ kind: "doc", url: "https://docs.example.test/options", quote: "q", retrieved: "2026-11-25" }], ...extra };
}

export function option(id: string, concern: Concern, over: Partial<KbOption> = {}): KbOption {
  return {
    id,
    concern,
    where: "",
    type: "boolean",
    defaults: [],
    riskyValues: [],
    effect: "",
    dashboard: { canSet: false, precedence: "code only", evidence: [] },
    locate: [{ in: "init-config", shapeId: "acme-init", property: [id] }],
    ...over,
  };
}

export const INIT_SHAPE: KbInitShape = {
  id: "acme-init",
  shape: "Acme.init({...})",
  importFrom: ["@acme/browser", "@acme/framework"],
  configArgIndex: 0,
  match: { kind: "call", exportPaths: [["init"]], globalPaths: [["Acme", "init"]], configArgIndex: 0, keyArgIndex: null },
};

export const RECORDER_SHAPE: KbInitShape = {
  id: "acme-recorder",
  shape: "recorderIntegration({...})",
  importFrom: ["@acme/browser", "@acme/framework"],
  configArgIndex: 0,
  match: { kind: "call", exportPaths: [["recorderIntegration"]], globalPaths: [["Acme", "recorderIntegration"]], configArgIndex: 0, keyArgIndex: null, role: "integration" },
};

export function vendor(over: Partial<KbVendor> = {}): KbVendor {
  return {
    vendor: "acme" as VendorId,
    checked: "2026-11-25",
    packages: [],
    initShapes: [INIT_SHAPE, RECORDER_SHAPE],
    options: [],
    markers: [],
    regions: [],
    keys: [],
    scrubbingHooks: [],
    notVisibleFromCode: ["Dashboard privacy level", "What the relay forwards"],
    ...over,
  };
}

export function kbOf(...vendors: KbVendor[]): KnowledgeBase {
  return { checked: "2026-11-25", vendors };
}

export function region(hostPattern: string, name: string, status: KbRegion["status"] = "verified-doc"): KbRegion {
  return { hostPattern, region: name, status, evidence: [] };
}

export function frameworkRow(framework: string, files: string[], extra: Record<string, unknown> = {}): KbFrameworkFiles {
  return { framework, files, status: "verified-doc", evidence: [], ...extra } as KbFrameworkFiles;
}

export function config(over: Partial<ToolConfig["declared"]> = {}, file: string | null = CONFIG_FILE_NAME): ToolConfig {
  return {
    file,
    include: [],
    exclude: [],
    declared: { distribution: null, consentRequired: null, requireRegion: null, sensitivePaths: null, dashboard: {}, ...over },
    rules: {},
    experimental: false,
  };
}

/** A declared dashboard value at a line of the configuration file. */
export function declared(vendorId: string, settings: Record<string, [string, number]>): ToolConfig {
  const dash: Record<string, { value: string; line: number }> = {};
  for (const [k, [value, line]] of Object.entries(settings)) dash[k] = { value, line };
  return config({ dashboard: { [vendorId]: dash } });
}
