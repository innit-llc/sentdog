#!/usr/bin/env node
// Knowledge-base import.
//
// Reads the research drafts as bytes and parses them (values are never retyped), checks them,
// applies the concern remapping table and the corrections and hand-written machine fields of
// kb/overlay/<vendor>.json, derives the machine fields that follow mechanically from the draft text,
// and writes kb/<vendor>.json plus an import report. The report (the open questions, every
// correction, remapping and status change with its pointer, and the machine fields still missing)
// goes to a path the caller names outside this folder. The drafts' and the report's locations are
// arguments only; no private path is written here.
//
// Self-checks before writing: every draft leaf (except openQuestions) is unchanged in the output
// unless the report lists a correction for it; the output passes validateKbVendor and the
// public-content check. Two runs on the same drafts give the same bytes (no time, sorted output).
// Development only; never part of the bundle.
//
//   node scripts/kb-import.mjs --drafts <dir> [--drafts <dir> ...] --survey <file> --report <file> [--overlay <dir>] [--out <dir>] [--check]
//   (a later --drafts directory is read only for the vendors that have a file in the overlay directory)
//
// --check writes nothing and exits 1 when the files in --out differ from what the import produces.
//
// The presence list (scripts/presence-import.mjs): every draft the judged import does not take,
// plus the products kb/presence/overlay.json names with only a survey row, becomes an entry of
// kb/presence/list.json (shown as present, never judged). A vendor that gets a judged file keeps
// only the forms its judged file does not read (a server package, a loader snippet; only while the
// overlay still names it), so a project that uses only those still shows it. --survey names the vendor survey table; without it, the table is
// looked for beside the drafts (the nearest folder above a --drafts directory that holds
// m1/vendor-survey-counts.tsv). When there is none (a public copy), the presence part is skipped
// and the import says so; the judged files are imported and checked as before.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { esc, isKbRange, publicContentIssues, validateKbVendor } from "../src/kb/schema.ts";
import { compareVersions, parseVersion } from "../src/version/semver.ts";
import { buildPresence } from "./presence-import.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Options whose draft concern is replaced at import. */
export const CONCERN_REMAP = {
  amplitude: { fetchRemoteConfig: "config.remote" },
  mixpanel: { remote_settings_mode: "config.remote" },
  // The feedback widget's screen capture is a header item, not a replay finding.
  sentry: { "feedback.enableScreenshot": "feedback.screenshot" },
  // ID-003: reading other products' identifier cookies is identity.forwarded.
  jitsu: { "jitsu.privacy.disableUserIds": "identity.forwarded", "jitsu.cookieCapture": "identity.forwarded" },
};

/**
 * Shapes that forward their config to a call shape's config, and the later call that takes the
 * same config object (set_config). A locator derived for the call shape is repeated for these.
 * From the drafts' own shape texts and notes: the React providers call init(apiKey, options); the
 * HTML snippet's stub queues `posthog.init('phc_...', { ... })` (config at index 1, as posthog-init);
 * the CDN bundle and the Loader Script are followed by `Sentry.init({ ... })` (config at index 0, as
 * sentry-init). Without these, every option of those inits read as unset.
 * `primaryShape`: the shape a bare dotted `where` text ("a.b") names; null when the vendor has none.
 */
const CONFIG_FORWARDS = {
  // The CDN snippet and the CDN script are followed by `window.DD_RUM.init({ ... })` (the draft's shapes);
  // the slim package's init takes the same config.
  "datadog-rum": { shapes: { "dd-rum-init": ["dd-rum-cdn-async", "dd-rum-cdn-sync", "dd-rum-slim-init"] }, laterCall: null, primaryShape: null },
  // The CDN script is followed by `window.LogRocket.init(appID, { ... })` (the draft's lr-script shape).
  logrocket: { shapes: { "lr-init": ["lr-script"] }, laterCall: null, primaryShape: null },
  posthog: {
    shapes: { "posthog-init": ["posthog-react-provider-apikey", "posthog-next-provider", "posthog-html-snippet"] },
    laterCall: { method: "set_config", argIndex: 0 },
    primaryShape: "posthog-init",
  },
  mixpanel: {
    // A global mixpanel.init(...) on a snippet page takes the snippet's shape id.
    shapes: { "mixpanel-init": ["mixpanel-snippet"] },
    laterCall: null,
    primaryShape: null,
  },
  sentry: {
    // The Electron inits have their own shapes (own version line) and pass their options on:
    // @sentry/electron 7.20.1 esm/main/sdk.js:88 and 8.5.0 :84 spread them into the Node client's
    // options ("...userOptions,"); esm/renderer/sdk.js:66 (both) hands them to @sentry/browser's
    // init ("originalInit(options);"). `skip`: options of the other side, not forwarded there
    // (replay runs in the renderer, local variables in the Node main process).
    shapes: { "sentry-init": ["sentry-cdn-bundle", "sentry-loader-script", "sentry-electron-main-init", "sentry-electron-renderer-init"] },
    // init.dataCollection is not forwarded: the main process reads it through its own row
    // (electron.main.dataCollection.userInfo), and before the own shapes it was not read either.
    skip: {
      "sentry-electron-main-init": ["init.replaysSessionSampleRate", "init.replaysOnErrorSampleRate", "init.dataCollection"],
      "sentry-electron-renderer-init": ["node.includeLocalVariables", "init.dataCollection"],
    },
    laterCall: null,
    primaryShape: null,
  },
};

