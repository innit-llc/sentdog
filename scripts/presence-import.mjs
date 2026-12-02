// The presence list: every product the release lists that has no judged knowledge-base file is
// shown as present, never judged. Called by scripts/kb-import.mjs; development only, never bundled.
//
// Reads the research drafts that the judged import did not take, and the vendor survey table, as
// bytes, and derives mechanically what shows that a tree depends on or loads a product: package
// names, import paths, script URLs and global call names. Nothing is retyped: the hand-written
// overlay (kb/presence/overlay.json) gives only the display names, which survey rows belong to a
// product, items dropped with a reason, and items moved with a reason to another product (a draft
// that lists a different product's package: the item still comes from the draft, only its owner
// changes; a product can be made of moved items alone). The result, kb/presence/list.json, is read by
// src/presence/presence.ts and never by a rule, so a presence entry can never produce a finding.
//
// Derivation, per product:
// - packages: draft packages[].name that are npm names, and the package of every import path an
//   init shape names (initShapes[].importFrom) when that package is listed; an import path whose
//   package is not listed is kept only when a listed package's text names it (`firebase/analytics`).
// - scripts: URLs in importFrom and, for shapes that load no package (snippets, CDN scripts), in the
//   shape text; written as globs (`<placeholder>` and `{placeholder}` become `*`, the scheme, query
//   and fragment are dropped). A URL marked unverified is not used. Survey markers that are hosts or
//   paths are substrings of the URL (`*marker*`).
// - calls: for shapes that load no package, the global call at the start of each statement of the
//   shape text (`fbq('init', ...)`, `drift.load(...)`, `window.fcWidget.init(...)`), with its first
//   string argument; `window.<name>` in importFrom; survey markers written as a call. A one-part
//   call name shorter than five characters is kept only with its first argument.
// - exports: for an init shape whose import paths all belong to a judged vendor or to two products,
//   the names it uses from them (`Sentry.openAIIntegration`, `<GoogleAnalytics>`), except the names
//   of a judged vendor's own initialisation.
// An item that a judged knowledge-base file lists is dropped (the judged vendor shows it), and an
// item two products claim is dropped from both (it cannot tell them apart); both are reported.
//
// A knowledge-base file counts as judged only when one of its init shapes has a machine match (the
// scan can find that initialisation). A bundled file with none is a product the scan cannot judge
// in this version: it is listed as present, derived from its own imported file the same way as from a draft, so
// it is never silent.
//
// A judged vendor that the overlay still names keeps an entry for the forms its judged file does not
// read (`recognisedBy`): a package, import path, script URL or global call of its draft or survey rows
// that no init shape with a machine form reads (a server package, a loader snippet, a plug-in), so a
// project that uses only those still shows the product. A setup of an unread draft shape that comes
// from a package the judged file reads (`new X(...)`, `<X>`) is kept by the name it uses (an export
// item); a plain call on such a package (`identify`, `set`) is a call on the judged setup, never a form.
// Only what an init shape with a machine form reads is dropped: the package of a call, `new` or JSX
// shape's import path, a script URL a script-src pattern covers.
//
// Only a vendor's own forms: a package item is one the vendor's own draft lists (an import path of a
// shape whose package the draft does not list is another product's, `openai` beside a proxy), and a
// judged vendor never keeps a package another product's file or draft lists (`posthog-node` beside the
// PostHog AI wrappers).
//
// The judged setup's own forms (`judgedSetupForms`): for a judged vendor the overlay names, the loader
// URL of a shape its judged file reads (or whose setup call it reads), any call on a global a read shape
// sets up (`fbq`, `ttq`, `uetq`: a global path of a call or `new` shape, a data call's global, a call in
// a read snippet; a global two judged vendors set up tells neither), and the items the overlay's
// `ofJudgedSetup` names with a reason. They are the judged setup itself and the calls made on it: the
// scan shows them as "used; no setup call found" when it finds no setup call of the vendor (a tag
// manager that loads the snippet), and never as "also used, not judged", except a loader seen in a file
// with no setup of the vendor (src/pipeline.ts).

const NPM = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*(?:\/[A-Za-z0-9._~-]+)*$/;
const IDENT = /^[A-Za-z_$][\w$]*$/;
const GENERIC = new Set(["fetch", "require", "import", "console", "document", "navigator", "location", "Object", "Array", "JSON", "Promise", "Math", "setTimeout", "setInterval", "export", "module", "app", "this", "new", "function", "return", "push", "init", "start", "load"]);
const MIN_PLACEHOLDER_HOST_LITERAL = 12;
/** A host at the start of a text: two labels at least, the last a top-level domain (not a file extension). */
const HOST_START = /^[a-z0-9-]+(\.[a-z0-9-]+)*\.(?!(?:js|mjs|cjs|ts|json|html|css|md)(?:\/|$))[a-z]{2,}(\/|$)/;

const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const packageOf = (spec) => (spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0]);

