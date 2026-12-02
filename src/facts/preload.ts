// Preload hooks.
//
// Node can load a product's hook before the app starts (`node --import <m>`, `--import=<m>`,
// `--require <m>`, `--require=<m>`, `-r <m>`, also inside NODE_OPTIONS). Such a hook never appears in
// source, so the package.json `scripts` values and the deployment files (Dockerfile, compose, Helm
// values, dotenv) are read for these flags, and a module the knowledge base names in an init shape of
// kind "preload" becomes an init site at the module's text. The site has no config and no key: the
// knowledge base's defaults for its shape decide its state, and everything it shows is at most
// "unresolved" (capPreload), with the script or command as its condition.
//
// Choices where the specification is silent (each keeps high-certainty false alarms at zero):
// - The module must be written exactly as the knowledge base names it (`promptlayer/register`); the
//   app's own file (`./instrument.mjs`) and any other module are not read.
// - A deployment-file line is read as tokens split at spaces, quotes, commas and brackets, so the
//   shell form and the JSON-array form of CMD, compose lists and NODE_OPTIONS values read alike. A
//   comment line (`#`) and the rest of a line after ` #` give nothing.
// - The condition is `script "<name>"` for a package.json script and the line's text (at most 120
//   characters) for a deployment file; no script name is judged to run or not in production.

import type { ConditionFact, InitSite, KbInitShape, KnowledgeBase, RelPath, ResolvedInit, SourceLocation, TargetFs, VendorId, WalkedFile } from "../types.ts";
import { weakest } from "../effective/certainty.ts";
import { sortProvenance } from "../effective/effective.ts";
import { compareVersions, parseVersion } from "../version/semver.ts";
import { withoutComment } from "./deploy.ts";

interface PreloadShape {
  vendor: VendorId;
  shape: KbInitShape;
  modules: readonly string[];
  flags: readonly ("import" | "require")[];
  since: string | null;
}

/** Every init shape of kind "preload" in the knowledge base. */
export function preloadShapes(kb: KnowledgeBase): PreloadShape[] {
  const out: PreloadShape[] = [];
  for (const v of kb.vendors) {
    for (const s of v.initShapes) {
      const m = s.match;
      if (m === undefined || m.kind !== "preload") continue;
      out.push({ vendor: v.vendor, shape: s, modules: m.modules, flags: m.flags, since: m.since });
    }
  }
  return out;
}