const VERSION = String.raw`\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?`;

// ---------------------------------------------------------------------------------------------
// JSON pointer helpers (RFC 6901, plus "@<id>" to select an array element by id-like field and
// "-" to append).

const SELECT_KEYS = ["id", "name", "framework", "hostPattern", "host", "versions"];

function unesc(s) {
  return s.replace(/~1/g, "/").replace(/~0/g, "~");
}

/** Resolves a pointer with "@" selectors to numeric segments; returns { parent, key, pointer }. */
function resolvePath(doc, ptr, vendor) {
  if (!ptr.startsWith("/")) throw new Error(`${vendor}: pointer must start with "/": ${ptr}`);
  const segs = ptr.slice(1).split("/").map(unesc);
  let cur = doc;
  const out = [];
  for (let i = 0; i < segs.length; i++) {
    let seg = segs[i];
    const last = i === segs.length - 1;
    if (Array.isArray(cur)) {
      if (seg.startsWith("@")) {
        const want = seg.slice(1);
        const idx = cur.findIndex((x) => x && typeof x === "object" && SELECT_KEYS.some((k) => x[k] === want));
        if (idx < 0) throw new Error(`${vendor}: no element ${seg} at /${out.join("/")}`);
        seg = String(idx);
      } else if (seg === "-") {
        if (!last) throw new Error(`${vendor}: "-" only at the end: ${ptr}`);
        seg = String(cur.length);
      }
    }
    out.push(esc(seg));
    if (last) return { parent: cur, key: seg, pointer: "/" + out.join("/") };
    cur = cur[seg];
    if (cur === undefined) throw new Error(`${vendor}: nothing at /${out.join("/")}`);
  }
  return { parent: undefined, key: undefined, pointer: "" };
}

function leaves(v, p, out) {
  if (Array.isArray(v) && v.length > 0) v.forEach((x, i) => leaves(x, `${p}/${i}`, out));
  else if (v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length > 0) {
    for (const [k, x] of Object.entries(v)) leaves(x, `${p}/${esc(k)}`, out);
  } else out.push([p, v]);
  return out;
}

function at(doc, pointer) {
  if (pointer === "") return doc;
  let cur = doc;
  for (const seg of pointer.slice(1).split("/").map(unesc)) {
    if (cur === null || typeof cur !== "object") return undefined;
    cur = cur[seg];
  }
  return cur;
}

const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const byKey = (k) => (a, b) => (a[k] < b[k] ? -1 : a[k] > b[k] ? 1 : 0);

// ---------------------------------------------------------------------------------------------
// Mechanical derivations from the draft text.

/** A draft `versions` string as an appliesTo, or null when it cannot be read mechanically. */
export function deriveAppliesTo(versions, optionId) {
  const v = versions.trim();
  if (v === "n/a" && optionId.startsWith("dashboard.")) return { kind: "dashboard" };
  const served = /\b(served|recorder)\b/i.test(v) && /(\d{4}-\d{2}-\d{2})/.exec(v);
  if (served && !/\d+\.\d+\.\d+/.test(v.replace(served[1], ""))) return { kind: "delivered-script", checked: served[1] };
  const hyphen = new RegExp(`^(${VERSION})\\s+-\\s+(${VERSION})$`).exec(v);
  if (hyphen) return { kind: "semver", range: `>=${hyphen[1]} <=${hyphen[2]}` };
  const list = new RegExp(`^${VERSION}(\\s*,\\s*${VERSION})+$`);
  if (list.test(v)) return { kind: "semver", range: v.split(",").map((x) => `=${x.trim()}`).join(" || ") };
  const sets = v.split("||").map((part) =>
    part
      .trim()
      .split(/\s+/)
      .map((t) => (new RegExp(`^${VERSION}$`).test(t) ? `=${t}` : t))
      .join(" "),
  );
  const range = sets.join(" || ");
  return isKbRange(range) ? { kind: "semver", range } : null;
}

/**
 * A default row's verified range starts at the first version it was checked on (requirements: a version
 * older than the first checked version is outside the range). For every row used to decide (not
 * `unverified`) with a semver range: each alternative needs a lower bound, and none may sit below the
 * row's earliest checked version. Returns the issues; the import refuses a vendor that has any.
 */
export function lowerBoundIssues(kb) {
  const out = [];
  kb.options.forEach((o, i) =>
    o.defaults.forEach((d, j) => {
      if (d.status === "unverified" || d.appliesTo?.kind !== "semver") return;
      const pointer = `/options/${i}/defaults/${j}/appliesTo/range`;
      const first = (d.checkedVersions ?? []).filter((v) => parseVersion(v) !== null).sort(compareVersions)[0];
      if (first === undefined) {
        out.push({ pointer, message: `${o.id}: no checked version to start the range at` });
        return;
      }
      for (const alt of d.appliesTo.range.split("||").map((x) => x.trim())) {
        const lows = alt
          .split(/\s+/)
          .filter((t) => t !== "" && !t.startsWith("<"))
          .map((t) => t.replace(/^(?:>=|>|=)/, ""))
          .filter((v) => parseVersion(v) !== null)
          .sort(compareVersions);
        const low = lows[lows.length - 1];
        if (low === undefined) out.push({ pointer, message: `${o.id}: "${alt}" is open below; the first checked version is ${first}` });
        else if (compareVersions(low, first) < 0) out.push({ pointer, message: `${o.id}: "${alt}" starts at ${low}, below the first checked version ${first}` });
      }
    }),
  );
  return out;
}

