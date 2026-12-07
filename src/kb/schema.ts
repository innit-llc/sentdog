// Knowledge-base schema check.
//
// Contract:
// - Checks one parsed vendor file against KbVendor: the draft fields, the formalised extensions
//   (defaultsDates, frameworkInitFiles, initShapes[].configProp / keyProp, options[].gate, notes,
//   evidence kind "cdn") and the machine fields (defaults[].appliesTo / machine, risky,
//   dashboard.rule, opens, frameworkEntries, keys[].payloadFields, initShapes[].match,
//   options[].locate).
// - Every value has a source and a status; a value used to decide is never "unverified".
// - Returns issues sorted by pointer; an empty list means the file is valid.
//
// The same check runs on the research drafts (before the import) and on the shipped files. The
// types below that are not in src/types.ts are requested as contract changes and are
// exported here meanwhile so that later stages can read them.

import { CONCERNS, KB_ATTACHED_PARTS } from "../types.ts";
import type { KbStatus, KbValidationIssue, RiskyPredicate, VendorId } from "../types.ts";
import { parseVersion } from "../version/semver.ts";

// The knowledge base writes ranges in a narrow form of the npm grammar that src/version/semver.ts
// reads (one implementation of range semantics): comparators ">=", "<=", ">", "<", "=" with a full
// version, joined by one space, sets joined by " || ".
const KB_COMPARATOR = String.raw`(?:>=|<=|>|<|=)\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?`;
const KB_RANGE = new RegExp(`^${KB_COMPARATOR}(?: ${KB_COMPARATOR})*(?: \\|\\| ${KB_COMPARATOR}(?: ${KB_COMPARATOR})*)*$`);

/** True when the text is a range in the knowledge-base form (see above). */
/**
 * Why a key pattern cannot be used, or null. A pattern must compile and must never match a
 * zero-length string: an empty or zero-width pattern matches between every two characters, and
 * redaction would then write its mask all through every evidence line.
 */
export function keyPatternProblem(pattern: string): string | null {
  // Prose or a status word in the pattern field (`alphanumeric, no dashes`, `UUID (unverified)`) compiles,
  // but matches that text only: the vendor documented no pattern, which is null.
  if (PROSE_PATTERN.test(pattern) || STATUS_WORD.test(pattern)) return "must be a pattern, not prose or a status word (use null when the vendor documents no shape)";
  let re: RegExp;
  try {
    re = new RegExp(pattern.replace(/^\^/, "").replace(/\$$/, ""), "g");
  } catch {
    return "must be a regular expression that compiles";
  }
  // The probe holds every printable character and the pattern's own literal runs (so that a bare
  // lookahead such as `(?=tok_)` meets the text it looks for).
  const probe = ` ${ZERO_WIDTH_PROBE} ${(pattern.match(/[A-Za-z0-9_-]+/g) ?? []).join(" ")} `;
  for (const m of probe.matchAll(re)) if (m[0].length === 0) return "must not match an empty string (use null when the vendor documents no shape)";
  return null;
}

/** Words joined by `, `, or plain words joined by spaces (a word in parentheses counts: `UUID (v4)`): prose, never a key's shape. */
const PROSE_PATTERN = /[A-Za-z], [A-Za-z]|^[A-Za-z]+(?: \(?[A-Za-z0-9-]+\)?)+$/;
/** A status word anywhere in the field (`UUID (unverified)`): the shape it stands beside is not documented. */
const STATUS_WORD = /(?:^|[^A-Za-z0-9-])(?:unverified|verified-doc|verified-code)(?![A-Za-z0-9-])/;

const ZERO_WIDTH_PROBE = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join("");

export function isKbRange(range: string): boolean {
  return KB_RANGE.test(range);
}

function parseKbVersion(text: string): boolean {
  return /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(text) && parseVersion(text) !== null;
}

/** Every vendor id of the VendorId union, in its order (requested for src/types.ts). */
export const VENDOR_IDS: readonly VendorId[] = [
  "sentry",
  "posthog",
  "datadog-rum",
  "mixpanel",
  "amplitude",
  "segment",
  "logrocket",
  "openreplay",
  "highlight",
  "rrweb",
  "smartlook",
  "statsig",
  "x-pixel",
  "pinterest-tag",
  "tiktok-pixel",
  "meta-pixel",
  "reddit-pixel",
  "snap-pixel",
  "microsoft-uet",
  "agentops",
  "opik",
  "laminar",
  "lunary",
  "posthog-ai",
  "sentry-ai",
  "vercel-ai-sdk",
  "helicone",
  "langsmith",
  "langfuse",
  "portkey",
  "promptlayer",
  "braintrust",
  "weave",
  "openinference",
  "traceloop",
  "otel-openai",
  "newrelic-browser",
  "azure-appinsights",
  "splunk-rum",
  "elastic-apm-rum",
  "rollbar",
  "bugsnag",
  "grafana-faro",
  "customerio",
  "jitsu",
  "rudderstack",
  "hightouch",
  "treasure-data",
  "snowplow",
  "matomo",
  "countly",
  "openpanel",
  "gleap",
  "pendo",
  "braze",
  "dub",
  "clickstack",
  "algolia-insights",
  "adobe-alloy",
  "yandex-metrica",
  "mux-data",
  "firebase-analytics",
  "sentry-react-native",
  "datadog-react-native",
  "appsflyer",
  "branch",
  "instabug",
  "posthog-react-native",
  "fullstory",
  "hotjar",
  "clarity",
  "heap",
  "launchdarkly",
  "unleash",
  "devcycle",
  "flagsmith",
  "growthbook",
  "optimizely",
  "split",
  "google-tag",
  "vercel-analytics",
  "plausible",
  "umami",
  "intercom",
  "mouseflow",
  "lucky-orange",
  "inspectlet",
  "crazy-egg",
  "hubspot",
  "linkedin-insight",
  "brevo",
];

export type { KbGateLift, KbIngestionHost, KbSdkGate } from "../types.ts";

const STATUSES = new Set<string>(["verified-code", "verified-doc", "unverified"]);
const ROLES = new Set(["entry", "integration", "internal", "wrapper"]);
const RULE_KINDS = new Set([
  "code-only",
  "code-wins",
  "dashboard-wins",
  "dashboard-wins-if",
  "both-must-allow",
  "either-enables",
  "most-restrictive",
  "dashboard-only",
]);
const CONCERN_SET = new Set<string>(CONCERNS);
const VENDOR_SET = new Set<string>(VENDOR_IDS);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const TOP_KEYS = new Set([
  "vendor",
  "notes",
  "checked",
  "packages",
  "initShapes",
  "options",
  "markers",
  "regions",
  "keys",
  "scrubbingHooks",
  "notVisibleFromCode",
  "openQuestions",
  "defaultsDates",
  "frameworkInitFiles",
  "frameworkEntries",
  "ingestionHosts",
  "sdkGates",
  "dataCalls",
  "reservedFields",
  "commands",
  "globalApi",
  "packageConstants",
]);

type Obj = Record<string, unknown>;

class Checker {
  readonly issues: KbValidationIssue[] = [];
  readonly vendor: string;
  constructor(vendor: string) {
    this.vendor = vendor;
  }

  add(pointer: string, message: string): void {
    this.issues.push({ vendor: this.vendor, pointer, message });
  }

  obj(v: unknown, p: string): Obj | null {
    if (v === null || typeof v !== "object" || Array.isArray(v)) {
      this.add(p, "must be an object");
      return null;
    }
    return v as Obj;
  }

  arr(v: unknown, p: string): unknown[] | null {
    if (!Array.isArray(v)) {
      this.add(p, "must be an array");
      return null;
    }
    return v;
  }

  str(v: unknown, p: string, opts: { nonEmpty?: boolean } = {}): string | null {
    if (typeof v !== "string") {
      this.add(p, "must be a string");
      return null;
    }
    if (opts.nonEmpty && v.trim() === "") this.add(p, "must not be empty");
    return v;
  }

  strArr(v: unknown, p: string): string[] | null {
    const a = this.arr(v, p);
    if (!a) return null;
    a.forEach((x, i) => this.str(x, `${p}/${i}`));
    return a.filter((x): x is string => typeof x === "string");
  }

  keys(o: Obj, p: string, allowed: readonly string[]): void {
    for (const k of Object.keys(o)) {
      if (!allowed.includes(k)) this.add(`${p}/${esc(k)}`, "unknown field");
    }
  }

  optStr(o: Obj, k: string, p: string): void {
    if (k in o) this.str(o[k], `${p}/${k}`);
  }

  status(o: Obj, p: string): void {
    const s = o["status"];
    if (typeof s !== "string" || !STATUSES.has(s)) {
      this.add(`${p}/status`, "must be verified-code, verified-doc or unverified");
      return;
    }
    const ev = this.arr(o["evidence"], `${p}/evidence`);
    if (!ev) return;
    ev.forEach((e, i) => this.evidence(e, `${p}/evidence/${i}`));
    if (s !== "unverified" && ev.length === 0) this.add(`${p}/evidence`, `status ${s} needs at least one evidence item`);
  }

  evidence(v: unknown, p: string): void {
    const e = this.obj(v, p);
    if (!e) return;
    switch (e["kind"]) {
      case "tarball":
        this.keys(e, p, ["kind", "package", "version", "file", "line", "excerpt"]);
        this.str(e["package"], `${p}/package`, { nonEmpty: true });
        if (this.str(e["version"], `${p}/version`) !== null && !parseKbVersion(e["version"] as string)) {
          this.add(`${p}/version`, "must be an exact version");
        }
        this.str(e["file"], `${p}/file`, { nonEmpty: true });
        // null records an absence claim ("no occurrence of ..."): checked by reading, not by line.
        if (!(e["line"] === null || (Number.isInteger(e["line"]) && (e["line"] as number) >= 1))) {
          this.add(`${p}/line`, "must be a 1-based line number or null (absence claim)");
        }
        this.str(e["excerpt"], `${p}/excerpt`, { nonEmpty: true });
        return;
      case "doc":
        this.keys(e, p, ["kind", "url", "quote", "retrieved"]);
        this.url(e["url"], `${p}/url`);
        this.str(e["quote"], `${p}/quote`, { nonEmpty: true });
        this.date(e["retrieved"], `${p}/retrieved`);
        return;
      case "cdn":
        this.keys(e, p, ["kind", "url", "retrieved", "line", "excerpt"]);
        this.url(e["url"], `${p}/url`);
        this.date(e["retrieved"], `${p}/retrieved`);
        if ("line" in e && !(Number.isInteger(e["line"]) && (e["line"] as number) >= 1)) {
          this.add(`${p}/line`, "must be a 1-based line number");
        }
        this.str(e["excerpt"], `${p}/excerpt`, { nonEmpty: true });
        return;
      default:
        this.add(`${p}/kind`, "must be tarball, doc or cdn");
    }
  }

  url(v: unknown, p: string): void {
    if (this.str(v, p) !== null && !/^https:\/\/\S+$/.test(v as string)) this.add(p, "must be an https URL");
  }

  date(v: unknown, p: string): void {
    if (this.str(v, p) !== null && !DATE_RE.test(v as string)) this.add(p, "must be a YYYY-MM-DD date");
  }

  concern(v: unknown, p: string): void {
    if (typeof v !== "string" || !CONCERN_SET.has(v)) this.add(p, "must be one of the 31 concerns");
  }