const SPLIT = /[\s"'`,[\]]+/;

/** The modules a command line asks Node to preload, with their flag and offset in `text`. */
export function preloadFlags(text: string): { module: string; flag: "import" | "require"; at: number }[] {
  const out: { module: string; flag: "import" | "require"; at: number }[] = [];
  const tokens: { t: string; at: number }[] = [];
  let i = 0;
  for (const part of text.split(SPLIT)) {
    const at = text.indexOf(part, i);
    if (part !== "") tokens.push({ t: part, at });
    i = at + part.length;
  }
  for (const [k, { t, at }] of tokens.entries()) {
    const eq = /^--(import|require)=(.+)$/.exec(t);
    if (eq !== null) {
      out.push({ module: eq[2] as string, flag: eq[1] as "import" | "require", at: at + t.indexOf("=") + 1 });
      continue;
    }
    const flag = t === "--import" ? "import" : t === "--require" || t === "-r" ? "require" : null;
    const next = tokens[k + 1];
    if (flag !== null && next !== undefined) out.push({ module: next.t, flag, at: next.at });
  }
  return out;
}

function locationAt(text: string, index: number, length: number, file: RelPath): SourceLocation {
  const before = text.slice(0, index);
  const line = before.split("\n").length;
  const column = index - (before.lastIndexOf("\n") + 1) + 1;
  return { file, startLine: line, startColumn: column, endLine: line, endColumn: column + length };
}

function siteFor(p: PreloadShape, module: string, flag: "import" | "require", location: SourceLocation, command: string): InitSite {
  const unreadable = p.flags.includes(flag) ? null : `Node cannot load ${module} with --${flag}: the package provides it for ${p.flags.map((f) => `--${f}`).join(" and ")} only`;
  const condition: ConditionFact = { kind: "command", text: command.length > 120 ? `${command.slice(0, 117)}...` : command, location };
  return {
    id: `${p.vendor}:${location.file}:${location.startLine}:${location.startColumn}`,
    vendor: p.vendor,
    shapeId: p.shape.id,
    package: p.shape.importFrom[0] ?? null,
    delivery: "npm",
    scriptUrl: null,
    location,
    config: null,
    key: null,
    integrations: [],
    laterCalls: [],
    conditions: [condition],
    inString: false,
    preload: { command: condition.text, unreadable },
  };
}

/** The preload sites of one package.json (its `scripts` values) or one deployment file (its lines). */
export function findPreloadSitesIn(file: RelPath, kind: WalkedFile["kind"], text: string, shapes: readonly PreloadShape[]): InitSite[] {
  if (shapes.length === 0) return [];
  const byModule = new Map<string, PreloadShape>();
  for (const p of shapes) for (const m of p.modules) if (!byModule.has(m)) byModule.set(m, p);
  const out: InitSite[] = [];
  if (kind === "package-json") {
    let scripts: unknown;
    try {
      scripts = (JSON.parse(text) as { scripts?: unknown })?.scripts;
    } catch {
      return [];
    }
    if (scripts === null || typeof scripts !== "object") return [];
    let from = 0;
    for (const [name, value] of Object.entries(scripts as Record<string, unknown>)) {
      if (typeof value !== "string") continue;
      const hits = preloadFlags(value).filter((h) => byModule.has(h.module));
      if (hits.length === 0) continue;
      // The script's value as written in the file: its key, a colon, then the JSON string.
      const keyAt = text.indexOf(JSON.stringify(name), from);
      const valueAt = keyAt === -1 ? -1 : text.indexOf(JSON.stringify(value), keyAt);
      if (valueAt === -1) continue;
      from = valueAt;
      const raw = JSON.stringify(value);
      for (const h of hits) {
        const inRaw = raw.indexOf(h.module, JSON.stringify(value.slice(0, h.at)).length - 1);
        const index = valueAt + (inRaw === -1 ? 1 : inRaw);
        out.push(siteFor(byModule.get(h.module) as PreloadShape, h.module, h.flag, locationAt(text, index, h.module.length, file), `script "${name}"`));
      }
    }
  } else if (kind === "deploy") {
    const lines = text.split("\n");
    let offset = 0;
    for (const raw of lines) {
      const line = withoutComment(raw.replace(/\r$/, ""));
      for (const h of line.trim() === "" ? [] : preloadFlags(line)) {
        const p = byModule.get(h.module);
        if (p !== undefined) out.push(siteFor(p, h.module, h.flag, locationAt(text, offset + h.at, h.module.length, file), line.trim()));
      }
      offset += raw.length + 1;
    }
  }
  return out;
}

/** Every preload site of the walked package.json and deployment files, sorted by location. */
export function findPreloadSites(fs: TargetFs, files: readonly WalkedFile[], kb: KnowledgeBase): InitSite[] {
  const shapes = preloadShapes(kb);
  if (shapes.length === 0) return [];
  const out: InitSite[] = [];
  for (const f of files) {
    if (f.kind !== "package-json" && f.kind !== "deploy") continue;
    const text = fs.readText(f.path);
    if (text === null) continue;
    out.push(...findPreloadSitesIn(f.path, f.kind, text, shapes));
  }
  return out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * A preload site's settings are at most "unresolved" (whether the command runs in
 * production, the environment the hook reads and the init and key it needs to send are not visible
 * from code), with why Node cannot load it when it cannot (a flag, a version before the module). Reach
 * never lowers it: a script or deployment file is not imported.
 */
export function capPreload(init: ResolvedInit, kb: KnowledgeBase): ResolvedInit {
  const p = init.site.preload;
  if (p === undefined) return init;
  const m = kb.vendors.find((v) => v.vendor === init.site.vendor)?.initShapes.find((s) => s.id === init.site.shapeId)?.match;
  const since = m !== undefined && m.kind === "preload" ? m.since : null;
  const version = init.version?.version ?? null;
  const early = since !== null && version !== null && parseVersion(version) !== null && compareVersions(version, since) < 0 ? `${init.site.package ?? "the package"} ${version} predates the module, which first appears in ${since}` : null;
  const reasons = [p.unreadable, early].filter((x): x is string => x !== null);
  const note = { kind: "unresolved" as const, location: init.site.location, text: `preloaded by ${p.command}`, reason: ["whether this command runs in production, the environment the hook reads and the setup it needs to send are not visible from code", ...reasons].join("; ") };
  return {
    ...init,
    reachability: { status: "reached", entry: null, chain: [], reason: null },
    effective: init.effective.map((e) => ({ ...e, certainty: weakest(e.certainty, "unresolved"), provenance: sortProvenance([...e.provenance, note]) })),
  };
}