/** Whether a string default is a literal the option's type admits (else it is prose). */
function isLiteralString(value, type) {
  if (type.includes(`'${value}'`) || type.includes(`"${value}"`)) return true;
  return /^https?:\/\/\S+$/.test(value) && /\bstring\b/.test(type);
}

export function isProseDefault(row, type) {
  return typeof row.value === "string" && !isLiteralString(row.value, type);
}

/** riskyValues as predicates, or null when any value needs judgement. */
export function deriveRisky(riskyValues, type) {
  const out = [];
  for (const r of riskyValues) {
    if (r === null || typeof r === "boolean" || typeof r === "number") out.push({ op: "equals", value: r });
    else if (typeof r === "string") {
      if (/^>\s*0$/.test(r)) out.push({ op: "greater-than", value: 0 });
      else if (r === "unset") out.push({ op: "unset" });
      else if (r === "present" || r === "any call") out.push({ op: "present" });
      else if (r === "any non-empty list") out.push({ op: "non-empty" });
      else if (isLiteralString(r, type)) out.push({ op: "equals", value: r });
      else return null;
    } else return null;
  }
  return out;
}

export function deriveRule(precedence) {
  if (/^code only\b/i.test(precedence)) return { kind: "code-only" };
  if (/^dashboard only\b/i.test(precedence)) return { kind: "dashboard-only" };
  return null;
}

/** The callee text of each alternative of an init shape ("Sentry.init", "new Replay"). */
function shapeCallees(shape) {
  const out = [];
  for (const alt of shape.shape.split(" | ")) {
    const m = /^\s*(new\s+)?([\w$.]+)\s*\(/.exec(alt);
    if (m) out.push(`${m[1] ? "new " : ""}${m[2]}`);
  }
  return out;
}

function findShape(shapes, callee) {
  const last = (c) => c.replace(/^new\s+/, "new ").replace(/^(new )?(?:[\w$]+\.)*([\w$]+)$/, "$1$2");
  for (const s of shapes) if (s.configArgIndex !== undefined && shapeCallees(s).includes(callee)) return s.id;
  const wanted = last(callee);
  const hits = shapes.filter((s) => shapeCallees(s).some((c) => last(c) === wanted));
  return hits.length === 1 ? hits[0].id : null;
}

/** Property paths named in an object-literal text "a, b: { c, d }". */
function objectPaths(text) {
  const paths = [];
  let depth = 0;
  let cur = "";
  const parts = [];
  for (const ch of text) {
    if (ch === "{") depth++;
    if (ch === "}") depth--;
    if (ch === "," && depth === 0) {
      parts.push(cur);
      cur = "";
    } else cur += ch;
  }
  parts.push(cur);
  for (const raw of parts) {
    const p = raw.trim();
    if (p === "" || p === "...") continue;
    const nested = /^([\w$]+)\s*:\s*\{(.*)\}$/s.exec(p);
    if (nested) {
      const subs = objectPaths(nested[2]);
      if (!subs) return null;
      paths.push([nested[1]]);
      for (const sub of subs) paths.push([nested[1], ...sub]);
      continue;
    }
    if (/^[\w$]+$/.test(p)) paths.push([p]);
    else return null;
  }
  return paths;
}

/** Locators for one `where` text, plus the alternatives that could not be read. */
export function deriveLocate(option, shapes, vendor) {
  const located = [];
  const failed = [];
  const idSeg = option.id.split(".").pop();
  const fwd = CONFIG_FORWARDS[vendor];
  const pick = (paths) => {
    if (!paths || paths.length === 0) return null;
    const exact = paths.find((p) => p[p.length - 1] === idSeg);
    if (exact) return exact;
    const leavesOnly = paths.filter((p) => !paths.some((q) => q.length > p.length && p.every((s, i) => q[i] === s)));
    return leavesOnly.length === 1 ? leavesOnly[0] : null;
  };
  for (const altRaw of option.where.split(/\s+\|\s+|;\s+/)) {
    const alt = altRaw.replace(/\s*\(\+[^)]*\)\s*$/, "").trim();
    const call = /^(new\s+)?([\w$.]+)\s*\((.*)\)$/s.exec(alt);
    if (call) {
      const callee = `${call[1] ? "new " : ""}${call[2]}`;
      const shapeId = findShape(shapes, callee);
      const brace = call[3].indexOf("{");
      const property = shapeId && brace >= 0 && call[3].trim().endsWith("}") ? pick(objectPaths(call[3].slice(brace + 1, call[3].lastIndexOf("}")))) : null;
      if (shapeId && property) located.push({ in: "init-config", shapeId, property });
      else failed.push(alt);
      continue;
    }
    if (fwd?.primaryShape && /^[\w$]+(\.[\w$]+)+$/.test(alt)) {
      located.push({ in: "init-config", shapeId: fwd.primaryShape, property: alt.split(".") });
      continue;
    }
    failed.push(alt);
  }
  if (fwd) {
    for (const l of [...located]) {
      for (const to of fwd.shapes[l.shapeId] ?? []) if (!skipped(fwd, to, option.id)) located.push({ in: "init-config", shapeId: to, property: l.property });
      if (fwd.shapes[l.shapeId] && fwd.laterCall) located.push({ in: "later-call", method: fwd.laterCall.method, argIndex: fwd.laterCall.argIndex, property: l.property });
    }
  }
  return { located, failed };
}