  predicate(v: unknown, p: string): void {
    const o = this.obj(v, p);
    if (!o) return;
    const scalar = (x: unknown) => x === null || ["string", "number", "boolean"].includes(typeof x);
    switch (o["op"]) {
      case "equals":
      case "not-equals":
        this.keys(o, p, ["op", "value"]);
        if (!("value" in o) || !scalar(o["value"])) this.add(`${p}/value`, "must be a string, number, boolean or null");
        return;
      case "greater-than":
        this.keys(o, p, ["op", "value"]);
        if (typeof o["value"] !== "number") this.add(`${p}/value`, "must be a number");
        return;
      case "non-empty":
      case "unset":
      case "broad-selector":
      case "narrow-selector":
      case "misses-images":
      case "broad-url-match":
      case "present":
        this.keys(o, p, ["op"]);
        return;
      case "member-equals":
        this.keys(o, p, ["op", "path", "value"]);
        if ((this.strArr(o["path"], `${p}/path`) ?? []).length === 0) this.add(`${p}/path`, "must not be empty");
        if (!("value" in o) || !scalar(o["value"])) this.add(`${p}/value`, "must be a string, number, boolean or null");
        return;
      case "includes":
      case "omits": {
        this.keys(o, p, ["op", "values"]);
        const vs = o["values"];
        if (!Array.isArray(vs) || vs.length === 0 || !vs.every(scalar)) this.add(`${p}/values`, "must be a non-empty array of strings, numbers, booleans or null");
        return;
      }
      default:
        this.add(`${p}/op`, "unknown predicate");
    }
  }

  appliesTo(v: unknown, p: string): void {
    const o = this.obj(v, p);
    if (!o) return;
    switch (o["kind"]) {
      case "semver":
        this.keys(o, p, ["kind", "range", "packages"]);
        if (typeof o["range"] !== "string" || !isKbRange(o["range"])) this.add(`${p}/range`, "must be a range in the knowledge-base grammar");
        if ("packages" in o && (this.strArr(o["packages"], `${p}/packages`) ?? []).length === 0) this.add(`${p}/packages`, "must not be empty");
        return;
      case "delivered-script":
        this.keys(o, p, ["kind", "checked"]);
        this.date(o["checked"], `${p}/checked`);
        return;
      case "dashboard":
        this.keys(o, p, ["kind"]);
        return;
      default:
        this.add(`${p}/kind`, "must be semver, delivered-script or dashboard");
    }
  }

  defaultRow(v: unknown, p: string, opts: { draftGate: boolean }): void {
    const d = this.obj(v, p);
    if (!d) return;
    this.keys(d, p, ["versions", "value", "checkedVersions", "status", "evidence", "notes", "appliesTo", "machine", "absent", "appended"]);
    for (const k of ["absent", "appended"]) if (k in d && d[k] !== true) this.add(`${p}/${k}`, "must be true when present");
    this.str(d["versions"], `${p}/versions`, { nonEmpty: true });
    if (!("value" in d)) this.add(`${p}/value`, "missing");
    if (!opts.draftGate || "checkedVersions" in d) this.strArr(d["checkedVersions"], `${p}/checkedVersions`);
    this.status(d, p);
    this.optStr(d, "notes", p);
    if ("appliesTo" in d) this.appliesTo(d["appliesTo"], `${p}/appliesTo`);
    if ("machine" in d) {
      const m = d["machine"];
      if (!(m === null || ["string", "number", "boolean"].includes(typeof m))) this.add(`${p}/machine`, "must be a string, number, boolean or null");
    }
  }

  range(v: unknown, p: string): void {
    if (typeof v !== "string" || !isKbRange(v)) this.add(p, "must be a range in the knowledge-base grammar");
  }

  configTest(v: unknown, p: string): void {
    const t = this.obj(v, p);
    if (!t) return;
    this.keys(t, p, ["path", "equals", "notEquals", "present"]);
    this.strArr(t["path"], `${p}/path`);
    const scalar = (x: unknown) => x === null || ["string", "number", "boolean"].includes(typeof x);
    const tests = ["equals", "notEquals", "present"].filter((k) => k in t);
    if (tests.length !== 1) this.add(p, "needs exactly one of equals, notEquals or present");
    for (const k of ["equals", "notEquals"]) if (k in t && !scalar(t[k])) this.add(`${p}/${k}`, "must be a string, number, boolean or null");
    if ("present" in t && typeof t["present"] !== "boolean") this.add(`${p}/present`, "must be a boolean");
  }

  whenRows(v: unknown, p: string, withCopy: boolean): void {
    (this.arr(v, p) ?? []).forEach((r, i) => {
      const q = `${p}/${i}`;
      const o = this.obj(r, q);
      if (!o) return;
      this.keys(o, q, ["versions", "anyOf", "status", "evidence", "notes", "packages", ...(withCopy ? ["copy", "parts"] : [])]);
      this.range(o["versions"], `${q}/versions`);
      if ("packages" in o) this.strArr(o["packages"], `${q}/packages`);
      const groups = this.arr(o["anyOf"], `${q}/anyOf`) ?? [];
      groups.forEach((g, j) => (this.arr(g, `${q}/anyOf/${j}`) ?? []).forEach((t, k) => this.configTest(t, `${q}/anyOf/${j}/${k}`)));
      if (withCopy && "copy" in o && o["copy"] !== "verbatim" && o["copy"] !== "filtered") this.add(`${q}/copy`, "must be verbatim or filtered");
      // What each group attaches, so that a message names only the parts whose group holds.
      if (withCopy && (groups.length > 0 || "parts" in o)) {
        const parts = this.arr(o["parts"], `${q}/parts`) ?? [];
        if (parts.length !== groups.length) this.add(`${q}/parts`, "needs one entry per group of anyOf, in the same order");
        parts.forEach((g, j) => {
          const list = this.arr(g, `${q}/parts/${j}`) ?? [];
          if (list.length === 0) this.add(`${q}/parts/${j}`, "must not be empty");
          if (new Set(list).size !== list.length) this.add(`${q}/parts/${j}`, "must not repeat a part");
          list.forEach((x, k) => {
            if (!(KB_ATTACHED_PARTS as readonly unknown[]).includes(x)) this.add(`${q}/parts/${j}/${k}`, `must be one of ${KB_ATTACHED_PARTS.join(", ")}`);
          });
        });
      }
      this.status(o, q);
      this.optStr(o, "notes", q);
    });
  }
}