/** A URL token as a glob over "host/path" (no scheme, query or fragment), or null with the reason. */
export function urlGlob(token) {
  let t = token.trim().replace(/\.\.\./g, "<more>");
  t = t.replace(/^[a-z]+:/i, "").replace(/^\/\//, "");
  t = t.replace(/[?#].*$/, "");
  t = t.replace(/<[^>]*>|\{[^}]*\}/g, "*");
  const slash = t.indexOf("/");
  const host = slash < 0 ? t : t.slice(0, slash);
  let path = slash < 0 ? "/*" : t.slice(slash);
  if (path.endsWith("/")) path += "*";
  if (host.includes("*")) {
    if (host !== "*") return { glob: null, why: "a host with a placeholder inside it" };
    if (path.replace(/\*/g, "").length < MIN_PLACEHOLDER_HOST_LITERAL) return { glob: null, why: "any host and a path too short to tell" };
    return { glob: `*${path}`, why: null };
  }
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/i.test(host)) return { glob: null, why: "not a host" };
  return { glob: `${host.toLowerCase()}${path}`, why: null };
}

const URL_IN_TEXT = /(?:https?:)?\/\/(?:[A-Za-z0-9.-]|<[^>]*>|\{[^}]*\})+(?:\/(?:[^\s'"`(),;<>{}|]|<[^>]*>|\{[^}]*\})*|\.\.\.)?/g;

/** URL tokens in a text: scheme or "//" forms anywhere; with `bare`, also a text that starts with a lower-case host[/path]. */
function urlTokens(text, bare = false) {
  const out = [...text.matchAll(URL_IN_TEXT)].map((m) => m[0]);
  const first = text.trim().split(/\s+/)[0] ?? "";
  if (bare && out.length === 0 && HOST_START.test(first) && !/\s/.test(first)) out.push(first);
  return out;
}

/** A call item: the first string argument is kept for a one-part name only, and never a placeholder or a made-up value. */
function callItem(path, firstArg) {
  const arg = path.length === 1 && firstArg !== undefined && /^[A-Za-z_$][\w$]*$/.test(firstArg) ? firstArg : null;
  return { path, firstArg: arg };
}

/** The global calls at the start of each statement of a shape text. */
function statementCalls(text) {
  const out = [];
  for (const piece of text.split(/;|\s\|\s|\s\/\s|\sor\s/)) {
    const m = /^\s*(?:(?:window|globalThis|self)\.)?([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)\s*\(\s*(?:(['"])([^'"]*)\2)?/.exec(piece);
    // A one-letter first part is a minified snippet's own variable (f.parentNode.insertBefore), never a product's global.
    // A one-part call with no first argument to tell it apart (`reset(...)` after a "|") is not a global of the product.
    if (!m || m[1].split(".")[0].length <= 1) continue;
    const path = m[1].split(".");
    if (path.length === 1 && m[3] === undefined) continue;
    out.push(callItem(path, m[3]));
    // First-argument alternatives written `('set'|'consent'|'track', ...)` are one call each.
    if (m[3] === undefined) continue;
    const alt = /\s*\|\s*(['"])([^'"]*)\1/y;
    alt.lastIndex = m[0].length;
    for (let a = alt.exec(piece); a !== null; a = alt.exec(piece)) out.push(callItem(path, a[2]));
  }
  return out;
}

/** The names a package shape uses: a JSX element name, else the last part of each callee alternative. */
function exportNames(text) {
  const jsx = /^\s*<([A-Z][\w$]*)/.exec(text);
  if (jsx) return [jsx[1]];
  const head = text.split("(")[0] ?? "";
  return head
    .split("|")
    .map((alt) => alt.trim().replace(/^new\s+/, "").split(".").pop() ?? "")
    .filter((n) => IDENT.test(n));
}

/** The names a setup of a package shape uses: a JSX element, or the class of a `new` alternative (never a plain call). */
function setupNames(text) {
  const jsx = /^\s*<([A-Z][\w$]*)/.exec(text);
  if (jsx) return [jsx[1]];
  const head = text.split("(")[0] ?? "";
  return head
    .split("|")
    .map((alt) => alt.trim())
    .filter((alt) => /^new\s+/.test(alt))
    .map((alt) => alt.replace(/^new\s+/, "").split(".").pop() ?? "")
    .filter((n) => IDENT.test(n));
}

/**
 * The global roots a judged file's read shapes set up and code calls: a call or `new` shape's global
 * paths (not a shape matched beside another vendor's call, whose global is that vendor's), and a data
 * call's global where such a global shape is matched. An assigned config object (`NREUM.init = {...}`)
 * is not called.
 */
export function readGlobals(judgedFile) {
  const out = new Set();
  for (const s of judgedFile.initShapes) {
    const m = s.match;
    if (!m || m.alongside === true) continue;
    if ((m.kind === "call" || m.kind === "new") && m.globalPaths) for (const g of m.globalPaths) if (g.length > 0) out.add(g[0]);
  }
  // A data call's global (a queue the tag's snippet defines) is read as the tag's own only when the
  // file matches a set-up call on a global: a queue whose tag is not judged as an init (only some of
  // its commands are read) stays a presence form, so the tag is still shown.
  const tagJudged = out.size > 0;
  for (const d of judgedFile.dataCalls ?? []) if (tagJudged && d.global && d.global.length > 0) out.add(d.global[0]);
  return out;
}

/** A global this short is also another library's name: a call on it is the vendor's only in its own call shapes. */
export const SHORT_GLOBAL = 2;

/** The one-name globals a judged file's commands, data calls and globalApi rows name. */
export function namedGlobals(judgedFile) {
  const out = new Set();
  for (const c of judgedFile.commands ?? []) if (!c.queue && c.global?.length === 1) out.add(c.global[0]);
  for (const d of judgedFile.dataCalls ?? []) if (d.global?.length === 1) out.add(d.global[0]);
  for (const a of judgedFile.globalApi ?? []) if (a.global?.length === 1 && a.status !== "unverified") out.add(a.global[0]);
  return out;
}

/**
 * The vendor's own call shapes on a global (presence call items, sorted): the global called with a
 * command word its file lists first (`FS('setIdentity', ...)`: a command or a globalApi command), a
 * method its data calls or globalApi rows name (`FS.identify(...)`), and the path of an init shape on
 * it (`hj.init`). A data call whose method is a command word of the global is that command's. A
 * command word written after the project's own values (`ym(counterId, 'reachGoal')`: a command's `at`,
 * a globalApi row's `commandAt`) is matched at its own index, and an init shape's path made of the
 * global and such a word (`ym.init` for `ym(counterId, 'init')`) is that command's form, not a method.
 */
export function ownCallShapes(judgedFile, root) {
  const out = new Map();
  const put = (path, firstArg, at = 0) => {
    const value = at > 0 ? { path, firstArg, at } : { path, firstArg };
    out.set(JSON.stringify(value), value);
  };
  const words = new Set();
  const laterWords = new Set();
  for (const c of judgedFile.commands ?? []) {
    if (c.queue || c.global?.length !== 1 || c.global[0] !== root || typeof c.args?.[0] !== "string") continue;
    words.add(c.args[0]);
    if ((c.at ?? 0) > 0) laterWords.add(c.args[0]);
    put([root], c.args[0], c.at ?? 0);
  }
  for (const a of judgedFile.globalApi ?? []) {
    if (a.status === "unverified" || a.global?.length !== 1 || a.global[0] !== root) continue;
    for (const w of a.commands ?? []) {
      words.add(w);
      if ((a.commandAt ?? 0) > 0) laterWords.add(w);
      put([root], w, a.commandAt ?? 0);
    }
    for (const m of a.methods ?? []) put([root, m], null);
  }
  for (const d of judgedFile.dataCalls ?? []) {
    if (d.global?.length !== 1 || d.global[0] !== root || words.has(d.method)) continue;
    put([root, ...d.method.split(".")], null);
  }
  for (const s of judgedFile.initShapes) {
    const m = s.match;
    if (!m || m.alongside === true || (m.kind !== "call" && m.kind !== "new")) continue;
    for (const g of m.globalPaths ?? []) if (g.length > 1 && g[0] === root && !(g.length === 2 && laterWords.has(g[1]))) put([...g], null);
  }
  return [...out.values()].sort((a, b) => cmp(JSON.stringify(a), JSON.stringify(b)));
}

/** A survey marker as an item, or null with the reason. */
export function surveyItem(marker) {
  const m = marker.trim();
  const from = /^from\s+(['"])([^'"]+)\1$/.exec(m);
  if (from) return NPM.test(from[2]) ? { kind: "import", value: from[2] } : null;
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/.test(m) || m.includes("/") || /\.js$/.test(m)) return { kind: "script", value: `*${m.toLowerCase()}*` };
  const call = /^([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)(?:\s*\(\s*(?:(['"])([^'"]*)\2)?.*)?$/.exec(m);
  if (call && (m.includes("(") || call[1].includes("."))) return { kind: "call", value: callItem(call[1].split("."), call[3]) };
  return null;
}

function parseSurvey(text) {
  const rows = new Map();
  let header = null;
  for (const line of text.split("\n")) {
    if (line.startsWith("#") || line.trim() === "") continue;
    const cols = line.split("\t");
    if (header === null) {
      header = cols;
      continue;
    }
    const row = Object.fromEntries(header.map((h, i) => [h, cols[i] ?? ""]));
    rows.set(row.id, row);
  }
  return rows;
}

/** A knowledge-base file the scan can judge: one of its init shapes has a machine match. */
export const isJudgedFile = (v) => v.initShapes.some((s) => s.match !== undefined && s.match !== null);

const itemKey = (kind, value) => `${kind}\0${JSON.stringify(value)}`;
const describe = (kind, value) => (kind === "call" ? `call ${value.path.join(".")}${value.firstArg === null ? "" : value.at ? `(..., '${value.firstArg}')` : `('${value.firstArg}')`}` : kind === "export" ? `export ${value.name} of ${value.specs.join(", ")}` : `${kind} ${value}`);

/** A glob over "host/path" as a regular expression (`*` is any run), as src/presence/presence.ts reads it. */
function globRegExp(glob) {
  return new RegExp(`^${glob.split("*").map((p) => p.replace(/[.+?^${}()|[\]\\/]/g, "\\$&")).join(".*")}$`, "i");
}

/** Two script globs that name the same URL: either one's pattern matches the other's text. */
const sameUrl = (a, b) => globRegExp(a).test(b) || globRegExp(b).test(a);

/**
 * What a judged knowledge-base file reads, as a test on presence items: only init shapes with a
 * machine form count. A package (or import path) is read when a call, `new` or JSX shape imports from
 * it; a script glob when a script-src pattern that needs no attribute matches the glob's own text
 * (each `*` of the glob then falls inside a `*` of the pattern, so the pattern covers every URL the
 * glob does; a shape known by an attribute reads no URL alone); a call when a
 * call or `new` shape names its global path, or when it is the push of a queue its commands read.
 */
export function recognisedBy(judgedFile) {
  const packages = new Set();
  const imports = new Set();
  const scripts = [];
  const calls = new Set();
  for (const s of judgedFile.initShapes) {
    const m = s.match;
    if (!m) continue;
    if (m.kind === "call" || m.kind === "new" || m.kind === "jsx") {
      for (const x of s.importFrom) {
        if (!NPM.test(x)) continue;
        imports.add(x);
        packages.add(packageOf(x));
      }
    }
    if ((m.kind === "call" || m.kind === "new") && m.globalPaths) for (const g of m.globalPaths) if (g.length > 0) calls.add(g.join("."));
    // A script-src shape known by an attribute it must carry reads no URL by itself: a URL form stays listed.
    if (m.kind === "script-src" && m.attributes === undefined) for (const u of m.urlPatterns) scripts.push(globRegExp(u.replace(/^[a-z]+:/i, "").replace(/^\/\//, "").replace(/[?#].*$/, "")));
  }
  // A queue the judged command reader reads (`_mfq.push([...])`, `LOQ.push([...])`, `__insp.push([...])`):
  // its push is a call on the judged setup, never another way of using the product (CK9a R1).
  for (const c of judgedFile.commands ?? []) if (c.queue?.path?.length > 0) calls.add([...c.queue.path, "push"].join("."));
  // A data call made only through named packages reads those packages (a React Native SDK started natively).
  for (const d of judgedFile.dataCalls ?? []) {
    for (const x of d.packages ?? []) {
      if (!NPM.test(x)) continue;
      imports.add(x);
      packages.add(packageOf(x));
    }
  }
  return {
    package: (name) => packages.has(packageOf(name)),
    import: (spec) => imports.has(spec),
    script: (glob) => scripts.some((re) => re.test(glob)),
    // A one-part global called with a command (`fbq('init', ...)`) is the global path [fbq, init].
    call: (value) => calls.has(value.path.join(".")) || (value.firstArg !== null && calls.has([...value.path, value.firstArg].join("."))),
  };
}

/**
 * Builds the presence list.
 * drafts: [{ file, bytes }] not taken by the judged import; judgedDrafts: the drafts it took (a judged
 * vendor the overlay names keeps the forms its judged file does not read); judged: the judged vendor
 * files (parsed); surveyBytes: the survey table; overlay: kb/presence/overlay.json (parsed).
 */
export function buildPresence({ drafts, judgedDrafts = [], judged: bundled, surveyBytes, overlay }) {
  const decode = (b) => new TextDecoder("utf-8", { fatal: true }).decode(b);
  const survey = parseSurvey(decode(surveyBytes));
  const judged = bundled.filter(isJudgedFile);
  const unjudged = bundled.filter((v) => !isJudgedFile(v));
  const judgedIds = new Set(judged.map((v) => v.vendor));
  const judgedFiles = new Map(judged.map((v) => [v.vendor, v]));
  const products = overlay.products ?? {};
  /** Judged vendors that keep an entry for what their judged file does not read: the overlay names them. */
  const reads = new Map(judged.filter((v) => products[v.vendor]).map((v) => [v.vendor, recognisedBy(v)]));
  const allReads = judged.map((v) => recognisedBy(v));
  const readByJudged = (kind, value) => allReads.some((r) => r.package(value) || (kind === "import" && r.import(value)));
  const judgedNames = new Set();
  const judgedInitNames = new Set();
  for (const v of judged) {
    for (const p of v.packages) judgedNames.add(p.name);
    for (const s of v.initShapes) {
      for (const x of s.importFrom) judgedNames.add(x);
      const m = s.match;
      if (m && (m.kind === "call" || m.kind === "new")) for (const p of [...m.exportPaths, ...m.globalPaths]) if (p.length > 0) judgedInitNames.add(p[p.length - 1]);
    }
  }
  const isJudgedSpec = (spec) => judgedNames.has(spec) || judgedNames.has(packageOf(spec));
  /** Package -> the judged vendors whose file lists it (packages, or an init shape's import path). */
  const judgedOwners = new Map();
  for (const v of judged) {
    const own = new Set([...v.packages.map((p) => p.name), ...v.initShapes.flatMap((s) => s.importFrom)].filter((n) => NPM.test(n)).map(packageOf));
    for (const p of own) judgedOwners.set(p, new Set([...(judgedOwners.get(p) ?? []), v.vendor]));
  }
  const listedByOther = (vendor, spec) => [...(judgedOwners.get(packageOf(spec)) ?? [])].some((o) => o !== vendor);
  /** Per judged vendor the overlay names: the global roots its read shapes set up, its data call names, the URLs of its read shapes. */
  const setupOf = new Map([...reads.keys()].map((v) => [v, { globals: readGlobals(judgedFiles.get(v)), dataNames: new Set((judgedFiles.get(v).dataCalls ?? []).map((d) => d.method.split(".")[0])), urls: [] }]));
  for (const x of overlay.ofJudgedSetup ?? []) {
    if (!reads.has(x.vendor)) throw new Error(`presence: ofJudgedSetup names ${x.vendor}, which is not a judged vendor the overlay names`);
    if (typeof x.why !== "string" || x.why.trim() === "") throw new Error(`presence: ofJudgedSetup ${x.item} of ${x.vendor} gives no reason`);
  }
  const log = { dropped: [], moved: [], skipped: [], sources: {}, setup: [] };
  const entries = new Map(); // vendor -> { name, items: Map(key -> { kind, value, from, readShape }) }
  const add = (vendor, kind, value, from, readShape = false) => {
    const e = entries.get(vendor);
    const k = itemKey(kind, value);
    if (!e.items.has(k)) e.items.set(k, { kind, value, from, readShape });
    else if (readShape) e.items.get(k).readShape = true;
  };

  const parsed = (list) => list.map(({ file, bytes }) => ({ file, draft: JSON.parse(decode(bytes)), source: "draft" }));
  const sources = [
    ...parsed(drafts),
    // A draft the judged import took: only for a vendor the scan judges (an unjudged file is its own source).
    ...parsed(judgedDrafts).filter(({ draft }) => judgedIds.has(draft.vendor)),
    ...unjudged.map((v) => ({ file: `${v.vendor}.json`, draft: v, source: "knowledge base (no init shape the scan can find)" })),
  ];
  for (const { file, draft, source } of sources.sort((a, b) => cmp(a.file, b.file) || cmp(a.source, b.source))) {
    const vendor = draft.vendor;
    if (judgedIds.has(vendor) && !reads.has(vendor)) {
      log.skipped.push({ vendor, what: "the whole product", why: "a judged knowledge-base file exists" });
      continue;
    }
    if (file !== `${vendor}.json`) throw new Error(`presence: draft ${file} names vendor ${vendor}`);
    if (entries.has(vendor)) throw new Error(`presence: ${vendor} has both a draft and a knowledge-base file`);
    if (!products[vendor]) throw new Error(`presence: no overlay entry (display name) for ${vendor}`);
    entries.set(vendor, { name: products[vendor].name, items: new Map() });
    log.sources[vendor] = [source];
    // A judged vendor's own packages are its draft's and its judged file's (an overlay may add one).
    const listed = [...new Set([...draft.packages.map((p) => p.name), ...(reads.has(vendor) ? judgedFiles.get(vendor).packages.map((p) => p.name) : [])])];
    const pkgs = listed.filter((n) => NPM.test(n));
    for (const p of pkgs) add(vendor, "package", p, `/packages/@${p}`);
    draft.initShapes.forEach((s, i) => {
      const from = `/initShapes/${i}`;
      // A judged vendor's shape that its judged file reads gives no names: the judged reading shows it. A
      // shape whose own setup call the judged file reads (a CDN script followed by the global's init call)
      // is read too: its loader is the judged setup's.
      const readShape = reads.has(vendor) && (judgedFiles.get(vendor).initShapes.some((j) => j.id === s.id && j.match) || ((s.importFrom ?? []).every((x) => !NPM.test(x) || HOST_START.test(x)) && statementCalls(s.shape).some((c) => reads.get(vendor).call(c))));
      const specs = [];
      for (const raw of s.importFrom ?? []) {
        if (/unverified/i.test(raw)) {
          log.skipped.push({ vendor, what: raw, why: "marked unverified in the draft" });
          continue;
        }
        const win = /^window\.([A-Za-z_$][\w$]*)$/.exec(raw);
        if (win) {
          add(vendor, "call", { path: [win[1]], firstArg: null }, `${from}/importFrom`, readShape);
          if (readShape) setupOf.get(vendor).globals.add(win[1]);
          continue;
        }
        if (NPM.test(raw) && (pkgs.includes(packageOf(raw)) || isJudgedSpec(raw))) {
          specs.push(raw);
          continue;
        }
        if (NPM.test(raw) && !HOST_START.test(raw)) {
          if (raw.includes("/") && listed.some((t) => t !== raw && t.includes(raw))) specs.push(raw);
          else log.skipped.push({ vendor, what: raw, why: "an import path whose package the draft does not list" });
          continue;
        }
        const urls = urlTokens(raw, true);
        if (urls.length === 0) log.skipped.push({ vendor, what: raw, why: "neither a package, a URL nor a global" });
        for (const u of urls) {
          const g = urlGlob(u);
          if (g.glob) {
            add(vendor, "script", g.glob, `${from}/importFrom`, readShape);
            if (readShape) setupOf.get(vendor).urls.push(g.glob);
          } else log.skipped.push({ vendor, what: u, why: g.why });
        }
      }
      for (const spec of specs) {
        // Only the vendor's own packages: an import path whose package its draft does not list is another product's.
        if (pkgs.includes(packageOf(spec))) add(vendor, "package", packageOf(spec), `${from}/importFrom`);
        else if (!isJudgedSpec(spec)) add(vendor, "import", spec, `${from}/importFrom`);
        else if (reads.has(vendor) && (reads.get(vendor).package(spec) || reads.get(vendor).import(spec))) log.skipped.push({ vendor, what: spec, why: "its judged knowledge-base file reads it" });
        else log.skipped.push({ vendor, what: spec, why: "another product's package (the draft does not list it)" });
      }
      // The loader a read shape writes beside its package import (a snippet that a package also
      // installs: `__insp.push(['wid', ...])` and the CDN script it loads) is the judged setup's too (CK9a R1).
      if (specs.length > 0 && readShape) for (const u of urlTokens(s.shape)) if (urlGlob(u).glob) setupOf.get(vendor).urls.push(urlGlob(u).glob);
      if (specs.length === 0) {
        for (const u of urlTokens(s.shape)) {
          const g = urlGlob(u);
          if (g.glob) {
            add(vendor, "script", g.glob, `${from}/shape`, readShape);
            if (readShape) setupOf.get(vendor).urls.push(g.glob);
          } else log.skipped.push({ vendor, what: u, why: g.why });
        }
        for (const c of statementCalls(s.shape)) {
          add(vendor, "call", c, `${from}/shape`, readShape);
          if (readShape) setupOf.get(vendor).globals.add(c.path[0]);
        }
      } else if (!readShape) {
        // Names used from paths that cannot tell the product by themselves (judged, or shared; decided below).
        // A judged vendor keeps only a setup's name (`new X`, `<X>`): a plain call on its package is a call
        // on the judged setup, and a data call's name is read by the judged file.
        const all = exportNames(s.shape);
        const names = reads.has(vendor) ? setupNames(s.shape).filter((n) => !setupOf.get(vendor).dataNames.has(n)) : all;
        const dropped = reads.has(vendor) ? [...new Set([...all, ...setupNames(s.shape)])].filter((n) => !names.includes(n)) : [];
        for (const n of dropped) log.dropped.push({ vendor, item: describe("export", { specs: [...specs].sort(cmp), name: n }), why: setupOf.get(vendor).dataNames.has(n) ? "a data call its judged file reads" : "a call on a package its judged file reads, not a setup" });
        for (const name of names) add(vendor, "export", { specs: [...specs].sort(cmp), name }, `${from}/shape`);
      }
    });
  }

  // Products with no draft, and survey markers for every product the overlay joins to a survey row.
  for (const [vendor, p] of Object.entries(products).sort(([a], [b]) => cmp(a, b))) {
    if (judgedIds.has(vendor) && !reads.has(vendor)) {
      log.skipped.push({ vendor, what: "the overlay entry", why: "a judged knowledge-base file exists" });
      continue;
    }
    if (!entries.has(vendor)) {
      const movedIn = (overlay.move ?? []).some((m) => m.to === vendor);
      if ((!p.survey || p.survey.length === 0) && !movedIn) throw new Error(`presence: ${vendor} has neither a draft, a survey row nor a moved item`);
      entries.set(vendor, { name: p.name, items: new Map() });
      log.sources[vendor] = [];
    }
    for (const id of p.survey ?? []) {
      const row = survey.get(id);
      if (!row) throw new Error(`presence: survey row ${id} (for ${vendor}) not found`);
      log.sources[vendor].push(`survey:${id}`);
      for (const marker of row.markers.split(";").map((m) => m.trim()).filter((m) => m !== "")) {
        const item = surveyItem(marker);
        if (item) add(vendor, item.kind, item.value, `survey:${id}`);
        else log.skipped.push({ vendor, what: marker, why: "a survey marker with no syntactic form (a bare name)" });
      }
    }
  }

  // Corrections from the overlay.
  for (const d of overlay.drop ?? []) {
    const e = entries.get(d.vendor);
    if (!e) throw new Error(`presence: drop names unknown product ${d.vendor}`);
    const hit = [...e.items.entries()].find(([, it]) => describe(it.kind, it.value) === d.item);
    if (!hit) throw new Error(`presence: drop names an item ${d.vendor} does not have: ${d.item}`);
    e.items.delete(hit[0]);
    log.dropped.push({ vendor: d.vendor, item: d.item, why: `overlay: ${d.why}` });
  }
  for (const m of overlay.move ?? []) {
    const from = entries.get(m.vendor);
    const to = entries.get(m.to);
    if (!from) throw new Error(`presence: move names unknown product ${m.vendor}`);
    if (!to) throw new Error(`presence: move names unknown target product ${m.to}`);
    if (typeof m.why !== "string" || m.why.trim() === "") throw new Error(`presence: move of ${m.item} from ${m.vendor} gives no reason`);
    const hit = [...from.items.entries()].find(([, it]) => describe(it.kind, it.value) === m.item);
    if (!hit) throw new Error(`presence: move names an item ${m.vendor} does not have: ${m.item}`);
    from.items.delete(hit[0]);
    if (!to.items.has(hit[0])) to.items.set(hit[0], { ...hit[1], from: `${hit[1].from} (moved from ${m.vendor})`, moved: true });
    log.sources[m.to].push(`moved from ${m.vendor}: ${m.item}`);
    log.moved.push({ vendor: m.vendor, item: m.item, to: m.to, why: `overlay: ${m.why}` });
  }

  // The globals a judged setup defines: any call on one shows the vendor used when no setup call is
  // found (a tag manager's `ttq.track(...)`, `fbq('trackCustom', ...)`), whatever the drafts list.
  // A global of two letters or fewer is also another library's name (Emscripten's file system object
  // is `FS`): a call on it shows the vendor only in one of the vendor's own call shapes (ownCallShapes),
  // for every such global its judged file names, never as any call on it.
  // A root two judged vendors set up tells neither (a shape matched beside another vendor's call).
  const rootsOf = (v) => new Set([...(setupOf.get(v.vendor)?.globals ?? readGlobals(v)), ...namedGlobals(v)].filter((r) => r.length >= 2 && !GENERIC.has(r) && IDENT.test(r)));
  const rootOwners = new Map();
  for (const v of judged) for (const r of rootsOf(v)) rootOwners.set(r, new Set([...(rootOwners.get(r) ?? []), v.vendor]));
  for (const [vendor, setup] of setupOf) {
    if (!entries.has(vendor)) continue;
    const file = judgedFiles.get(vendor);
    for (const root of [...rootsOf(file)].sort(cmp)) {
      const short = root.length <= SHORT_GLOBAL;
      if (!short && !setup.globals.has(root)) continue;
      if ((rootOwners.get(root)?.size ?? 0) > 1) {
        log.skipped.push({ vendor, what: `global ${root}`, why: `set up by ${[...rootOwners.get(root)].sort(cmp).join(", ")}` });
        continue;
      }
      if (short) {
        const shapes = ownCallShapes(file, root);
        if (shapes.length === 0) log.skipped.push({ vendor, what: `global ${root}`, why: "a global of two letters or fewer with no call shape of the vendor's own" });
        for (const value of shapes) {
          const k = itemKey("call", value);
          const e = entries.get(vendor);
          if (!e.items.has(k)) e.items.set(k, { kind: "call", value, from: "judged knowledge-base file: the vendor's own call shape on a short global its setup defines", readShape: true });
          else e.items.get(k).readShape = true;
        }
        continue;
      }
      const value = { path: [root], firstArg: null };
      const k = itemKey("call", value);
      const e = entries.get(vendor);
      if (!e.items.has(k)) e.items.set(k, { kind: "call", value, from: "judged knowledge-base file: a global its setup defines", readShape: true });
      e.items.get(k).rootOfSetup = true;
    }
  }

  // Judged and generic items; then items two products claim.
  const owners = new Map();
  const usedSetupNames = new Set();
  const ofJudgedSetup = new Set((overlay.ofJudgedSetup ?? []).map((x) => `${x.vendor}\0${x.item}`));
  for (const [vendor, e] of entries) {
    const own = reads.get(vendor);
    for (const [k, it] of [...e.items]) {
      let why = null;
      if (own !== undefined) {
        // A judged vendor's own entry: what its judged file reads is dropped; a package another product's
        // file lists is that product's; the judged setup's own loader and calls are its setup forms.
        const setup = setupOf.get(vendor);
        const named = ofJudgedSetup.has(`${vendor}\0${describe(it.kind, it.value)}`);
        if (named) usedSetupNames.add(`${vendor}\0${describe(it.kind, it.value)}`);
        if (it.kind === "package" || it.kind === "import") {
          if (own.package(it.value) || (it.kind === "import" && own.import(it.value))) why = "its judged knowledge-base file reads it";
          else if (listedByOther(vendor, it.value)) why = `another product's file lists it (${[...judgedOwners.get(packageOf(it.value))].filter((o) => o !== vendor).sort(cmp).join(", ")})`;
          else if (named) it.setup = "named by the overlay";
        }
        if (it.kind === "script") {
          if (own.script(it.value)) why = "its judged knowledge-base file reads it";
          else if (it.readShape || named || setup.urls.some((u) => sameUrl(u, it.value))) it.setup = it.readShape ? "the loader of a shape its judged file reads" : named ? "named by the overlay" : "a loader URL of a shape its judged file reads";
        }
        if (it.kind === "call" && (own.call(it.value) || it.readShape || named || setup.globals.has(it.value.path[0]))) it.setup = "a call on a global its judged file's setup defines";
        if (it.kind === "export" && !it.value.specs.every((sp) => own.package(sp))) why = "its package is kept as a package item";
      } else if ((it.kind === "package" || it.kind === "import") && isJudgedSpec(it.value) && !(it.moved === true && !readByJudged(it.kind, it.value))) {
        // An item the overlay moved to another product stays there unless a judged file reads it: a
        // package a judged file only lists (New Relic's server agent beside its browser agent) is the
        // moved-to product's.
        why = "a judged knowledge-base file lists it";
      }
      if (it.kind === "call") {
        const [head] = it.value.path;
        if (GENERIC.has(head) && it.value.path.length === 1) why = "a generic call name";
        else if (GENERIC.has(head)) why = "a generic object name";
        else if (it.value.path.length === 1 && head.length < 5 && it.value.firstArg === null && it.rootOfSetup !== true) why = "a short call name without its first argument";
      }
      if (it.kind === "export" && it.value.specs.every((s) => !isJudgedSpec(s))) continue; // decided after sharing
      if (it.kind === "export" && judgedInitNames.has(it.value.name)) why = "the name of a judged vendor's own initialisation";
      if (why) {
        e.items.delete(k);
        log.dropped.push({ vendor, item: describe(it.kind, it.value), why });
        continue;
      }
      if (it.kind !== "export") owners.set(k, [...(owners.get(k) ?? []), vendor]);
    }
  }
  const sharedSpecs = new Set();
  for (const [k, vendors] of owners) {
    if (vendors.length < 2) continue;
    for (const vendor of vendors) {
      const it = entries.get(vendor).items.get(k);
      entries.get(vendor).items.delete(k);
      log.dropped.push({ vendor, item: describe(it.kind, it.value), why: `claimed by ${vendors.length} products (${vendors.join(", ")})` });
      if (it.kind === "package" || it.kind === "import") sharedSpecs.add(it.value);
    }
  }
  // An export item stays only for paths that cannot tell the product by themselves.
  for (const [vendor, e] of entries) {
    for (const [k, it] of [...e.items]) {
      if (it.kind !== "export") continue;
      const unclear = it.value.specs.every((s) => isJudgedSpec(s) || sharedSpecs.has(s) || sharedSpecs.has(packageOf(s)));
      if (!unclear) e.items.delete(k);
    }
  }

  for (const x of overlay.ofJudgedSetup ?? []) {
    if (!usedSetupNames.has(`${x.vendor}\0${x.item}`)) throw new Error(`presence: ofJudgedSetup names an item ${x.vendor} does not have: ${x.item}`);
  }

  const vendors = [];
  const judgedSetupForms = [];
  for (const [vendor, e] of [...entries].sort(([a], [b]) => cmp(a, b))) {
    // A call on a setup global that any call on it already shows is left out (one place, one entry).
    const roots = new Set([...e.items.values()].filter((it) => it.setup !== undefined && it.rootOfSetup === true).map((it) => it.value.path[0]));
    for (const it of [...e.items.values()].filter((x) => x.setup !== undefined)) log.setup.push({ vendor, item: describe(it.kind, it.value), why: it.setup });
    const setupItems = [...e.items.values()].filter((it) => it.setup !== undefined && (it.kind !== "call" || it.rootOfSetup === true || !roots.has(it.value.path[0])));
    const setupOfKind = (kind) => setupItems.filter((it) => it.kind === kind).map((it) => it.value);
    if (setupItems.length > 0) {
      judgedSetupForms.push({
        vendor,
        packages: [...new Set(setupOfKind("package"))].sort(cmp),
        scripts: [...new Set(setupOfKind("script"))].sort(cmp),
        calls: setupOfKind("call").sort((a, b) => cmp(JSON.stringify(a), JSON.stringify(b))),
      });
    }
    const items = [...e.items.values()].filter((it) => it.setup === undefined);
    const of = (kind) => items.filter((it) => it.kind === kind).map((it) => it.value);
    const calls = of("call").sort((a, b) => cmp(JSON.stringify(a), JSON.stringify(b)));
    const exportsByName = of("export").sort((a, b) => cmp(`${a.name}\0${a.specs.join(",")}`, `${b.name}\0${b.specs.join(",")}`));
    const entry = {
      vendor,
      name: e.name,
      packages: [...new Set(of("package"))].sort(cmp),
      imports: [...new Set(of("import"))].sort(cmp),
      exports: exportsByName,
      scripts: [...new Set(of("script"))].sort(cmp),
      calls,
    };
    if (entry.packages.length + entry.imports.length + entry.exports.length + entry.scripts.length + entry.calls.length === 0) {
      log.skipped.push({ vendor, what: "the whole product", why: reads.has(vendor) ? "its judged knowledge-base file reads every form" : "no item left that code can show" });
      if (reads.has(vendor)) continue;
    }
    vendors.push(entry);
  }
  const list = { vendors, judgedSetupForms };
  return { out: `${JSON.stringify(list, null, 2)}\n`, list, log };
}