/** A written locator list with the forwarding shapes' copies added after each init-config locator of the call shape (none twice). */
/** Whether the forwarding leaves option `id` out of shape `to` (CONFIG_FORWARDS[vendor].skip). */
function skipped(fwd, to, id) {
  return (fwd.skip?.[to] ?? []).includes(id);
}

export function forwardWritten(locate, fwd, optionId = null) {
  if (!fwd || !Array.isArray(locate)) return locate;
  const out = [];
  const key = (l) => JSON.stringify(l);
  const seen = new Set(locate.map(key));
  for (const l of locate) {
    out.push(l);
    if (l.in !== "init-config") continue;
    for (const to of fwd.shapes[l.shapeId] ?? []) {
      if (optionId !== null && skipped(fwd, to, optionId)) continue;
      const copy = { in: "init-config", shapeId: to, property: l.property };
      if (!seen.has(key(copy))) {
        seen.add(key(copy));
        out.push(copy);
      }
    }
  }
  return out;
}

export function deriveMatch(shape) {
  const jsx = /^\s*<([A-Z][\w$]*)[\s>/]/.exec(shape.shape);
  if (jsx) return { kind: "jsx", exportNames: [jsx[1]], configProp: shape.configProp ?? null, keyProp: shape.keyProp ?? null };
  return null;
}

export function deriveHosts(hostPattern) {
  return hostPattern
    .split("|")
    .map((h) => h.trim())
    .filter((h) => /^[a-z0-9*.-]+\.[a-z]{2,}$/i.test(h));
}

// ---------------------------------------------------------------------------------------------
// The import of one vendor.

function setMachine(obj, key, value) {
  if (value === undefined) return;
  obj[key] = value;
}