/** Escapes one JSON-pointer segment (RFC 6901). */
export function esc(segment: string): string {
  return segment.replace(/~/g, "~0").replace(/\//g, "~1");
}

function byPointer(a: KbValidationIssue, b: KbValidationIssue): number {
  if (a.pointer !== b.pointer) return a.pointer < b.pointer ? -1 : 1;
  if (a.message !== b.message) return a.message < b.message ? -1 : 1;
  return 0;
}

function vendorName(json: unknown): string {
  return json && typeof json === "object" && typeof (json as Obj)["vendor"] === "string" ? ((json as Obj)["vendor"] as string) : "?";
}

export function validateKbVendor(json: unknown): KbValidationIssue[] {
  const c = new Checker(vendorName(json));
  const top = c.obj(json, "");
  if (top) checkVendor(c, top);
  return c.issues.sort(byPointer);
}

function checkVendor(c: Checker, top: Obj): void {
  for (const k of Object.keys(top)) if (!TOP_KEYS.has(k)) c.add(`/${esc(k)}`, "unknown field");
  if (typeof top["vendor"] !== "string" || !VENDOR_SET.has(top["vendor"])) c.add("/vendor", "must be a known vendor id");
  c.date(top["checked"], "/checked");

  (c.arr(top["packages"], "/packages") ?? []).forEach((v, i) => {
    const p = `/packages/${i}`;
    const o = c.obj(v, p);
    if (!o) return;
    c.keys(o, p, ["name", "role", "latest", "linesChecked", "weeklyDownloads", "notes", "versionLine"]);
    if (o["versionLine"] !== undefined && o["versionLine"] !== "own") c.add(`${p}/versionLine`, 'must be "own" when present');
    c.str(o["name"], `${p}/name`, { nonEmpty: true });
    if (typeof o["role"] !== "string" || !ROLES.has(o["role"])) c.add(`${p}/role`, "must be entry, integration, internal or wrapper");
    c.str(o["latest"], `${p}/latest`, { nonEmpty: true });
    c.strArr(o["linesChecked"], `${p}/linesChecked`);
    if (!(o["weeklyDownloads"] === null || typeof o["weeklyDownloads"] === "number")) c.add(`${p}/weeklyDownloads`, "must be a number or null");
    c.optStr(o, "notes", p);
  });

  const shapeIds = new Set<string>();
  (c.arr(top["initShapes"], "/initShapes") ?? []).forEach((v, i) => {
    const p = `/initShapes/${i}`;
    const o = c.obj(v, p);
    if (!o) return;
    c.keys(o, p, ["id", "shape", "importFrom", "configArgIndex", "configProp", "keyProp", "notes", "match"]);
    const id = c.str(o["id"], `${p}/id`, { nonEmpty: true });
    if (id !== null) {
      if (shapeIds.has(id)) c.add(`${p}/id`, "duplicate init shape id");
      shapeIds.add(id);
    }
    c.str(o["shape"], `${p}/shape`, { nonEmpty: true });
    c.strArr(o["importFrom"], `${p}/importFrom`);
    // A draft may describe the index in prose ("1 when arg 1 is an object, else 2"); match holds the machine form.
    if (!(o["configArgIndex"] === null || Number.isInteger(o["configArgIndex"]) || typeof o["configArgIndex"] === "string")) {
      c.add(`${p}/configArgIndex`, "must be an integer, null or a prose description");
    }
    for (const k of ["configProp", "keyProp"]) {
      if (k in o && !(o[k] === null || typeof o[k] === "string")) c.add(`${p}/${k}`, "must be a string or null");
    }
    c.optStr(o, "notes", p);
    if ("match" in o) checkMatch(c, o["match"], `${p}/match`);
  });

  const options = c.arr(top["options"], "/options") ?? [];
  const optionIds = new Set<string>();
  for (const v of options) {
    if (v && typeof v === "object" && typeof (v as Obj)["id"] === "string") optionIds.add((v as Obj)["id"] as string);
  }
  const seen = new Set<string>();
  options.forEach((v, i) => {
    const p = `/options/${i}`;
    const o = c.obj(v, p);
    if (!o) return;
    c.keys(o, p, ["id", "concern", "where", "type", "defaults", "riskyValues", "effect", "dashboard", "gate", "notes", "locate", "risky", "opens", "activatedBy", "activatesOnly", "relatedOnly", "exposesOnly", "onlyInBrowser", "exposedWhen", "headersWhen", "payloadKind", "scrubs", "redacts", "inertWhen", "fix", "protects", "reportDefault", "sends", "shapes", "envOverride", "listed"]);
    const id = c.str(o["id"], `${p}/id`, { nonEmpty: true });
    if (id !== null) {
      if (seen.has(id)) c.add(`${p}/id`, "duplicate option id");
      seen.add(id);
    }
    c.concern(o["concern"], `${p}/concern`);
    c.str(o["where"], `${p}/where`, { nonEmpty: true });
    c.str(o["type"], `${p}/type`, { nonEmpty: true });
    (c.arr(o["defaults"], `${p}/defaults`) ?? []).forEach((d, j) => c.defaultRow(d, `${p}/defaults/${j}`, { draftGate: false }));
    c.arr(o["riskyValues"], `${p}/riskyValues`);
    c.str(o["effect"], `${p}/effect`);
    const dash = c.obj(o["dashboard"], `${p}/dashboard`);
    if (dash) {
      c.keys(dash, `${p}/dashboard`, ["canSet", "precedence", "evidence", "rule", "combine"]);
      if ("combine" in dash) {
        const m = c.obj(dash["combine"], `${p}/dashboard/combine`);
        if (m) {
          c.keys(m, `${p}/dashboard/combine`, ["kind", "field", "absent", "since", "off", "valid", "passThrough", "evidence"]);
          if ("passThrough" in m) {
            const t = c.obj(m["passThrough"], `${p}/dashboard/combine/passThrough`);
            if (m["kind"] !== "code-wins-per-field") c.add(`${p}/dashboard/combine/passThrough`, "only for a code-wins-per-field row");
            if (t) {
              c.keys(t, `${p}/dashboard/combine/passThrough`, ["group", "built", "acts", "evidence"]);
              if (typeof t["group"] !== "string" || !/^[A-Za-z_]+(?:\.[A-Za-z_]+)*$/.test(t["group"]) || typeof m["field"] !== "string" || !m["field"].startsWith(`${t["group"]}.`)) {
                c.add(`${p}/dashboard/combine/passThrough/group`, "must be a dot-separated path the row's field is under");
              }
              if (!("built" in t) || !("acts" in t)) c.add(`${p}/dashboard/combine/passThrough`, "must give built and acts");
              const tev = c.arr(t["evidence"], `${p}/dashboard/combine/passThrough/evidence`) ?? [];
              if (tev.length === 0) c.add(`${p}/dashboard/combine/passThrough/evidence`, "must cite the source it was read at");
              tev.forEach((e, j) => c.evidence(e, `${p}/dashboard/combine/passThrough/evidence/${j}`));
            }
          }
          if ("off" in m && m["kind"] !== "code-wins-per-field") c.add(`${p}/dashboard/combine/off`, "only for a code-wins-per-field row");
          if ("valid" in m) {
            const v = m["valid"];
            if (m["kind"] !== "code-wins-per-field") c.add(`${p}/dashboard/combine/valid`, "only for a code-wins-per-field row");
            if (!Array.isArray(v) || v.length !== 2 || !v.every((n) => typeof n === "number" && Number.isFinite(n)) || (v[0] as number) > (v[1] as number)) {
              c.add(`${p}/dashboard/combine/valid`, "must be [min, max], two numbers, min not above max");
            }
          }
          if (!["code-wins-per-field", "or", "remote-toggle"].includes(m["kind"] as string)) c.add(`${p}/dashboard/combine/kind`, "must be code-wins-per-field, or or remote-toggle");
          if (typeof m["field"] !== "string" || !/^[A-Za-z_]+(?:\.[A-Za-z_]+)*$/.test(m["field"])) c.add(`${p}/dashboard/combine/field`, "must be a dot-separated path");
          if (typeof m["since"] !== "string" || !/^\d+\.\d+\.\d+$/.test(m["since"])) c.add(`${p}/dashboard/combine/since`, "must be a version");
          if (dash["canSet"] !== true) c.add(`${p}/dashboard/combine`, "only where the dashboard can set the option");
          const ev = c.arr(m["evidence"], `${p}/dashboard/combine/evidence`) ?? [];
          if (ev.length === 0) c.add(`${p}/dashboard/combine/evidence`, "must cite the source it was read at");
          ev.forEach((e, j) => c.evidence(e, `${p}/dashboard/combine/evidence/${j}`));
        }
      }
      if (typeof dash["canSet"] !== "boolean") c.add(`${p}/dashboard/canSet`, "must be a boolean");
      c.str(dash["precedence"], `${p}/dashboard/precedence`);
      (c.arr(dash["evidence"], `${p}/dashboard/evidence`) ?? []).forEach((e, j) => c.evidence(e, `${p}/dashboard/evidence/${j}`));
      if ("rule" in dash) {
        const r = c.obj(dash["rule"], `${p}/dashboard/rule`);
        if (r) {
          c.keys(r, `${p}/dashboard/rule`, ["kind", "ifOption", "ifExposed"]);
          if (typeof r["kind"] !== "string" || !RULE_KINDS.has(r["kind"])) c.add(`${p}/dashboard/rule/kind`, "must be one of the eight who-decides kinds");
          if (r["kind"] === "dashboard-wins-if") {
            if (typeof r["ifOption"] !== "string" || !optionIds.has(r["ifOption"])) c.add(`${p}/dashboard/rule/ifOption`, "must name an option of this vendor");
            if ("ifExposed" in r && r["ifExposed"] !== true) c.add(`${p}/dashboard/rule/ifExposed`, "must be true when present");
          } else if ("ifOption" in r) {
            c.add(`${p}/dashboard/rule/ifOption`, "only for dashboard-wins-if");
          }
          if ("ifExposed" in r && r["kind"] !== "dashboard-wins-if") c.add(`${p}/dashboard/rule/ifExposed`, "only for dashboard-wins-if");
        }
      }
    }
    if ("gate" in o) {
      // Draft form (Sentry maskAttributes): version rows that qualify when the option applies.
      (c.arr(o["gate"], `${p}/gate`) ?? []).forEach((g, j) => c.defaultRow(g, `${p}/gate/${j}`, { draftGate: true }));
    }
    c.optStr(o, "notes", p);
    if ("locate" in o) {
      const locs = c.arr(o["locate"], `${p}/locate`) ?? [];
      if (locs.length === 0) c.add(`${p}/locate`, "must not be empty");
      locs.forEach((l, j) => checkLocator(c, l, `${p}/locate/${j}`, shapeIds));
    }
    if ("risky" in o) (c.arr(o["risky"], `${p}/risky`) ?? []).forEach((r, j) => c.predicate(r, `${p}/risky/${j}`));
    if ("activatesOnly" in o) {
      if (o["activatesOnly"] !== true) c.add(`${p}/activatesOnly`, "must be true when present");
      const id = o["id"];
      const byOption = options.some((x) => typeof x === "object" && x !== null && (x as Record<string, unknown>)["concern"] === o["concern"] && ((x as Record<string, unknown>)["activatedBy"] as unknown[] | undefined)?.includes(id) === true);
      // Or a data call of the vendor waits for it (KbDataCall.activatedBy).
      const byCall = Array.isArray(top["dataCalls"]) && (top["dataCalls"] as unknown[]).some((x) => typeof x === "object" && x !== null && ((x as Record<string, unknown>)["activatedBy"] as unknown[] | undefined)?.includes(id) === true);
      // Or a marker of the vendor acts only while it holds (KbMarker.activatedBy).
      const byMarker = Array.isArray(top["markers"]) && (top["markers"] as unknown[]).some((x) => typeof x === "object" && x !== null && ((x as Record<string, unknown>)["activatedBy"] as unknown[] | undefined)?.includes(id) === true);
      if (!byOption && !byCall && !byMarker) c.add(`${p}/activatesOnly`, "no option of the same concern, no data call and no marker is activated by it");
    }
    if ("listed" in o && typeof o["listed"] === "object" && o["listed"] !== null && !Array.isArray(o["listed"])) {
      // A header item of its own: a written risky value is shown, so its predicates are not limited.
      const item = o["listed"] as Obj;
      c.keys(item, `${p}/listed`, ["item"]);
      c.str(item["item"], `${p}/listed/item`, { nonEmpty: true });
    } else if ("listed" in o) {
      if (o["listed"] !== true) c.add(`${p}/listed`, "must be true or { item } when present");
      // Located only to see a written value that turns the default off (Braze's device property allow
      // list): no written value may be risky, since a listed option takes no part in its concern and a
      // risky value written in code is never dropped.
      else if ("locate" in o && o["locate"] !== null && (!Array.isArray(o["risky"]) || (o["risky"] as unknown[]).some((r) => typeof r !== "object" || r === null || (r as Obj)["op"] !== "unset"))) c.add(`${p}/listed`, "a located listed default may be risky only while unset: a written value only turns it off");
    }
    if ("reportDefault" in o && o["reportDefault"] !== true) c.add(`${p}/reportDefault`, "must be true when present");
    if ("onlyInBrowser" in o && o["onlyInBrowser"] !== true) c.add(`${p}/onlyInBrowser`, "must be true when present");
    if ("relatedOnly" in o && o["relatedOnly"] !== true) c.add(`${p}/relatedOnly`, "must be true when present");
    if ("exposesOnly" in o) {
      if (o["exposesOnly"] !== true) c.add(`${p}/exposesOnly`, "must be true when present");
      if (!Array.isArray(o["risky"]) || o["risky"].length === 0) c.add(`${p}/exposesOnly`, "needs risky predicates (the values that expose)");
      if ("activatesOnly" in o) c.add(`${p}/exposesOnly`, "an option that only activates others exposes nothing itself");
    }
    if ("shapes" in o) {
      const sh = c.strArr(o["shapes"], `${p}/shapes`) ?? [];
      if (sh.length === 0) c.add(`${p}/shapes`, "must not be empty");
    }
    if ("sends" in o) {
      const se = c.obj(o["sends"], `${p}/sends`);
      if (se) {
        c.keys(se, `${p}/sends`, ["clause", "sentence"]);
        if (!("clause" in se) && !("sentence" in se)) c.add(`${p}/sends`, "must hold a clause or a sentence");
        if ("clause" in se) c.str(se["clause"], `${p}/sends/clause`, { nonEmpty: true });
        if ("sentence" in se) c.str(se["sentence"], `${p}/sends/sentence`, { nonEmpty: true });
      }
    }
    if ("envOverride" in o) {
      const en = c.obj(o["envOverride"], `${p}/envOverride`);
      if (en) {
        c.keys(en, `${p}/envOverride`, ["names", "overridesWritten", "overridesDefault", "text", "evidence"]);
        if ((c.strArr(en["names"], `${p}/envOverride/names`) ?? []).length === 0) c.add(`${p}/envOverride/names`, "must not be empty");
        if (!["any", "risky", "none"].includes(en["overridesWritten"] as string)) c.add(`${p}/envOverride/overridesWritten`, "must be any, risky or none");
        if (typeof en["overridesDefault"] !== "boolean") c.add(`${p}/envOverride/overridesDefault`, "must be a boolean");
        c.str(en["text"], `${p}/envOverride/text`, { nonEmpty: true });
        const ev = c.arr(en["evidence"], `${p}/envOverride/evidence`) ?? [];
        if (ev.length === 0) c.add(`${p}/envOverride/evidence`, "must not be empty");
        ev.forEach((e, j) => c.evidence(e, `${p}/envOverride/evidence/${j}`));
      }
    }
    if ("protects" in o) {
      const pr = c.obj(o["protects"], `${p}/protects`);
      if (pr) {
        c.keys(pr, `${p}/protects`, ["concerns", "evidence"]);
        const concerns = c.arr(pr["concerns"], `${p}/protects/concerns`) ?? [];
        if (concerns.length === 0) c.add(`${p}/protects/concerns`, "must not be empty");
        concerns.forEach((x, j) => {
          c.concern(x, `${p}/protects/concerns/${j}`);
          if (x === o["concern"]) c.add(`${p}/protects/concerns/${j}`, "is the option's own concern (protects lists the others)");
        });
        // Only a list of selectors says which elements it protects (a switch such as a boolean does not).
        if (!/string/.test(String(o["type"] ?? ""))) c.add(`${p}/protects`, "only an option whose value is a selector string or list protects elements");
        const ev = c.arr(pr["evidence"], `${p}/protects/evidence`) ?? [];
        if (ev.length === 0) c.add(`${p}/protects/evidence`, "must not be empty: what an option protects is used only with evidence");
        ev.forEach((e, j) => c.evidence(e, `${p}/protects/evidence/${j}`));
      }
    }
    if ("fix" in o) {
      const fix = c.obj(o["fix"], `${p}/fix`);
      if (fix) {
        c.keys(fix, `${p}/fix`, ["do", "set", "evidence"]);
        const text = c.str(fix["do"], `${p}/fix/do`, { nonEmpty: true });
        const name = String(o["id"]).split(".").pop() ?? "";
        if (text !== null && !text.includes(name)) c.add(`${p}/fix/do`, `must name the option as code writes it (${name})`);
        if ("set" in fix) {
          // The machine-applicable value must be the one the sentence names ("set <name>: <value>").
          const set = c.str(fix["set"], `${p}/fix/set`, { nonEmpty: true });
          if (set !== null && text !== null && !text.startsWith("set ")) c.add(`${p}/fix/set`, "only a fix that sets one value has a machine-applicable value");
          else if (set !== null && text !== null && !text.includes(`${name}: ${set}`)) c.add(`${p}/fix/set`, `must be the value the fix names (${name}: ${set})`);
        }
        const ev = c.arr(fix["evidence"], `${p}/fix/evidence`) ?? [];
        if (ev.length === 0) c.add(`${p}/fix/evidence`, "must not be empty: a fix is printed only with evidence");
        ev.forEach((e, j) => c.evidence(e, `${p}/fix/evidence/${j}`));
      }
    }
    if ("activatedBy" in o) {
      const ids = c.strArr(o["activatedBy"], `${p}/activatedBy`) ?? [];
      if (ids.length === 0) c.add(`${p}/activatedBy`, "must not be empty");
      for (const [j, a] of ids.entries()) if (!options.some((x) => typeof x === "object" && x !== null && (x as Record<string, unknown>)["id"] === a)) c.add(`${p}/activatedBy/${j}`, `names no option of this vendor: ${String(a)}`);
    }
    if ("opens" in o) {
      if (o["concern"] !== "config.remote") c.add(`${p}/opens`, "only config.remote options open concerns");
      (c.arr(o["opens"], `${p}/opens`) ?? []).forEach((x, j) => c.concern(x, `${p}/opens/${j}`));
    }
    if ("exposedWhen" in o) c.whenRows(o["exposedWhen"], `${p}/exposedWhen`, false);
    if ("headersWhen" in o) c.whenRows(o["headersWhen"], `${p}/headersWhen`, true);
    if ("payloadKind" in o && o["payloadKind"] !== "request-data" && o["payloadKind"] !== "console-output") c.add(`${p}/payloadKind`, "must be request-data or console-output");
    if ("payloadKind" in o && o["concern"] !== "event.payload") c.add(`${p}/payloadKind`, "only options of event.payload add event data");
    if ("scrubs" in o) {
      const sc = c.obj(o["scrubs"], `${p}/scrubs`);
      if (sc) {
        c.keys(sc, `${p}/scrubs`, ["keySnippets", "eventFields"]);
        for (const [j, k] of (c.strArr(sc["keySnippets"], `${p}/scrubs/keySnippets`) ?? []).entries()) if (k !== k.toLowerCase() || k === "") c.add(`${p}/scrubs/keySnippets/${j}`, "must be a non-empty lower-case snippet");
        c.strArr(sc["eventFields"], `${p}/scrubs/eventFields`);
      }
    }
    if ("redacts" in o) {
      const rd = c.obj(o["redacts"], `${p}/redacts`);
      if (o["concern"] !== "event.payload") c.add(`${p}/redacts`, "only options of event.payload redact event data");
      if (rd) {
        c.keys(rd, `${p}/redacts`, ["eventFields", "defaultKeys", "versions"]);
        c.strArr(rd["eventFields"], `${p}/redacts/eventFields`);
        c.strArr(rd["defaultKeys"], `${p}/redacts/defaultKeys`);
        if (typeof rd["versions"] !== "string" || !isKbRange(rd["versions"])) c.add(`${p}/redacts/versions`, "must be a version range");
      }
    }
    if ("inertWhen" in o) {
      (c.arr(o["inertWhen"], `${p}/inertWhen`) ?? []).forEach((w, j) => {
        const q = `${p}/inertWhen/${j}`;
        const iw = c.obj(w, q);
        if (!iw) return;
        c.keys(iw, q, ["option", "value", "versions", "status", "evidence", "notes"]);
        const other = options.find((x) => typeof x === "object" && x !== null && (x as Obj)["id"] === iw["option"]) as Obj | undefined;
        if (other === undefined) c.add(`${q}/option`, "must name an option of this vendor");
        // The option's own risky value: "exposed" is then the same thing as "written as value".
        else if (!((other["risky"] as unknown[] | undefined) ?? []).some((r) => typeof r === "object" && r !== null && (r as Obj)["op"] === "equals" && (r as Obj)["value"] === iw["value"])) c.add(`${q}/value`, "must be a risky value (equals) of that option");
        c.range(iw["versions"], `${q}/versions`);
        c.status(iw, q);
        c.optStr(iw, "notes", q);
      });
    }
  });

  const named = (key: string, nameKey: string, extra: readonly string[]) => {
    (c.arr(top[key], `/${key}`) ?? []).forEach((v, i) => {
      const p = `/${key}/${i}`;
      const o = c.obj(v, p);
      if (!o) return;
      c.keys(o, p, [nameKey, "status", "evidence", "notes", ...extra]);
      c.str(o[nameKey], `${p}/${nameKey}`, { nonEmpty: true });
      c.status(o, p);
      c.optStr(o, "notes", p);
      if (key === "markers") {
        c.str(o["kind"], `${p}/kind`);
        c.str(o["effect"], `${p}/effect`);
        if ("protects" in o) (c.arr(o["protects"], `${p}/protects`) ?? []).forEach((x, j) => c.concern(x, `${p}/protects/${j}`));
        if ("noEffectOn" in o) (c.arr(o["noEffectOn"], `${p}/noEffectOn`) ?? []).forEach((x, j) => c.concern(x, `${p}/noEffectOn/${j}`));
        if ("exposes" in o) {
          (c.arr(o["exposes"], `${p}/exposes`) ?? []).forEach((x, j) => {
            const e = c.obj(x, `${p}/exposes/${j}`);
            if (!e) return;
            c.keys(e, `${p}/exposes/${j}`, ["concern", "versions"]);
            c.concern(e["concern"], `${p}/exposes/${j}/concern`);
            if ("versions" in e) c.range(e["versions"], `${p}/exposes/${j}/versions`);
          });
        }
        if ("activatedBy" in o) {
          const ids = c.strArr(o["activatedBy"], `${p}/activatedBy`) ?? [];
          if (ids.length === 0) c.add(`${p}/activatedBy`, "must not be empty");
          if (!Array.isArray(o["exposes"]) || o["exposes"].length === 0) c.add(`${p}/activatedBy`, "needs exposes (what the marker opens up while it acts)");
          ids.forEach((id, j) => {
            const opt = options.find((x) => typeof x === "object" && x !== null && (x as Obj)["id"] === id) as Obj | undefined;
            if (opt === undefined) c.add(`${p}/activatedBy/${j}`, `names no option of this vendor: ${String(id)}`);
            else if (opt["activatesOnly"] !== true) c.add(`${p}/activatedBy/${j}`, `${String(id)} is not an option that only activates (activatesOnly)`);
          });
        }
        if ("onElements" in o) {
          const tags = c.strArr(o["onElements"], `${p}/onElements`) ?? [];
          if (tags.length === 0) c.add(`${p}/onElements`, "must not be empty");
          tags.forEach((t, j) => {
            if (!/^[a-z][a-z0-9-]*$/.test(t)) c.add(`${p}/onElements/${j}`, "must be a lower-case HTML element name");
          });
        }
        if ("valueIgnored" in o) {
          if (o["valueIgnored"] !== true) c.add(`${p}/valueIgnored`, "must be true when present");
          if (!String(o["kind"] ?? "").includes("attribute")) c.add(`${p}/valueIgnored`, "only an attribute marker has a value to ignore");
          if (!Array.isArray(o["exposes"]) || o["exposes"].length === 0) c.add(`${p}/valueIgnored`, "needs exposes (what the marker opens up whatever its value)");
          if (o["status"] === "unverified") c.add(`${p}/valueIgnored`, "an ignored value is used only when verified");
        }
      }
      if (key === "regions") {
        c.str(o["region"], `${p}/region`);
        if ("hosts" in o) c.strArr(o["hosts"], `${p}/hosts`);
        if ("siteValues" in o) {
          // A site value decides a region: it must be written in the row's own evidence.
          const quoted = (Array.isArray(o["evidence"]) ? (o["evidence"] as Obj[]) : []).map((e) => `${String(e["excerpt"] ?? "")} ${String(e["quote"] ?? "")}`).join(" ");
          (c.strArr(o["siteValues"], `${p}/siteValues`) ?? []).forEach((s, j) => {
            if (s === "") c.add(`${p}/siteValues/${j}`, "must not be empty");
            else if (!quoted.includes(s)) c.add(`${p}/siteValues/${j}`, "must be quoted in the row's evidence");
          });
        }
      }
      if (key === "keys") {
        // null: the vendor documents no recognisable shape, and the key is never matched by pattern.
        if (o["pattern"] !== null) {
          const pattern = c.str(o["pattern"], `${p}/pattern`, { nonEmpty: true });
          const why = pattern === null || pattern === "" ? null : keyPatternProblem(pattern);
          if (why !== null) c.add(`${p}/pattern`, why);
        }
        if (!(o["publicByDesign"] === null || typeof o["publicByDesign"] === "boolean")) c.add(`${p}/publicByDesign`, "must be a boolean or null");
        if ("payloadFields" in o) c.strArr(o["payloadFields"], `${p}/payloadFields`);
        // Where a key with no distinctive form is assigned (KbKey.envVars, KbKey.initOptions): only a
        // key that is not public by design is read this way (SH-003), so a public key never gets one.
        for (const field of ["envVars", "initOptions"] as const) {
          if (!(field in o)) continue;
          if (o["publicByDesign"] !== false) c.add(`${p}/${field}`, "only a key that is not public by design (publicByDesign: false) may name where it is assigned");
          (c.arr(o[field], `${p}/${field}`) ?? []).forEach((x, j) => {
            const q = `${p}/${field}/${j}`;
            const a = c.obj(x, q);
            if (!a) return;
            if (field === "envVars") {
              c.keys(a, q, ["name", "status", "evidence", "notes"]);
              const name = c.str(a["name"], `${q}/name`, { nonEmpty: true });
              if (name !== null && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) c.add(`${q}/name`, "must be an environment variable name");
            } else {
              c.keys(a, q, ["shapes", "path", "status", "evidence", "notes"]);
              const shapes = c.strArr(a["shapes"], `${q}/shapes`) ?? [];
              if (shapes.length === 0) c.add(`${q}/shapes`, "must name at least one init shape");
              const own = (Array.isArray(top["initShapes"]) ? (top["initShapes"] as Obj[]) : []).filter((sh) => typeof sh === "object" && sh !== null);
              shapes.forEach((id, k) => {
                const shape = own.find((sh) => sh["id"] === id);
                if (shape === undefined) c.add(`${q}/shapes/${k}`, "must name an init shape of this vendor");
              });
              const path = c.strArr(a["path"], `${q}/path`);
              if (path !== null && path.some((seg) => seg === "")) c.add(`${q}/path`, "must not hold an empty segment");
              // An empty path is the init's key argument: every shape named must have one.
              if (path !== null && path.length === 0) {
                shapes.forEach((id, k) => {
                  const shape = own.find((sh) => sh["id"] === id);
                  const m = shape?.["match"] as Obj | null | undefined;
                  if (shape !== undefined && !(Number.isInteger(m?.["keyArgIndex"]) || typeof shape["keyProp"] === "string" || typeof m?.["keyProp"] === "string")) c.add(`${q}/shapes/${k}`, "an empty path reads the init's key argument: the shape must have one (keyArgIndex or keyProp)");
                });
              }
            }
            c.status(a, q);
            c.optStr(a, "notes", q);
          });
        }
        if ("issuedPart" in o) {
          const ip = c.obj(o["issuedPart"], `${p}/issuedPart`);
          if (ip) {
            c.keys(ip, `${p}/issuedPart`, ["group", "pattern", "otherShapes", "secretPart", "status", "evidence", "notes"]);
            if ("secretPart" in ip) {
              const sp = c.obj(ip["secretPart"], `${p}/issuedPart/secretPart`);
              if (sp) {
                c.keys(sp, `${p}/issuedPart/secretPart`, ["group", "pattern", "notes"]);
                if (!Number.isInteger(sp["group"]) || (sp["group"] as number) < 1 || sp["group"] === ip["group"]) c.add(`${p}/issuedPart/secretPart/group`, "must be a capture group number (1 or more) other than the issued part's");
                const sPattern = c.str(sp["pattern"], `${p}/issuedPart/secretPart/pattern`, { nonEmpty: true });
                if (sPattern !== null && sPattern !== "") {
                  try {
                    new RegExp(sPattern);
                  } catch {
                    c.add(`${p}/issuedPart/secretPart/pattern`, "must compile as a regular expression");
                  }
                }
                c.optStr(sp, "notes", `${p}/issuedPart/secretPart`);
              }
            }
            if ("otherShapes" in ip && typeof ip["otherShapes"] !== "boolean") c.add(`${p}/issuedPart/otherShapes`, "must be a boolean");
            if (!Number.isInteger(ip["group"]) || (ip["group"] as number) < 1) c.add(`${p}/issuedPart/group`, "must be a capture group number (1 or more)");
            const part = c.str(ip["pattern"], `${p}/issuedPart/pattern`, { nonEmpty: true });
            if (part !== null && part !== "") {
              try {
                new RegExp(part);
              } catch {
                c.add(`${p}/issuedPart/pattern`, "must compile as a regular expression");
              }
            }
            c.optStr(ip, "notes", `${p}/issuedPart`);
            c.status(ip, `${p}/issuedPart`);
          }
        }
      }
      if (key === "scrubbingHooks") c.str(o["effect"], `${p}/effect`);
    });
  };
  named("markers", "name", ["kind", "effect", "protects", "noEffectOn", "exposes", "valueIgnored", "activatedBy", "onElements"]);
  named("regions", "hostPattern", ["region", "hosts", "siteValues"]);
  named("keys", "name", ["pattern", "publicByDesign", "payloadFields", "issuedPart", "envVars", "initOptions"]);
  named("scrubbingHooks", "name", ["effect"]);

  c.strArr(top["notVisibleFromCode"], "/notVisibleFromCode");
  if ("openQuestions" in top) c.strArr(top["openQuestions"], "/openQuestions");
  if ("defaultsDates" in top) c.obj(top["defaultsDates"], "/defaultsDates");

  for (const key of ["frameworkInitFiles", "frameworkEntries"]) {
    if (!(key in top)) continue;
    (c.arr(top[key], `/${key}`) ?? []).forEach((v, i) => {
      const p = `/${key}/${i}`;
      const o = c.obj(v, p);
      if (!o) return;
      c.keys(o, p, ["framework", "files", "status", "evidence", "notes", "side", "directives", "loadedBy", "entryFunction", "runtimes", "requires", "condition"]);
      c.str(o["framework"], `${p}/framework`, { nonEmpty: true });
      c.strArr(o["files"], `${p}/files`);
      c.status(o, p);
      c.optStr(o, "notes", p);
      if ("side" in o && !["client", "server", "both", "edge"].includes(o["side"] as string)) c.add(`${p}/side`, "must be client, server, both or edge");
      if ("directives" in o) {
        const d = c.obj(o["directives"], `${p}/directives`);
        if (d !== null) {
          if (Object.keys(d).length === 0) c.add(`${p}/directives`, "must name at least one directive");
          for (const [k, v] of Object.entries(d)) if (k === "" || (v !== "client" && v !== "server")) c.add(`${p}/directives/${esc(k)}`, "must map a directive to client or server");
          if (o["side"] !== "client" && o["side"] !== "server") c.add(`${p}/side`, "a row with directives needs side client or server (the side without a directive)");
        }
      }
      if ("loadedBy" in o && !["framework", "sdk", "user"].includes(o["loadedBy"] as string)) c.add(`${p}/loadedBy`, "must be framework, sdk or user");
      if ("entryFunction" in o) {
        c.str(o["entryFunction"], `${p}/entryFunction`, { nonEmpty: true });
        if (typeof o["entryFunction"] === "string" && !/^[A-Za-z_$][\w$]*$/.test(o["entryFunction"])) c.add(`${p}/entryFunction`, "must be a function name");
        if ((o["loadedBy"] ?? (key === "frameworkEntries" ? "framework" : "user")) !== "framework") c.add(`${p}/entryFunction`, "only on a row the framework loads (loadedBy framework)");
      }
      if ("runtimes" in o) {
        if (!("entryFunction" in o)) c.add(`${p}/runtimes`, "only with entryFunction");
        const r = c.obj(o["runtimes"], `${p}/runtimes`);
        if (r !== null) {
          c.keys(r, `${p}/runtimes`, ["env", "values", "needEntry"]);
          if (c.str(r["env"], `${p}/runtimes/env`, { nonEmpty: true }) !== null && !/^[A-Za-z_][\w]*$/.test(r["env"] as string)) c.add(`${p}/runtimes/env`, "must be an environment variable name");
          c.strArr(r["values"], `${p}/runtimes/values`);
          const values = Array.isArray(r["values"]) ? (r["values"] as unknown[]) : [];
          if (values.length < 2) c.add(`${p}/runtimes/values`, "must name at least two runtimes");
          const need = c.arr(r["needEntry"], `${p}/runtimes/needEntry`) ?? [];
          if (need.length === 0 || need.length >= values.length) c.add(`${p}/runtimes/needEntry`, "must name at least one runtime and leave at least one that always runs");
          need.forEach((x, j) => {
            const q = `${p}/runtimes/needEntry/${j}`;
            const e = c.obj(x, q);
            if (e === null) return;
            c.keys(e, q, ["value", "files", "runtimeExports", "leaveWith"]);
            if (c.str(e["value"], `${q}/value`, { nonEmpty: true }) !== null && !values.includes(e["value"])) c.add(`${q}/value`, "must be one of values");
            c.strArr(e["files"], `${q}/files`);
            const onIt = c.strArr(e["runtimeExports"], `${q}/runtimeExports`) ?? [];
            if ("leaveWith" in e) {
              const l = c.obj(e["leaveWith"], `${q}/leaveWith`);
              if (l !== null) {
                c.keys(l, `${q}/leaveWith`, ["runtimes", "honoured", "ignored"]);
                const off = c.strArr(l["runtimes"], `${q}/leaveWith/runtimes`) ?? [];
                if (off.length === 0) c.add(`${q}/leaveWith/runtimes`, "must not be empty");
                if (off.some((v) => v === e["value"] || onIt.includes(v))) c.add(`${q}/leaveWith/runtimes`, "must not name the entry's runtime or a value of runtimeExports");
                for (const k of ["honoured", "ignored"]) {
                  if (k === "ignored" && !(k in l)) continue;
                  const conds = c.arr(l[k], `${q}/leaveWith/${k}`) ?? [];
                  if (conds.length === 0) c.add(`${q}/leaveWith/${k}`, "must not be empty");
                  conds.forEach((x, m) => checkFileCondition(c, x, `${q}/leaveWith/${k}/${m}`));
                }
              }
            }
          });
        }
      }
      if ("requires" in o) (c.arr(o["requires"], `${p}/requires`) ?? []).forEach((x, j) => checkFileCondition(c, x, `${p}/requires/${j}`));
      c.optStr(o, "condition", p);
    });
  }

  if ("ingestionHosts" in top) {
    (c.arr(top["ingestionHosts"], "/ingestionHosts") ?? []).forEach((v, i) => {
      const p = `/ingestionHosts/${i}`;
      const o = c.obj(v, p);
      if (!o) return;
      c.keys(o, p, ["host", "pathPattern", "status", "evidence", "notes"]);
      if (c.str(o["host"], `${p}/host`) !== null && !/^[a-z0-9*.-]+\.[a-z]{2,}$/i.test(o["host"] as string)) c.add(`${p}/host`, "must be a host name (a leading * label allowed)");
      if ("pathPattern" in o && c.str(o["pathPattern"], `${p}/pathPattern`) !== null) {
        try {
          new RegExp(o["pathPattern"] as string);
        } catch {
          c.add(`${p}/pathPattern`, "must be a regular expression");
        }
      }
      c.status(o, p);
      c.optStr(o, "notes", p);
    });
  }

  if ("sdkGates" in top) checkGates(c, top["sdkGates"], shapeIds, optionIds);

  if ("reservedFields" in top) {
    const seen = new Set<string>();
    (c.arr(top["reservedFields"], "/reservedFields") ?? []).forEach((v, i) => {
      const p = `/reservedFields/${i}`;
      const o = c.obj(v, p);
      if (!o) return;
      c.keys(o, p, ["name", "holds", "status", "evidence", "notes"]);
      const name = c.str(o["name"], `${p}/name`, { nonEmpty: true });
      if (name !== null && seen.has(name)) c.add(`${p}/name`, "listed twice");
      if (name !== null) seen.add(name);
      if (!["email", "name", "phone"].includes(o["holds"] as string)) c.add(`${p}/holds`, "must be email, name or phone");
      c.status(o, p);
      c.optStr(o, "notes", p);
    });
  }

  if ("commands" in top) {
    (c.arr(top["commands"], "/commands") ?? []).forEach((v, i) => {
      const p = `/commands/${i}`;
      const o = c.obj(v, p);
      if (!o) return;
      c.keys(o, p, ["global", "args", "queue", "asMethod", "at", "exported", "instanceSuffix", "instanceFirst", "callbackGlobal"]);
      if ("callbackGlobal" in o) {
        const x = c.obj(o["callbackGlobal"], `${p}/callbackGlobal`);
        if (x) {
          c.keys(x, `${p}/callbackGlobal`, ["argIndex", "global"]);
          if (typeof x["argIndex"] !== "number" || !Number.isInteger(x["argIndex"]) || (x["argIndex"] as number) < 0) c.add(`${p}/callbackGlobal/argIndex`, "must be a non-negative integer");
          const g = c.strArr(x["global"], `${p}/callbackGlobal/global`) ?? [];
          if (g.length !== 1 || !/^[A-Za-z_$][\w$]*$/.test(g[0] as string)) c.add(`${p}/callbackGlobal/global`, "must name one global");
        }
      }
      if ("instanceSuffix" in o) {
        const x = c.obj(o["instanceSuffix"], `${p}/instanceSuffix`);
        if (x) {
          c.keys(x, `${p}/instanceSuffix`, ["separator", "list"]);
          for (const k of ["separator", "list"]) c.str(x[k], `${p}/instanceSuffix/${k}`, { nonEmpty: true });
        }
      }
      if ("instanceFirst" in o && (o["instanceFirst"] !== true || (o["queue"] as { elements?: unknown } | undefined)?.elements !== "array")) c.add(`${p}/instanceFirst`, "must be true, on a command queued as one array");
      if ("global" in o || !("exported" in o)) if ((c.strArr(o["global"], `${p}/global`) ?? []).length !== 1) c.add(`${p}/global`, "must name one global");
      if ("at" in o && (typeof o["at"] !== "number" || !Number.isInteger(o["at"]) || (o["at"] as number) < 1)) c.add(`${p}/at`, "must be a positive integer when present");
      if ("at" in o && ("queue" in o || "exported" in o)) c.add(`${p}/at`, "is read only for a global command function");
      if ("exported" in o) {
        const x = c.obj(o["exported"], `${p}/exported`);
        if (x) {
          c.keys(x, `${p}/exported`, ["packages", "path"]);
          if ((c.strArr(x["packages"], `${p}/exported/packages`) ?? []).length === 0) c.add(`${p}/exported/packages`, "must name a package");
          if ((c.strArr(x["path"], `${p}/exported/path`) ?? []).length === 0) c.add(`${p}/exported/path`, "must name the export path");
        }
        if ("queue" in o) c.add(`${p}/exported`, "a queue is not a package's export");
      }
      if ((c.strArr(o["args"], `${p}/args`) ?? []).length === 0) c.add(`${p}/args`, "must name at least one literal argument");
      if ("queue" in o) {
        const q = c.obj(o["queue"], `${p}/queue`);
        if (q) {
          c.keys(q, `${p}/queue`, ["path", "elements"]);
          if ((c.strArr(q["path"], `${p}/queue/path`) ?? []).length === 0) c.add(`${p}/queue/path`, "must name the queue's global path");
          if (q["elements"] !== "array" && q["elements"] !== "arguments") c.add(`${p}/queue/elements`, "must be array or arguments");
        }
      }
      if ("asMethod" in o && o["asMethod"] !== true) c.add(`${p}/asMethod`, "must be true when present");
    });
  }

  if ("globalApi" in top) {
    const seen = new Set<string>();
    (c.arr(top["globalApi"], "/globalApi") ?? []).forEach((v, i) => {
      const p = `/globalApi/${i}`;
      const o = c.obj(v, p);
      if (!o) return;
      c.keys(o, p, ["global", "commands", "commandAt", "methods", "status", "evidence", "notes"]);
      if ("commandAt" in o && (!Number.isInteger(o["commandAt"]) || (o["commandAt"] as number) < 1)) c.add(`${p}/commandAt`, "must be an integer of 1 or more");
      const g = c.strArr(o["global"], `${p}/global`) ?? [];
      if (g.length !== 1 || !/^[A-Za-z_$][\w$]*$/.test(g[0] as string)) c.add(`${p}/global`, "must name one global");
      else if (seen.has(g[0] as string)) c.add(`${p}/global`, "listed twice");
      else seen.add(g[0] as string);
      const commands = "commands" in o ? (c.strArr(o["commands"], `${p}/commands`) ?? []) : [];
      const methods = "methods" in o ? (c.strArr(o["methods"], `${p}/methods`) ?? []) : [];
      if (commands.length + methods.length === 0) c.add(p, "must name a command or a method");
      for (const [k, list] of [["commands", commands], ["methods", methods]] as const) {
        if (new Set(list).size !== list.length) c.add(`${p}/${k}`, "lists a name twice");
        if (list.some((x) => x === "")) c.add(`${p}/${k}`, "must not hold an empty name");
      }
      if (methods.some((m) => !/^[A-Za-z_$][\w$]*$/.test(m))) c.add(`${p}/methods`, "must be identifiers");
      c.status(o, p);
      if (o["status"] === "unverified") c.add(`${p}/status`, "an unverified call shape never shows a vendor: leave it out");
      c.optStr(o, "notes", p);
    });
  }

  if ("packageConstants" in top) {
    (c.arr(top["packageConstants"], "/packageConstants") ?? []).forEach((v, i) => {
      const p = `/packageConstants/${i}`;
      const o = c.obj(v, p);
      if (!o) return;
      c.keys(o, p, ["packages", "export", "members", "status", "evidence", "notes"]);
      if ((c.strArr(o["packages"], `${p}/packages`) ?? []).length === 0) c.add(`${p}/packages`, "must name a package");
      if (typeof o["export"] !== "string" || o["export"] === "") c.add(`${p}/export`, "must be a non-empty string");
      const m = c.obj(o["members"], `${p}/members`);
      if (m) for (const [k, x] of Object.entries(m)) if (!["string", "number", "boolean"].includes(typeof x)) c.add(`${p}/members/${k}`, "must be a string, number or boolean");
      if (o["status"] === "unverified") c.add(`${p}/status`, "an unverified constant never resolves a value: leave it out");
    });
  }

  if ("dataCalls" in top) {
    (c.arr(top["dataCalls"], "/dataCalls") ?? []).forEach((v, i) => {
      const p = `/dataCalls/${i}`;
      const o = c.obj(v, p);
      if (!o) return;
      c.keys(o, p, ["method", "global", "carries", "argIndex", "property", "nameArgIndex", "fields", "sentBy", "eventField", "errorReport", "versions", "packages", "activatedBy", "keepsKeys", "withheldWhen", "multiKind", "sentAs", "status", "evidence", "notes"]);
      if ("sentBy" in o) {
        if (!("nameArgIndex" in o)) c.add(`${p}/sentBy`, "only a (name, value) row collects an object that another call sends");
        const list = c.arr(o["sentBy"], `${p}/sentBy`) ?? [];
        if (list.length === 0) c.add(`${p}/sentBy`, "must not be empty");
        list.forEach((x, j) => {
          const q = `${p}/sentBy/${j}`;
          const s = c.obj(x, q);
          if (!s) return;
          c.keys(s, q, ["method", "argIndex", "as"]);
          c.str(s["method"], `${q}/method`, { nonEmpty: true });
          if (!(Number.isInteger(s["argIndex"]) && (s["argIndex"] as number) >= 0)) c.add(`${q}/argIndex`, "must be an index");
          if (s["as"] !== "user" && s["as"] !== "group") c.add(`${q}/as`, "must be user or group");
        });
      }
      if ("global" in o && (c.strArr(o["global"], `${p}/global`) ?? []).length === 0) c.add(`${p}/global`, "must name the global's path");
      // KbCallFields: one reading of the fields a call sets (the field its method or name argument names; the vendor's own names).
      const fields = "fields" in o ? c.obj(o["fields"], `${p}/fields`) : null;
      if (fields) c.keys(fields, `${p}/fields`, ["sets", "names"]);
      if (fields && "sets" in fields) {
        const sets = fields["sets"];
        if (sets === true) {
          if (!("nameArgIndex" in o)) c.add(`${p}/fields/sets`, "true only on a call with nameArgIndex (the name argument names the field)");
        } else if (typeof sets !== "string" || sets === "") c.add(`${p}/fields/sets`, "must be a field name or true");
        else if ("nameArgIndex" in o) c.add(`${p}/fields/sets`, "a field the method names is not with nameArgIndex (there the name is an argument)");
        if (o["carries"] !== "user-traits") c.add(`${p}/fields/sets`, "only a user-traits row sets a named profile field");
      }
      if (fields && "names" in fields) {
        const q = `${p}/fields/names`;
        const f = c.obj(fields["names"], q);
        if (f) {
          c.keys(f, q, ["names", "status", "evidence"]);
          const names = c.obj(f["names"], `${q}/names`);
          if (names) {
            if (Object.keys(names).length === 0) c.add(`${q}/names`, "must not be empty");
            for (const [k, v] of Object.entries(names)) if (k === "" || !["email", "phone", "name", "ip"].includes(v as string)) c.add(`${q}/names/${k}`, "must be email, phone, name or ip");
          }
          if (o["carries"] !== "user-traits") c.add(q, "only a call that carries user traits has field names");
          c.status(f, q);
        }
      }
      if ("packages" in o && (c.strArr(o["packages"], `${p}/packages`) ?? []).length === 0) c.add(`${p}/packages`, "must not be empty");
      if ("activatedBy" in o) {
        const ids = c.strArr(o["activatedBy"], `${p}/activatedBy`) ?? [];
        if (ids.length === 0) c.add(`${p}/activatedBy`, "must not be empty");
        ids.forEach((id, j) => {
          const opt = options.find((x) => typeof x === "object" && x !== null && (x as Record<string, unknown>)["id"] === id) as Record<string, unknown> | undefined;
          if (opt === undefined) c.add(`${p}/activatedBy/${j}`, `names no option of this vendor: ${String(id)}`);
          else if (opt["activatesOnly"] !== true) c.add(`${p}/activatedBy/${j}`, `${String(id)} is not an option that only activates (activatesOnly)`);
        });
      }
      if ("keepsKeys" in o && (c.strArr(o["keepsKeys"], `${p}/keepsKeys`) ?? []).length === 0) c.add(`${p}/keepsKeys`, "must not be empty");
      c.str(o["method"], `${p}/method`, { nonEmpty: true });
      if (!["user-id", "user-traits", "event-data", "llm-content"].includes(o["carries"] as string)) c.add(`${p}/carries`, "must be user-id, user-traits, event-data or llm-content");
      if ("sentAs" in o) {
        if (o["sentAs"] !== "sha256") c.add(`${p}/sentAs`, "must be sha256 (the only transform the SDKs verified so far apply)");
        if (o["carries"] !== "user-id") c.add(`${p}/sentAs`, "only a user id row is sent as a hash");
        if (o["status"] !== "verified-code") c.add(`${p}/sentAs`, "a hash the SDK computes is used only when verified in its code");
      }
      if ("multiKind" in o) {
        const q = `${p}/multiKind`;
        const m = c.obj(o["multiKind"], q);
        if (m) {
          c.keys(m, q, ["key", "value", "userKey"]);
          for (const k of ["key", "value", "userKey"]) c.str(m[k], `${q}/${k}`, { nonEmpty: true });
        }
        if (o["carries"] !== "user-traits" && o["carries"] !== "user-id") c.add(q, "only a call that carries the user's traits or id reads a context's kinds");
      }
      if ("withheldWhen" in o) {
        if (o["carries"] !== "llm-content") c.add(`${p}/withheldWhen`, "only an llm-content row names what withholds its content");
        const list = c.arr(o["withheldWhen"], `${p}/withheldWhen`) ?? [];
        if (list.length === 0) c.add(`${p}/withheldWhen`, "must not be empty");
        list.forEach((x, j) => {
          const q = `${p}/withheldWhen/${j}`;
          const w = c.obj(x, q);
          if (!w) return;
          c.keys(w, q, ["argIndex", "property", "equals", "default", "what"]);
          if (!(Number.isInteger(w["argIndex"]) && (w["argIndex"] as number) >= 0)) c.add(`${q}/argIndex`, "must be an index");
          if ((c.strArr(w["property"], `${q}/property`) ?? []).length === 0) c.add(`${q}/property`, "must name the property read");
          if (typeof w["equals"] !== "boolean") c.add(`${q}/equals`, "must be a boolean");
          if ("default" in w && typeof w["default"] !== "boolean") c.add(`${q}/default`, "must be a boolean");
          c.str(w["what"], `${q}/what`, { nonEmpty: true });
        });
      }
      for (const k of ["argIndex", "nameArgIndex"]) if ((k === "argIndex" || k in o) && !(Number.isInteger(o[k]) && (o[k] as number) >= 0)) c.add(`${p}/${k}`, "must be an index");
      c.strArr(o["property"], `${p}/property`);
      c.optStr(o, "eventField", p);
      if ("errorReport" in o && typeof o["errorReport"] !== "boolean") c.add(`${p}/errorReport`, "must be a boolean");
      if (o["carries"] === "event-data" && typeof o["eventField"] !== "string") c.add(`${p}/eventField`, "event data needs the event field it lands in");
      if ("versions" in o) c.range(o["versions"], `${p}/versions`);
      c.status(o, p);
      c.optStr(o, "notes", p);
    });
  }
}

function checkGates(c: Checker, v: unknown, shapeIds: Set<string>, optionIds: Set<string>): void {
  const gateIds = new Set<string>();
  (c.arr(v, "/sdkGates") ?? []).forEach((g, i) => {
    const p = `/sdkGates/${i}`;
    const o = c.obj(g, p);
    if (!o) return;
    c.keys(o, p, ["id", "scope", "target", "when", "versions", "onlyPackages", "onlyClientInitFiles", "removedAfter", "liftedBy", "condition", "status", "evidence", "notes"]);
    if ("condition" in o) c.str(o["condition"], `${p}/condition`, { nonEmpty: true });
    const id = c.str(o["id"], `${p}/id`, { nonEmpty: true });
    if (id !== null) {
      if (gateIds.has(id)) c.add(`${p}/id`, "duplicate gate id");
      gateIds.add(id);
    }
    if (o["scope"] !== "sdk" && o["scope"] !== "replay") c.add(`${p}/scope`, "must be sdk or replay");
    const t = c.obj(o["target"], `${p}/target`);
    if (t) {
      c.keys(t, `${p}/target`, ["shapeIds", "argument", "option"]);
      for (const [j, s] of (c.strArr(t["shapeIds"], `${p}/target/shapeIds`) ?? []).entries()) {
        if (!shapeIds.has(s)) c.add(`${p}/target/shapeIds/${j}`, "must name an init shape of this vendor");
      }
      if ("argument" in t === "option" in t) c.add(`${p}/target`, "needs exactly one of argument or option");
      if ("argument" in t && t["argument"] !== "key") c.add(`${p}/target/argument`, "must be key");
      if ("option" in t && (typeof t["option"] !== "string" || !optionIds.has(t["option"]))) c.add(`${p}/target/option`, "must name an option of this vendor");
    }
    const when = c.arr(o["when"], `${p}/when`) ?? [];
    if (when.length === 0) c.add(`${p}/when`, "must not be empty");
    when.forEach((w, j) => c.predicate(w, `${p}/when/${j}`));
    if (typeof o["versions"] !== "string" || !isKbRange(o["versions"])) c.add(`${p}/versions`, "must be a range in the knowledge-base grammar");
    if ("onlyPackages" in o) c.strArr(o["onlyPackages"], `${p}/onlyPackages`);
    if ("onlyClientInitFiles" in o && typeof o["onlyClientInitFiles"] !== "boolean") c.add(`${p}/onlyClientInitFiles`, "must be a boolean");
    if ("removedAfter" in o && o["removedAfter"] !== true) c.add(`${p}/removedAfter`, "must be true when present");
    if ("liftedBy" in o) {
      (c.arr(o["liftedBy"], `${p}/liftedBy`) ?? []).forEach((l, j) => {
        const q = `${p}/liftedBy/${j}`;
        const lo = c.obj(l, q);
        if (!lo) return;
        if ("laterCall" in lo) {
          c.keys(lo, q, ["laterCall"]);
          c.str(lo["laterCall"], `${q}/laterCall`, { nonEmpty: true });
        } else if ("integrationPrefix" in lo) {
          c.keys(lo, q, ["integrationPrefix"]);
          c.str(lo["integrationPrefix"], `${q}/integrationPrefix`, { nonEmpty: true });
        } else if ("option" in lo) {
          c.keys(lo, q, ["option", "predicate"]);
          if (typeof lo["option"] !== "string" || !optionIds.has(lo["option"])) c.add(`${q}/option`, "must name an option of this vendor");
          c.predicate(lo["predicate"], `${q}/predicate`);
        } else {
          c.add(q, "must be laterCall, integrationPrefix or option");
        }
      });
    }
    c.status(o, p);
    if (o["status"] === "unverified") c.add(`${p}/status`, "a gate decides whether rules run, so it is never unverified");
    c.optStr(o, "notes", p);
  });
}

function checkMatch(c: Checker, v: unknown, p: string): void {
  const o = c.obj(v, p);
  if (!o) return;
  const paths = (k: string) => {
    const a = c.arr(o[k], `${p}/${k}`) ?? [];
    a.forEach((x, i) => {
      const s = c.strArr(x, `${p}/${k}/${i}`);
      if (s && s.length === 0) c.add(`${p}/${k}/${i}`, "must not be empty");
    });
    return a.length;
  };
  const idx = (k: string) => {
    if (!(o[k] === null || (Number.isInteger(o[k]) && (o[k] as number) >= 0))) c.add(`${p}/${k}`, "must be an index or null");
  };
  switch (o["kind"]) {
    case "call":
    case "new":
      c.keys(o, p, ["kind", "exportPaths", "globalPaths", "configArgIndex", "keyArgIndex", "role", "files", "unlessFiles", "unlessConfigKeys", "whenConfigKeys", "concerns", "onlyConfigKeys", "governs", "integrationsAt", "recorderOnlyWithConfigKeys", "alongside", "eitherSide", "needsDependency", "pairs", "addedByInit", "instanceId", "instancesArgIndex", "instanceCallbacks"]);
      if ("instanceId" in o) {
        const x = c.obj(o["instanceId"], `${p}/instanceId`);
        if (x) {
          c.keys(x, `${p}/instanceId`, ["argIndex", "property"]);
          if (!Number.isInteger(x["argIndex"]) || (x["argIndex"] as number) < 0) c.add(`${p}/instanceId/argIndex`, "must be a non-negative integer");
          c.strArr(x["property"], `${p}/instanceId/property`);
        }
      }
      if ("instanceCallbacks" in o) {
        const list = c.arr(o["instanceCallbacks"], `${p}/instanceCallbacks`) ?? [];
        if (o["kind"] !== "call" || (o["role"] ?? "init") !== "init" || list.length === 0) c.add(`${p}/instanceCallbacks`, "must list at least one callback, on a call shape of role init");
        list.forEach((raw, i) => {
          const q = `${p}/instanceCallbacks/${i}`;
          const x = c.obj(raw, q);
          if (x === null) return;
          c.keys(x, q, ["property", "paramIndex", "evidence"]);
          if ((c.strArr(x["property"], `${q}/property`) ?? []).length === 0) c.add(`${q}/property`, "must be a non-empty property path");
          if (!Number.isInteger(x["paramIndex"]) || (x["paramIndex"] as number) < 0) c.add(`${q}/paramIndex`, "must be a non-negative integer");
          const ev = c.arr(x["evidence"], `${q}/evidence`) ?? [];
          if (ev.length === 0) c.add(`${q}/evidence`, "must hold the evidence that the SDK calls the function with its instance");
          ev.forEach((e, j) => c.evidence(e, `${q}/evidence/${j}`));
        });
      }
      if ("instancesArgIndex" in o && (!Number.isInteger(o["instancesArgIndex"]) || (o["instancesArgIndex"] as number) < 0 || o["role"] !== "later")) c.add(`${p}/instancesArgIndex`, "must be a non-negative integer, on a role later shape");
      recorderKeys(c, o, p);
      if ("alongside" in o && o["alongside"] !== true) c.add(`${p}/alongside`, "must be true when present");
      for (const k of ["eitherSide", "needsDependency"]) if (k in o && ((c.strArr(o[k], `${p}/${k}`) ?? []).length === 0 || (o[k] as unknown[]).some((x) => x === ""))) c.add(`${p}/${k}`, "must list at least one non-empty package name");
      if ("pairs" in o) {
        const names = Array.isArray(o["needsDependency"]) ? (o["needsDependency"] as unknown[]) : [];
        const list = c.arr(o["pairs"], `${p}/pairs`) ?? [];
        if (list.length === 0) c.add(`${p}/pairs`, "must list at least one row, beside needsDependency");
        list.forEach((raw, i) => {
          const q = `${p}/pairs/${i}`;
          const x = c.obj(raw, q);
          if (x === null) return;
          c.keys(x, q, ["dependency", "sdkVersions", "versions", "status", "evidence", "notes"]);
          if (!names.includes(x["dependency"])) c.add(`${q}/dependency`, "must be a name of needsDependency");
          c.range(x["sdkVersions"], `${q}/sdkVersions`);
          c.range(x["versions"], `${q}/versions`);
          c.status(x, q);
        });
      }
      if ("concerns" in o) {
        const cs = c.strArr(o["concerns"], `${p}/concerns`) ?? [];
        if (cs.length === 0) c.add(`${p}/concerns`, "must not be empty");
        cs.forEach((x, i) => {
          if (!CONCERN_SET.has(x)) c.add(`${p}/concerns/${i}`, `unknown concern ${x}`);
        });
      }
      if ("role" in o && o["role"] !== "init" && o["role"] !== "later" && o["role"] !== "integration") c.add(`${p}/role`, "must be init, later or integration");
      for (const k of ["files", "unlessFiles", "unlessConfigKeys", "whenConfigKeys", "onlyConfigKeys"]) if (k in o) c.strArr(o[k], `${p}/${k}`);
      if ("integrationsAt" in o && (c.strArr(o["integrationsAt"], `${p}/integrationsAt`) ?? []).length === 0) c.add(`${p}/integrationsAt`, "must be a non-empty property path");
      if ("governs" in o) {
        const g = c.obj(o["governs"], `${p}/governs`);
        if (g !== null) {
          c.keys(g, `${p}/governs`, ["vendor", "shapes", "off"]);
          if ("vendor" in g) c.str(g["vendor"], `${p}/governs/vendor`, { nonEmpty: true });
          if ((c.strArr(g["shapes"], `${p}/governs/shapes`) ?? []).length === 0) c.add(`${p}/governs/shapes`, "must not be empty");
          if ("off" in g) {
            const off = c.obj(g["off"], `${p}/governs/off`);
            if (off !== null) {
              c.keys(off, `${p}/governs/off`, ["property", "value"]);
              if ((c.strArr(off["property"], `${p}/governs/off/property`) ?? []).length === 0) c.add(`${p}/governs/off/property`, "must not be empty");
              if (!["string", "number", "boolean"].includes(typeof off["value"]) && off["value"] !== null) c.add(`${p}/governs/off/value`, "must be a literal");
            }
          }
        }
      }
      if ("addedByInit" in o && (o["addedByInit"] !== true || o["role"] !== "integration")) c.add(`${p}/addedByInit`, "must be true, on a role integration shape");
      if (paths("exportPaths") + paths("globalPaths") === 0) c.add(p, "needs at least one export or global path");
      idx("configArgIndex");
      idx("keyArgIndex");
      return;
    case "jsx":
      c.keys(o, p, ["kind", "exportNames", "configProp", "keyProp", "requiredProp", "configFromProps", "loadsScript"]);
      if ("configFromProps" in o && o["configFromProps"] !== true) c.add(`${p}/configFromProps`, "must be true when present");
      if ("loadsScript" in o) {
        const ls = c.obj(o["loadsScript"], `${p}/loadsScript`);
        if (ls) {
          c.keys(ls, `${p}/loadsScript`, ["url", "evidence"]);
          if (typeof ls["url"] !== "string" || !/^https:\/\/[^\s/]+\/\S*$/.test(ls["url"])) c.add(`${p}/loadsScript/url`, "must be an https URL");
          if (!Array.isArray(ls["evidence"]) || ls["evidence"].length === 0) c.add(`${p}/loadsScript/evidence`, "must hold the evidence that the component loads this script");
        }
      }
      if ("requiredProp" in o && !(o["requiredProp"] === null || typeof o["requiredProp"] === "string")) c.add(`${p}/requiredProp`, "must be a string or null");
      if ((c.strArr(o["exportNames"], `${p}/exportNames`) ?? []).length === 0) c.add(`${p}/exportNames`, "must not be empty");
      for (const k of ["configProp", "keyProp"]) if (!(o[k] === null || typeof o[k] === "string")) c.add(`${p}/${k}`, "must be a string or null");
      return;
    case "script-src":
      c.keys(o, p, ["kind", "urlPatterns", "delivery", "concerns", "attributes", "unlessConfigKeys"]);
      shapeConcerns(c, o, p);
      if ("unlessConfigKeys" in o) {
        const keys = c.strArr(o["unlessConfigKeys"], `${p}/unlessConfigKeys`) ?? [];
        if (keys.length === 0 || keys.some((k) => !/^[a-z0-9-]+$/.test(k) || k.startsWith("data-"))) c.add(`${p}/unlessConfigKeys`, "must list at least one setting, named without data-");
        if (!("attributes" in o)) c.add(`${p}/unlessConfigKeys`, "only a shape known by its attributes reads settings from the element");
      }
      if ("attributes" in o && ((c.strArr(o["attributes"], `${p}/attributes`) ?? []).length === 0 || (o["attributes"] as unknown[]).some((a) => typeof a !== "string" || !/^data-[a-z0-9-]+$/.test(a)))) c.add(`${p}/attributes`, "must list at least one data-* attribute name");
      if ("delivery" in o && !["cdn-versioned", "cdn-latest", "loader-script"].includes(o["delivery"] as string)) c.add(`${p}/delivery`, "must be cdn-versioned, cdn-latest or loader-script");
      if ((c.strArr(o["urlPatterns"], `${p}/urlPatterns`) ?? []).length === 0) c.add(`${p}/urlPatterns`, "must not be empty");
      return;
    case "assign":
      c.keys(o, p, ["kind", "globalPaths", "concerns", "recorderOnlyWithConfigKeys"]);
      shapeConcerns(c, o, p);
      recorderKeys(c, o, p);
      if (paths("globalPaths") === 0) c.add(`${p}/globalPaths`, "must not be empty");
      return;
    case "snippet":
      c.keys(o, p, ["kind", "needles", "concerns"]);
      shapeConcerns(c, o, p);
      if ((c.strArr(o["needles"], `${p}/needles`) ?? []).length === 0) c.add(`${p}/needles`, "must not be empty");
      return;
    case "preload":
      c.keys(o, p, ["kind", "modules", "flags", "since"]);
      if ((c.strArr(o["modules"], `${p}/modules`) ?? []).length === 0) c.add(`${p}/modules`, "must not be empty");
      {
        const flags = c.strArr(o["flags"], `${p}/flags`) ?? [];
        if (flags.length === 0 || flags.some((f) => f !== "import" && f !== "require")) c.add(`${p}/flags`, "must list import and/or require");
      }
      if (!(o["since"] === null || (typeof o["since"] === "string" && /^\d+\.\d+\.\d+$/.test(o["since"])))) c.add(`${p}/since`, "must be a version or null");
      return;
    default:
      c.add(`${p}/kind`, "must be call, new, jsx, script-src, assign, snippet or preload");
  }
}

/** A script-src, assign or snippet shape may list its only concerns, as a call shape does (a delivery whose config the scan does not read). */
function shapeConcerns(c: Checker, o: Record<string, unknown>, p: string): void {
  if (!("concerns" in o)) return;
  const cs = c.strArr(o["concerns"], `${p}/concerns`) ?? [];
  cs.forEach((x, i) => {
    if (!CONCERN_SET.has(x)) c.add(`${p}/concerns/${i}`, `unknown concern ${x}`);
  });
}

/** The config keys without which a shape loads no recorder (non-empty strings, at least one). */
function recorderKeys(c: Checker, o: Record<string, unknown>, p: string): void {
  if (!("recorderOnlyWithConfigKeys" in o)) return;
  const ks = c.strArr(o["recorderOnlyWithConfigKeys"], `${p}/recorderOnlyWithConfigKeys`) ?? [];
  if (ks.length === 0 || ks.some((k) => k === "")) c.add(`${p}/recorderOnlyWithConfigKeys`, "must list at least one non-empty key");
}

function checkFileCondition(c: Checker, v: unknown, p: string): void {
  const o = c.obj(v, p);
  if (!o) return;
  const present = () => {
    if (typeof o["present"] !== "boolean") c.add(`${p}/present`, "must be true or false");
  };
  switch (o["kind"]) {
    case "package":
      c.keys(o, p, ["kind", "name", "range"]);
      c.str(o["name"], `${p}/name`, { nonEmpty: true });
      if (typeof o["range"] !== "string" || !isKbRange(o["range"])) c.add(`${p}/range`, "must be a range in the knowledge-base grammar");
      return;
    case "file-mentions":
      c.keys(o, p, ["kind", "files", "text", "present"]);
      if ((c.strArr(o["files"], `${p}/files`) ?? []).length === 0) c.add(`${p}/files`, "must not be empty");
      c.str(o["text"], `${p}/text`, { nonEmpty: true });
      present();
      return;
    case "script-arg":
      c.keys(o, p, ["kind", "script", "command", "arg", "present"]);
      c.str(o["script"], `${p}/script`, { nonEmpty: true });
      if ("command" in o) c.str(o["command"], `${p}/command`, { nonEmpty: true });
      c.str(o["arg"], `${p}/arg`, { nonEmpty: true });
      present();
      return;
    case "any":
      c.keys(o, p, ["kind", "of"]);
      (c.arr(o["of"], `${p}/of`) ?? []).forEach((g, i) => (c.arr(g, `${p}/of/${i}`) ?? []).forEach((x, j) => checkFileCondition(c, x, `${p}/of/${i}/${j}`)));
      return;
    default:
      c.add(`${p}/kind`, "must be package, file-mentions, script-arg or any");
  }
}

function checkLocator(c: Checker, v: unknown, p: string, shapeIds: Set<string>): void {
  const o = c.obj(v, p);
  if (!o) return;
  const prop = (allowEmpty: boolean) => {
    const s = c.strArr(o["property"], `${p}/property`);
    if (s && s.length === 0 && !allowEmpty) c.add(`${p}/property`, "must not be empty");
  };
  switch (o["in"]) {
    case "init-config":
      c.keys(o, p, ["in", "shapeId", "property", "firstOf", "orElse"]);
      if ("orElse" in o) {
        const alts = o["orElse"];
        if (!Array.isArray(alts) || alts.length === 0) c.add(`${p}/orElse`, "must be a non-empty list of { path, since? }");
        else
          alts.forEach((a, i) => {
            const q = `${p}/orElse/${i}`;
            const e = c.obj(a, q);
            if (!e) return;
            c.keys(e, q, ["path", "since"]);
            const path = e["path"];
            if (!Array.isArray(path) || path.length === 0 || path.some((x: unknown) => typeof x !== "string" || x === "")) c.add(`${q}/path`, "must be a non-empty list of property names");
            if ("since" in e && !(typeof e["since"] === "string" && /^\d+\.\d+\.\d+$/.test(e["since"]))) c.add(`${q}/since`, "must be a version");
          });
      }
      if (typeof o["shapeId"] !== "string" || !shapeIds.has(o["shapeId"])) c.add(`${p}/shapeId`, "must name an init shape of this vendor");
      prop(false);
      if ("firstOf" in o) {
        const alts = o["firstOf"];
        if (!Array.isArray(alts) || alts.length === 0) c.add(`${p}/firstOf`, "must be a non-empty list of { key, since? }");
        else
          alts.forEach((a, i) => {
            const q = `${p}/firstOf/${i}`;
            const e = c.obj(a, q);
            if (!e) return;
            c.keys(e, q, ["key", "since"]);
            c.str(e["key"], `${q}/key`, { nonEmpty: true });
            if ("since" in e && !(typeof e["since"] === "string" && /^\d+\.\d+\.\d+$/.test(e["since"]))) c.add(`${q}/since`, "must be a version");
          });
      }
      return;
    case "later-call":
      c.keys(o, p, ["in", "method", "argIndex", "property", "onShapes", "value", "wholeRun", "before", "forKey"]);
      for (const field of ["wholeRun", "before", "forKey"] as const) {
        if (!(field in o)) continue;
        const w = c.obj(o[field], `${p}/${field}`);
        if (w) {
          c.keys(w, `${p}/${field}`, field === "forKey" ? ["argIndex", "evidence"] : ["evidence"]);
          if (field === "forKey" && !(Number.isInteger(w["argIndex"]) && (w["argIndex"] as number) >= 0)) c.add(`${p}/forKey/argIndex`, "must be an argument index");
          const ev = c.arr(w["evidence"], `${p}/${field}/evidence`) ?? [];
          if (ev.length === 0) c.add(`${p}/${field}/evidence`, "must not be empty: the field decides only with evidence");
          ev.forEach((e, i) => c.evidence(e, `${p}/${field}/evidence/${i}`));
        }
      }
      if ("value" in o && (o["value"] !== true || !Array.isArray(o["property"]) || (o["property"] as unknown[]).length !== 0 || o["argIndex"] === null)) c.add(`${p}/value`, "must be true, with an argument index and an empty property");
      c.str(o["method"], `${p}/method`, { nonEmpty: true });
      if ("onShapes" in o) {
        const on = o["onShapes"];
        if (!Array.isArray(on) || on.length === 0 || on.some((id) => typeof id !== "string" || !shapeIds.has(id))) c.add(`${p}/onShapes`, "must be a non-empty list of init shapes of this vendor");
      }
      if (!(o["argIndex"] === null || (Number.isInteger(o["argIndex"]) && (o["argIndex"] as number) >= 0))) c.add(`${p}/argIndex`, "must be an index or null (the call itself)");
      prop(true);
      return;
    case "integration":
      c.keys(o, p, ["in", "exportName", "property"]);
      c.str(o["exportName"], `${p}/exportName`, { nonEmpty: true });
      prop(true);
      return;
    case "marker":
      c.keys(o, p, ["in", "marker"]);
      c.str(o["marker"], `${p}/marker`, { nonEmpty: true });
      return;
    default:
      c.add(`${p}/in`, "must be init-config, later-call, integration or marker");
  }
}

/**
 * Build history and research process, which no string the tool can print may hold (`kb show`,
 * `explain`, a scan's report in any format, `--verbose` included): how a row came to be (the research
 * draft or the vendor survey it came from, a row added, split or moved), a research tool's summary, an
 * open point written as a pointer instead of what is not verified, a row number, a research agent or
 * round id or an unshipped rule id used as a pointer, a lower-case milestone label, the research named
 * as a source, and a raw evidence record pasted into prose. A printed string states the settled fact,
 * and an open point reads "not verified: <what>". Rule ids such as SR-001 are not pointers. Read by
 * the knowledge-base check below (the import and the export of the public tree) and by
 * test/language/build-history.test.ts, which also reads the strings of the source. Literal words are
 * split by a character class so that this file does not match them itself.
 */
export const BUILD_HISTORY_PATTERNS: readonly { re: RegExp; what: string }[] = [
  { re: /\bthe [d]rafts?\b|\b[d]raft's\b/i, what: "the research draft" },
  { re: /\bthe [s]urvey(?:'s)?\b|\b[s]urvey said\b/i, what: "the vendor survey" },
  { re: /(?:^|[.;:!?]\s+|\(\s*)[A]dded\b(?!\s+(?:in\s+)?v?\d)/, what: "how a row was added (a version a feature was added in is a fact)" },
  { re: /\b[S]plit from\b/i, what: "how a row was split" },
  { re: /\([o]pen questions?\)|\b[o]pen questions? \d/i, what: "an open question as a pointer" },
  { re: /\b[f]etch summary\b|\bWeb[F]etch\b/i, what: "a research tool's summary" },
  { re: /\b[R]ow \d+\b/i, what: "a row number" },
  { re: /\([KR]\d{1,2}[),:;]|\b[KR]\d{1,2} (?:section|open question|question|correction)\b/, what: "a research agent or round id" },
  { re: /\b[O]W-\d{3}\b/, what: "a rule id that no shipped rule has" },
  { re: /(?<![\w$#.@/-])m[0-5][a-z]\d?[a-z]?(?=[:)])/, what: "a milestone label" },
  { re: /\bnot [r]esearched\b|\bthis [r]esearch\b/i, what: "the research named as a source" },
  { re: /\{\s*"kind"\s*:\s*"(?:tarball|doc|cdn)"/, what: "a raw evidence record" },
];

/** The build-history patterns `text` matches. */
export function buildHistoryMatches(text: string): { what: string; match: string }[] {
  const out: { what: string; match: string }[] = [];
  for (const { re, what } of BUILD_HISTORY_PATTERNS) {
    const m = re.exec(text);
    if (m) out.push({ what, match: m[0].trim() });
  }
  return out;
}

/**
 * Knowledge-base fields the tool never prints: the vendor's own notes, the notes of key rows, init
 * shapes, data calls, scrubbing hooks and regions, and an init shape's shape text (the scan reads
 * them; `kb show`, `explain` and a report do not). Every other string is treated as printed, so a
 * field the output starts to print is checked without a change here. Evidence records are the
 * vendor's own words and are read by kb:verify, not here.
 */
const NOT_PRINTED = /^\/(?:notes|(?:keys|initShapes|dataCalls|scrubbingHooks|regions)\/\d+\/notes|initShapes\/\d+\/shape|scrubbingHooks\/\d+\/effect)$|\/evidence(?:\/|$)/;

/** Whether a knowledge-base string at `pointer` can be printed by `kb show`, `explain` or a scan. */
export function isPrintedKbPointer(pointer: string): boolean {
  return !NOT_PRINTED.test(pointer);
}

/**
 * Strings that must never reach the shipped knowledge base: a path into a private workspace (a home
 * folder, an `eval/` record folder, a temporary or scratch folder), the open questions, and build
 * history in a string the tool can print (BUILD_HISTORY_PATTERNS). The names of the private records
 * themselves are in the private terms list, which the export of the public tree and the private-terms
 * test read; this public file does not name them.
 */
export function publicContentIssues(json: unknown): KbValidationIssue[] {
  const vendor = vendorName(json);
  const out: KbValidationIssue[] = [];
  const bad = [/(^|[\s"'`(])\/home\//, /(^|[\s"'`(])eval\//, /\/tmp\//, /scratchpad/i];
  const walk = (v: unknown, p: string) => {
    if (typeof v === "string") {
      for (const re of bad) if (re.test(v)) out.push({ vendor, pointer: p, message: `contains a private reference (${re.source})` });
      if (isPrintedKbPointer(p)) for (const m of buildHistoryMatches(v)) out.push({ vendor, pointer: p, message: `printed text holds build history, ${m.what} ("${m.match}"): state the settled fact, or "not verified: <what>"` });
    } else if (Array.isArray(v)) {
      v.forEach((x, i) => walk(x, `${p}/${i}`));
    } else if (v && typeof v === "object") {
      for (const [k, x] of Object.entries(v)) {
        if (k === "openQuestions") out.push({ vendor, pointer: `${p}/${esc(k)}`, message: "open questions stay out of the shipped form" });
        walk(x, `${p}/${esc(k)}`);
      }
    }
  };
  walk(json, "");
  return out.sort(byPointer);
}