export function importVendor(file, bytes, overlay) {
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  const draft = JSON.parse(text);
  const vendor = draft.vendor;
  const log = { corrections: [], remapped: [], downgraded: [], derived: {}, written: {}, decidedNone: [], notDerived: [] };
  const count = (k, where) => (log[where][k] = (log[where][k] ?? 0) + 1);
  const draftIssues = validateKbVendor(draft);
  const kb = structuredClone(draft);
  const openQuestions = kb.openQuestions ?? [];
  delete kb.openQuestions;
  const corrected = []; // pointer prefixes whose draft leaves may differ

  // 1. Concern remapping.
  for (const [optId, to] of Object.entries(CONCERN_REMAP[vendor] ?? {})) {
    const i = kb.options.findIndex((o) => o.id === optId);
    if (i < 0) throw new Error(`${vendor}: remap target ${optId} not found`);
    log.remapped.push({ vendor, pointer: `/options/${i}/concern`, option: optId, from: kb.options[i].concern, to });
    kb.options[i].concern = to;
    corrected.push(`/options/${i}/concern`);
  }

  // 2. A row marked verified without any evidence item is imported as unverified.
  const downgrade = (o, p) => {
    if (o && typeof o === "object" && (o.status === "verified-code" || o.status === "verified-doc") && Array.isArray(o.evidence) && o.evidence.length === 0) {
      log.downgraded.push({ vendor, pointer: `${p}/status`, from: o.status, reason: "no evidence item in the draft" });
      o.status = "unverified";
      corrected.push(`${p}/status`);
    }
  };
  kb.options.forEach((o, i) => o.defaults.forEach((d, j) => downgrade(d, `/options/${i}/defaults/${j}`)));
  for (const key of ["markers", "regions", "keys", "scrubbingHooks", "frameworkInitFiles"]) (kb[key] ?? []).forEach((x, i) => downgrade(x, `/${key}/${i}`));

  // 3. Corrections from the overlay, in order.
  for (const c of overlay?.corrections ?? []) {
    const r = resolvePath(kb, c.path, vendor);
    const entry = { vendor, item: c.item, op: c.op, pointer: r.pointer };
    if (c.op === "add") {
      if (Array.isArray(r.parent)) {
        if (Number(r.key) !== r.parent.length) throw new Error(`${vendor}: add inside an array only at "-": ${c.path}`);
        // Appending keeps every draft element; only an empty draft array's own leaf changes.
        if (r.parent.length === 0) corrected.push(r.pointer.slice(0, r.pointer.lastIndexOf("/")));
        r.parent.push(structuredClone(c.value));
      } else {
        if (r.key in r.parent) throw new Error(`${vendor}: add over an existing field: ${c.path}`);
        r.parent[r.key] = structuredClone(c.value);
      }
    } else if (c.op === "replace") {
      if (!(r.key in r.parent)) throw new Error(`${vendor}: replace of a missing field: ${c.path}`);
      entry.previous = r.parent[r.key];
      r.parent[r.key] = structuredClone(c.value);
      corrected.push(r.pointer);
    } else if (c.op === "append-note") {
      const prev = r.parent[r.key];
      if (prev !== undefined && typeof prev !== "string") throw new Error(`${vendor}: append-note on a non-string: ${c.path}`);
      r.parent[r.key] = prev ? `${prev} ${c.value}` : c.value;
      if (prev !== undefined) corrected.push(r.pointer);
    } else throw new Error(`${vendor}: unknown correction op ${c.op}`);
    log.corrections.push(entry);
  }

  // 4. Machine fields: overlay first (hand-written from the same sources), then mechanical.
  const om = overlay?.machine ?? {};
  for (const [i, s] of kb.initShapes.entries()) {
    const w = om.initShapes?.[s.id];
    if (w && "match" in w) {
      if (w.match === null) log.decidedNone.push({ vendor, pointer: `/initShapes/${i}/match`, why: w.why });
      else {
        s.match = w.match;
        count("match", "written");
      }
      continue;
    }
    const m = deriveMatch(s);
    if (m) {
      s.match = m;
      count("match", "derived");
    } else log.notDerived.push({ vendor, pointer: `/initShapes/${i}/match`, reason: `shape text "${s.shape.slice(0, 80)}" needs the export form` });
  }
  for (const id of Object.keys(om.initShapes ?? {})) if (!kb.initShapes.some((s) => s.id === id)) throw new Error(`${vendor}: overlay names unknown shape ${id}`);

  for (const [i, o] of kb.options.entries()) {
    const p = `/options/${i}`;
    const w = om.options?.[o.id] ?? {};
    // locate
    if ("locate" in w) {
      if (w.locate === null) log.decidedNone.push({ vendor, pointer: `${p}/locate`, why: w.why ?? "" });
      else {
        o.locate = forwardWritten(w.locate, CONFIG_FORWARDS[vendor], o.id);
        count("locate", "written");
      }
    } else {
      const { located, failed } = deriveLocate(o, kb.initShapes, vendor);
      if (located.length > 0) {
        o.locate = located;
        count("locate", "derived");
      }
      const dashboardOnly = (w.rule ?? o.dashboard.rule ?? deriveRule(o.dashboard.precedence))?.kind === "dashboard-only";
      for (const f of failed) {
        if (dashboardOnly) log.decidedNone.push({ vendor, pointer: `${p}/locate`, why: "a dashboard setting: nothing to locate in code" });
        else log.notDerived.push({ vendor, pointer: `${p}/locate`, reason: `where "${f.slice(0, 100)}" names no init shape property` });
      }
    }
    // risky
    if ("risky" in w) {
      if (w.risky === null) log.decidedNone.push({ vendor, pointer: `${p}/risky`, why: w.riskyWhy ?? w.why ?? "" });
      else {
        o.risky = w.risky;
        count("risky", "written");
      }
    } else {
      const r = deriveRisky(o.riskyValues, o.type);
      if (r) {
        o.risky = r;
        count("risky", "derived");
      } else log.notDerived.push({ vendor, pointer: `${p}/risky`, reason: `risky values ${JSON.stringify(o.riskyValues).slice(0, 100)} need a predicate` });
    }
    // dashboard.combine: how code and a fetched project setting combine, read at the SDK's source
    if ("combine" in w) {
      o.dashboard.combine = w.combine;
      count("combine", "written");
    }
    // dashboard.rule
    if ("rule" in w) {
      o.dashboard.rule = w.rule;
      count("rule", "written");
    } else if (!o.dashboard.rule) {
      const r = deriveRule(o.dashboard.precedence);
      if (r) {
        o.dashboard.rule = r;
        count("rule", "derived");
      } else log.notDerived.push({ vendor, pointer: `${p}/dashboard/rule`, reason: `precedence "${o.dashboard.precedence.slice(0, 100)}" needs a who-decides kind` });
    }
    // activatedBy: the options that must be exposed for this one to matter
    if ("activatedBy" in w) {
      o.activatedBy = w.activatedBy;
      count("activatedBy", "written");
    }
    // activatesOnly: the option exposes nothing by itself, it only activates others
    if ("activatesOnly" in w) {
      o.activatesOnly = w.activatesOnly;
      count("activatesOnly", "written");
    }
    // relatedOnly: a written value is a related location, never a finding's own
    if ("relatedOnly" in w) {
      o.relatedOnly = w.relatedOnly;
      count("relatedOnly", "written");
    }
    // exposesOnly: the option's values that are not risky never protect its concern
    if ("exposesOnly" in w) {
      o.exposesOnly = w.exposesOnly;
      count("exposesOnly", "written");
    }
    // listed: a default listed in the inventory header, kept out of its concern
    if ("listed" in w) {
      o.listed = w.listed;
      count("listed", "written");
    }
    // fix: the protecting change the Fix line names, with its evidence
    if ("fix" in w) {
      o.fix = w.fix;
      count("fix", "written");
    }
    // reportDefault: a verified risky default the rule reports
    if ("reportDefault" in w) {
      o.reportDefault = w.reportDefault;
      count("reportDefault", "written");
    }
    // protects (SR-021): the concerns the elements an option's selectors match keep out, with evidence
    if ("protects" in w) {
      o.protects = w.protects;
      count("protects", "written");
    }
    // shapes: the init shapes at whose sites the option exists
    if ("shapes" in w) {
      o.shapes = w.shapes;
      count("shapes", "written");
    }
    // envOverride: an environment variable that changes the option's value, with evidence
    if ("envOverride" in w) {
      o.envOverride = w.envOverride;
      count("envOverride", "written");
    }
    // sends: the Sends line's clause, or its sentence in place of the rule's, for findings this option exposes
    if ("sends" in w) {
      o.sends = w.sends;
      count("sends", "written");
    }
    // opens
    if ("opens" in w) {
      o.opens = w.opens;
      count("opens", "written");
    } else if (o.concern === "config.remote" && !o.opens) log.notDerived.push({ vendor, pointer: `${p}/opens`, reason: "a config.remote option needs the concerns it opens" });
    // defaults rows
    for (const [j, d] of o.defaults.entries()) {
      const q = `${p}/defaults/${j}`;
      const rw = w.defaults?.[String(j)] ?? {};
      if ("appliesTo" in rw) {
        d.appliesTo = rw.appliesTo;
        count("appliesTo", "written");
      } else if (!d.appliesTo) {
        const a = deriveAppliesTo(d.versions, o.id);
        if (a) {
          d.appliesTo = a;
          count("appliesTo", "derived");
        } else log.notDerived.push({ vendor, pointer: `${q}/appliesTo`, reason: `versions "${d.versions}" is not a range` });
      }
      if ("machine" in rw) {
        if (rw.machine === undefined) continue;
        setMachine(d, "machine", rw.machine);
        count("machine", "written");
      } else if (rw.machineWhy !== undefined) {
        log.decidedNone.push({ vendor, pointer: `${q}/machine`, why: rw.machineWhy });
      } else if (!("machine" in d) && isProseDefault(d, o.type)) {
        log.notDerived.push({ vendor, pointer: `${q}/machine`, reason: `value "${String(d.value).slice(0, 80)}" is prose` });
      }
    }
    for (const j of Object.keys(w.defaults ?? {})) if (!o.defaults[Number(j)]) throw new Error(`${vendor}: overlay names missing row ${o.id}/${j}`);
  }
  for (const id of Object.keys(om.options ?? {})) if (!kb.options.some((o) => o.id === id)) throw new Error(`${vendor}: overlay names unknown option ${id}`);

  for (const [name, w] of Object.entries(om.markers ?? {})) {
    const m = kb.markers.find((x) => x.name === name);
    if (!m) throw new Error(`${vendor}: overlay names unknown marker ${name}`);
    if (w.protects) {
      m.protects = w.protects;
      count("protects", "written");
    }
  }
  for (const [i, r] of (kb.regions ?? []).entries()) {
    if (!r.hosts) {
      r.hosts = deriveHosts(r.hostPattern);
      count("hosts", "derived");
      if (r.hosts.length === 0) log.decidedNone.push({ vendor, pointer: `/regions/${i}/hosts`, why: "the row names no host" });
    }
  }
  for (const [name, w] of Object.entries(om.keys ?? {})) {
    const k = kb.keys.find((x) => x.name === name);
    if (!k) throw new Error(`${vendor}: overlay names unknown key ${name}`);
    if (w.payloadFields) {
      k.payloadFields = w.payloadFields;
      count("payloadFields", "written");
    }
  }

  // 5. Self-checks.
  for (const [ptr, v] of leaves(draft, "", [])) {
    if (ptr.startsWith("/openQuestions")) continue;
    if (corrected.some((c) => ptr === c || ptr.startsWith(`${c}/`))) continue;
    if (!sameJson(at(kb, ptr), v)) throw new Error(`${vendor}: draft value at ${ptr} changed without a recorded correction`);
  }
  const issues = [...validateKbVendor(kb), ...publicContentIssues(kb)];
  if (issues.length > 0) throw new Error(`${vendor}: the imported file is invalid:\n${issues.map((x) => `  ${x.pointer}: ${x.message}`).join("\n")}`);
  const below = lowerBoundIssues(kb);
  if (below.length > 0) throw new Error(`${vendor}: a default row's range starts below its first checked version (check the package there and add the evidence, or raise the bound):\n${below.map((x) => `  ${x.pointer}: ${x.message}`).join("\n")}`);

  const out = JSON.stringify(kb, null, 2) + "\n";
  return {
    vendor,
    out,
    draft: { file, bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") },
    draftIssues,
    openQuestions,
    log,
  };
}

/**
 * The drafts to import from one or more directories (`--drafts` repeated). The first directory gives
 * every draft in it; a later one only the vendors that have a file in the overlay directory, so the
 * research drafts of a vendor group stay out until the group is built. A vendor file in two
 * directories is an error.
 */
/**
 * The concerns whose effective setting a rule decides from (settingOf or concernHits in src/rules,
 * and the gates that read consent.startup and replay.enabled); every replay concern counts too.
 * transport.region, transport.proxy and key.embedded are read by RG-001 only for values written in
 * code (codeEntries), never by their defaults or risky values. test/kb/prose-guard.test.ts checks
 * this list against the rules' sources.
 */
export const SETTING_CONCERNS = [
  "autocapture.inputs",
  "autocapture.text",
  "consent.signals",
  "consent.startup",
  "event.payload",
  "identity.forwarded",
  "llm.content",
  "network.bodies",
  "pii.defaults",
];

/** A reason that says the value is waiting for work, not why it cannot be decided. */
export const NOT_A_DECISION = /\bnot (?:yet )?built\b|\bbuilt later\b|\bTODO\b|\bnot written yet\b/i;

/**
 * The prose guard. A default or risky value written as prose where a rule needs a machine value is
 * a value the rule cannot read: the option then decides nothing, and a finding it should give is
 * hidden. Over every imported vendor, an option a rule reads (its concern is in SETTING_CONCERNS or
 * is a replay concern, another option names it in `activatedBy` or in a dashboard-wins-if
 * condition, or it is a listed header item) must have
 * - risky values a predicate reads, or a recorded reason why they cannot be decided (overlay
 *   `risky: null` with `riskyWhy`);
 * - for every default row whose status is not `unverified` (an unverified row never decides), a
 *   value a rule reads: a literal, a `machine` field, or a recorded reason (`machineWhy`). Not needed
 *   while the option's risky predicates are empty or not decided: such an option compares no value,
 *   so its default decides nothing (defaultPart in src/effective/effective.ts).
 * A reason that says the work is not done yet is not a decision. Returns one line per issue.
 */
export function proseIssues(results) {
  const issues = [];
  for (const r of results) {
    const kb = JSON.parse(r.out);
    const notDerived = new Set(r.log.notDerived.map((x) => x.pointer));
    const undecided = new Map(r.log.decidedNone.map((x) => [x.pointer, x.why]));
    const activators = new Set(kb.options.flatMap((o) => [...(o.activatedBy ?? []), ...(o.dashboard?.rule?.ifOption ? [o.dashboard.rule.ifOption] : [])]));
    for (const [i, o] of kb.options.entries()) {
      const read = SETTING_CONCERNS.includes(o.concern) || o.concern.startsWith("replay.") || activators.has(o.id) || o.listed !== undefined;
      if (!read) continue;
      const p = `/options/${i}`;
      const name = `${r.vendor} ${o.id} [${o.concern}]`;
      if (notDerived.has(`${p}/risky`)) issues.push(`${name} ${p}/risky: risky values ${JSON.stringify(o.riskyValues).slice(0, 100)} are prose; write predicates or a riskyWhy`);
      const riskyWhy = undecided.get(`${p}/risky`);
      if (riskyWhy !== undefined && NOT_A_DECISION.test(riskyWhy)) issues.push(`${name} ${p}/risky: "${riskyWhy.slice(0, 80)}" is not a decision`);
      if (!Array.isArray(o.risky) || o.risky.length === 0) continue;
      for (const [j, d] of o.defaults.entries()) {
        if (d.status === "unverified") continue;
        const q = `${p}/defaults/${j}/machine`;
        if (notDerived.has(q)) issues.push(`${name} ${q}: value ${JSON.stringify(d.value).slice(0, 80)} is prose; write machine or a machineWhy`);
        const why = undecided.get(q);
        if (why !== undefined && NOT_A_DECISION.test(why)) issues.push(`${name} ${q}: "${why.slice(0, 80)}" is not a decision`);
      }
    }
  }
  return issues;
}

export function pickDrafts(draftsDirs, overlayFiles) {
  const seen = new Map();
  const picked = [];
  draftsDirs.forEach((dir, i) => {
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".json")).sort()) {
      if (seen.has(f)) throw new Error(`draft ${f} is in two draft directories (number ${seen.get(f) + 1} and ${i + 1})`);
      seen.set(f, i);
      if (i === 0 || overlayFiles.has(f)) picked.push({ dir, file: f });
    }
  });
  return picked.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
}

export function runImport({ draftsDir, draftsDirs, overlayDir, surveyBytes, presenceOverlay }) {
  const dirs = draftsDirs ?? [draftsDir];
  const results = [];
  const overlays = new Set(existsSync(overlayDir) ? readdirSync(overlayDir).filter((f) => f.endsWith(".json")) : []);
  const picked = pickDrafts(dirs, overlays);
  for (const { dir, file: f } of picked) {
    const bytes = readFileSync(path.join(dir, f));
    const overlay = overlays.has(f) ? JSON.parse(readFileSync(path.join(overlayDir, f), "utf8")) : null;
    if (overlay && overlay.vendor !== f.replace(/\.json$/, "")) throw new Error(`overlay ${f} names vendor ${overlay.vendor}`);
    overlays.delete(f);
    results.push(importVendor(f, bytes, overlay));
  }
  if (overlays.size > 0) throw new Error(`overlays without a draft: ${[...overlays].sort().join(", ")}`);
  const prose = proseIssues(results);
  if (prose.length > 0) throw new Error(`values a rule reads are written as prose (${prose.length}):\n${prose.map((x) => `  ${x}`).join("\n")}`);
  const all = (k) => results.flatMap((r) => r.log[k]);
  const report = {
    tool: "kb-import",
    drafts: results.map((r) => r.draft),
    remapped: all("remapped"),
    corrections: all("corrections"),
    statusDowngrades: all("downgraded"),
    machine: Object.fromEntries(results.map((r) => [r.vendor, { derived: sortObj(r.log.derived), written: sortObj(r.log.written) }])),
    decidedNone: all("decidedNone"),
    notDerived: all("notDerived"),
    notDerivedCount: Object.fromEntries(results.map((r) => [r.vendor, r.log.notDerived.length])),
    draftIssues: results.flatMap((r) => r.draftIssues),
    openQuestions: Object.fromEntries(results.map((r) => [r.vendor, r.openQuestions])),
  };
  let presence = null;
  if (presenceOverlay) {
    if (!surveyBytes) throw new Error("the presence list needs the survey table (--survey)");
    const taken = new Set(picked.map((p) => p.file));
    const drafts = dirs.flatMap((dir) => readdirSync(dir).filter((f) => f.endsWith(".json") && !taken.has(f)).map((f) => ({ file: f, bytes: readFileSync(path.join(dir, f)) })));
    const judgedDrafts = picked.map(({ dir, file }) => ({ file, bytes: readFileSync(path.join(dir, file)) }));
    presence = buildPresence({ drafts, judgedDrafts, judged: results.map((r) => JSON.parse(r.out)), surveyBytes, overlay: presenceOverlay });
    const issues = publicContentIssues(presence.list);
    if (issues.length > 0) throw new Error(`the presence list is not public content:\n${issues.map((x) => `  ${x.pointer}: ${x.message}`).join("\n")}`);
    report.presence = { entries: presence.list.vendors.length, judgedSetupForms: presence.list.judgedSetupForms.length, sources: presence.log.sources, dropped: presence.log.dropped, moved: presence.log.moved, skipped: presence.log.skipped, setup: presence.log.setup };
  }
  return { results, presence, report: JSON.stringify(report, null, 2) + "\n" };
}

export const PRESENCE_DIR = "presence";
export const PRESENCE_LIST = "list.json";
export const PRESENCE_OVERLAY = "overlay.json";

function sortObj(o) {
  return Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1)));
}

/** The survey table beside the drafts: the nearest folder above a --drafts directory that holds m1/vendor-survey-counts.tsv. */
function findSurvey(draftsDirs) {
  for (const d of draftsDirs) {
    for (let dir = path.resolve(d); ; dir = path.dirname(dir)) {
      const f = path.join(dir, "m1", "vendor-survey-counts.tsv");
      if (existsSync(f)) return f;
      if (path.dirname(dir) === dir) break;
    }
  }
  return null;
}

function main() {
  const { values } = parseArgs({
    options: {
      drafts: { type: "string", multiple: true },
      report: { type: "string" },
      overlay: { type: "string", default: path.join(ROOT, "kb", "overlay") },
      out: { type: "string", default: path.join(ROOT, "kb") },
      survey: { type: "string" },
      check: { type: "boolean", default: false },
    },
    strict: true,
  });
  if (!values.drafts || values.drafts.length === 0 || (!values.report && !values.check)) {
    process.stderr.write("usage: kb-import --drafts <dir> [--drafts <dir> ...] [--survey <file>] --report <file> [--overlay <dir>] [--out <dir>] [--check]\n");
    process.exitCode = 2;
    return;
  }
  const presenceOverlayFile = path.join(values.out, PRESENCE_DIR, PRESENCE_OVERLAY);
  const survey = values.survey ?? findSurvey(values.drafts);
  const hasPresence = existsSync(presenceOverlayFile) && survey !== null;
  if (existsSync(presenceOverlayFile) && survey === null) process.stdout.write("presence list skipped: no survey table (--survey) and none beside the drafts\n");
  const { results, presence, report } = runImport({
    draftsDirs: values.drafts,
    overlayDir: values.overlay,
    surveyBytes: hasPresence ? readFileSync(survey) : undefined,
    presenceOverlay: hasPresence ? JSON.parse(readFileSync(presenceOverlayFile, "utf8")) : undefined,
  });
  const presenceFile = path.join(values.out, PRESENCE_DIR, PRESENCE_LIST);
  if (values.check) {
    const stale = results.filter((r) => {
      const f = path.join(values.out, `${r.vendor}.json`);
      return !existsSync(f) || readFileSync(f, "utf8") !== r.out;
    });
    for (const r of stale) process.stdout.write(`differs: kb/${r.vendor}.json\n`);
    const presenceStale = presence !== null && (!existsSync(presenceFile) || readFileSync(presenceFile, "utf8") !== presence.out);
    if (presenceStale) process.stdout.write(`differs: kb/${PRESENCE_DIR}/${PRESENCE_LIST}\n`);
    process.exitCode = stale.length > 0 || presenceStale ? 1 : 0;
    return;
  }
  mkdirSync(values.out, { recursive: true });
  for (const r of results) writeFileSync(path.join(values.out, `${r.vendor}.json`), r.out);
  if (presence !== null) writeFileSync(presenceFile, presence.out);
  mkdirSync(path.dirname(values.report), { recursive: true });
  writeFileSync(values.report, report);
  const missing = results.reduce((n, r) => n + r.log.notDerived.length, 0);
  process.stdout.write(`imported ${results.length} vendor files; machine fields still missing: ${missing} (listed in the report)\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
