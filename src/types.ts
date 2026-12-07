// The shared contracts between the component groups (ARCHITECTURE.md). Every type that crosses a
// group boundary is defined here and only here. A group that needs a change does not edit this file:
// it asks for the change and keeps any local type in its own module; the integrator applies it. Nothing in
// this file does anything at run time except the constant tables.
//
// Conventions used by every type below:
// - RelPath: a POSIX path relative to the target root, no leading "./", never absolute, never "..".
// - Lines are 1-based. Columns are 1-based and endColumn is exclusive (SARIF 2.1.0 region semantics).
//   Babel reports 0-based columns; the producer of a location converts (`column + 1`).
// - Every array in an output object is sorted by a stated key before it leaves its producer.

import type { File as BabelFile, Node as BabelNode } from "@babel/types";

// ---------------------------------------------------------------------------------------------
// Basics

export type RelPath = string;

export interface SourceLocation {
  file: RelPath;
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
}

export type Severity = "error" | "warning" | "note";

/** Strongest first. A finding's certainty is the weakest of its parts. */
export type Certainty = "code" | "sdk-default" | "remote" | "vendor-default" | "dashboard" | "unresolved" | "heuristic";
/**
 * "remote": a project setting the scan fetched (`--resolve-remote`), true at the time it was fetched;
 * it appears only when that feature is on. It is read exactly as a declared dashboard value is, which
 * counts as strong as code, so it ranks just below "code".
 */
export const CERTAINTY_ORDER: readonly Certainty[] = [
  "code",
  "remote",
  "sdk-default",
  "vendor-default",
  "dashboard",
  "unresolved",
  "heuristic",
];

/**
 * The 27 research concerns plus config.remote, replay.network.timing and own.payload,
 * feedback.screenshot (a user-attached screen capture, a header item, taken out of
 * replay.media), network.bodies (ER-006: request and response bodies or headers attached to
 * events, spans or reports outside session replay), and identity.forwarded (ID-003: another
 * product's identifiers read and sent with events, or the SDK's own identifiers handed to another
 * product's SDK).
 */
export type Concern =
  | "replay.enabled"
  | "replay.text"
  | "replay.inputs"
  | "replay.media"
  | "replay.attributes"
  | "replay.canvas"
  | "replay.iframes"
  | "replay.network.bodies"
  | "replay.network.headers"
  | "replay.network.timing"
  | "replay.console"
  | "replay.unmaskScope"
  | "feedback.screenshot"
  | "autocapture.text"
  | "autocapture.attributes"
  | "autocapture.inputs"
  | "url.capture"
  | "identity.userId"
  | "identity.traits"
  | "identity.forwarded"
  | "pii.defaults"
  | "pii.ip"
  | "event.payload"
  | "network.bodies"
  | "consent.startup"
  | "consent.signals"
  | "storage.persistence"
  | "transport.region"
  | "transport.proxy"
  | "key.embedded"
  | "scrubbing.hook"
  | "config.remote"
  /** Prompts, responses, tool inputs and outputs and embedding text that AI telemetry records and sends. */
  | "llm.content"
  | "own.payload";

/** Every concern, in the order above. Effective settings are computed for all but own.payload. */
export const CONCERNS: readonly Concern[] = [
  "replay.enabled",
  "replay.text",
  "replay.inputs",
  "replay.media",
  "replay.attributes",
  "replay.canvas",
  "replay.iframes",
  "replay.network.bodies",
  "replay.network.headers",
  "replay.network.timing",
  "replay.console",
  "replay.unmaskScope",
  "feedback.screenshot",
  "autocapture.text",
  "autocapture.attributes",
  "autocapture.inputs",
  "url.capture",
  "identity.userId",
  "identity.traits",
  "identity.forwarded",
  "pii.defaults",
  "pii.ip",
  "event.payload",
  "network.bodies",
  "consent.startup",
  "consent.signals",
  "storage.persistence",
  "transport.region",
  "transport.proxy",
  "key.embedded",
  "scrubbing.hook",
  "config.remote",
  "llm.content",
  "own.payload",
];

/** Vendors the knowledge base judges (levels A-C), then the presence-only vendors (level D). */
export type VendorId =
  | "sentry"
  | "posthog"
  | "datadog-rum"
  | "mixpanel"
  | "amplitude"
  | "segment"
  | "logrocket"
  | "openreplay"
  | "highlight"
  | "rrweb"
  | "smartlook"
  | "statsig"
  | "x-pixel"
  | "pinterest-tag"
  | "meta-pixel"
  | "tiktok-pixel"
  | "reddit-pixel"
  | "snap-pixel"
  | "microsoft-uet"
  | "agentops"
  | "opik"
  | "laminar"
  | "lunary"
  | "posthog-ai"
  | "sentry-ai"
  | "vercel-ai-sdk"
  | "helicone"
  | "langsmith"
  | "langfuse"
  | "portkey"
  | "promptlayer"
  | "braintrust"
  | "weave"
  | "openinference"
  | "traceloop"
  | "otel-openai"
  | "newrelic-browser"
  | "azure-appinsights"
  | "splunk-rum"
  | "elastic-apm-rum"
  | "rollbar"
  | "bugsnag"
  | "grafana-faro"
  | "customerio"
  | "jitsu"
  | "rudderstack"
  | "hightouch"
  | "treasure-data"
  | "snowplow"
  | "matomo"
  | "countly"
  | "openpanel"
  | "gleap"
  | "pendo"
  | "braze"
  | "dub"
  | "clickstack"
  | "algolia-insights"
  | "adobe-alloy"
  | "yandex-metrica"
  | "mux-data"
  | "firebase-analytics"
  | "sentry-react-native"
  | "datadog-react-native"
  | "appsflyer"
  | "branch"
  | "instabug"
  | "posthog-react-native"
  | "fullstory"
  | "hotjar"
  | "clarity"
  | "heap"
  | "launchdarkly"
  | "unleash"
  | "devcycle"
  | "flagsmith"
  | "growthbook"
  | "optimizely"
  | "split"
  | "google-tag"
  | "vercel-analytics"
  | "plausible"
  | "umami"
  | "intercom"
  | "mouseflow"
  | "lucky-orange"
  | "inspectlet"
  | "crazy-egg"
  | "hubspot"
  | "linkedin-insight"
  | "brevo";

export type RuleFamily = "SR" | "AC" | "ID" | "ER" | "CN" | "SH" | "RG" | "OW" | "AI";
/** e.g. "SR-001". Three digits after the family. */
export type RuleId = `${RuleFamily}-${string}`;

// ---------------------------------------------------------------------------------------------
// Group (a): walk, prefilter, extract, parse

/** A read-only view of a file system. Tests substitute one (e.g. readdir in reverse order). */
export interface ReadOnlyFs {
  /** Entries of an absolute directory path, in whatever order the file system gives. */
  readdir(absDir: string): DirEntry[];
  lstat(absPath: string): FileStat;
  realpath(absPath: string): string;
  readFile(absPath: string): Uint8Array;
}

export interface DirEntry {
  name: string;
  kind: "file" | "dir" | "symlink" | "other";
}

export interface FileStat {
  kind: "file" | "dir" | "symlink" | "other";
  size: number;
}

/**
 * The only way any stage reads the target. Every read resolves the real path and refuses anything
 * outside the target root. Returns null for a missing, unreadable or refused file; the refusal
 * reason is available from `refusal()`.
 */
export interface TargetFs {
  /** Absolute real path of the target root. Never printed in any output. */
  readonly root: string;
  readText(path: RelPath): string | null;
  readBytes(path: RelPath): Uint8Array | null;
  exists(path: RelPath): boolean;
  /** Why the last read of `path` returned null, if it did. */
  refusal(path: RelPath): FileNotReadReason | null;
}

export type FileKind =
  | "js"
  | "jsx"
  | "ts"
  | "tsx"
  | "vue"
  | "svelte"
  | "astro"
  | "html"
  /** HTML-like server templates (Jinja, FTL, ERB, HEEx, ...): read as HTML for <script> and attributes. */
  | "template"
  | "package-json"
  | "lockfile"
  /** Dockerfile, compose files, .env.example, Helm values: key lines only (SH-002). */
  | "deploy"
  /** A source language with no parser here (ReScript, Elm, Pug, Python, ...). Listed in filesNotRead if it mentions an SDK. */
  | "unsupported-source"
  | "other";

export interface WalkedFile {
  path: RelPath;
  kind: FileKind;
  size: number;
  /**
   * A dotenv file (`.env`, `.env.*`) that a .gitignore lists, listed all the same: a key committed in
   * one is still found, and whether it is committed is not visible (the walk cannot see git's index),
   * so its findings are at most "unresolved" (buildFindings).
   */
  gitIgnored?: true;
}

export interface WalkOptions {
  /** Glob patterns from the configuration file (`include`); empty means everything. */
  include: readonly string[];
  /** Glob patterns from the configuration file (`exclude`). */
  exclude: readonly string[];
}

export interface WalkResult {
  /** Sorted by path (code-unit order). */
  files: WalkedFile[];
  /** Symbolic links that were not followed, sorted by path. */
  notFollowed: { path: RelPath; reason: "points-outside-target" | "directory-link" | "broken" }[];
  /** How many paths .gitignore files, the default exclusions and `exclude` removed (counts only). */
  ignoredCount: number;
}

/** Strings from the knowledge base whose presence keeps a file. Built once per run. */
export interface PrefilterNeedles {
  /** Sorted, unique. Matched as plain substrings. */
  strings: readonly string[];
}

export interface PrefilterResult {
  /** Files to read, sorted by path. */
  kept: RelPath[];
  /** Per kept file, why it was kept (first matching needle or "manifest"), for the inventory and tests. */
  reasons: Record<RelPath, string>;
  /** Per set of PrefilterOptions.also, in its order: the files it keeps, sorted by path. */
  also?: RelPath[][];
}

export type ScriptLang = "js" | "jsx" | "ts" | "tsx";

/** A piece of a file that is parsed as JavaScript or TypeScript, with its position in the original file. */
export interface ScriptBlock {
  file: RelPath;
  lang: ScriptLang;
  code: string;
  /** Where `code` starts in the original file; passed to Babel as startLine / startColumn (0-based column). */
  startLine: number;
  startColumn0: number;
  origin: "whole-file" | "script-tag" | "frontmatter" | "event-attribute" | "template-expression";
  /**
   * The contexts the file's own syntax puts around a markup block (a server template, a template
   * condition, a component instance, an event handler), invisible in the block's AST. Set on every
   * block from extractMarkup; absent on whole-file blocks, which is the same as empty. A rule that
   * asks "does this run at page load without a condition?" (CN-001) treats any entry as a condition.
   */
  enclosing?: readonly EnclosingContext[];
}

export interface EnclosingContext {
  /** "script-type": a `<script>` whose type or `nomodule` attribute keeps the browser from running it at load.
   * */
  kind: "server-template" | "template-block" | "component-instance" | "event-handler" | "script-type";
  /** The opening tag, directive or attribute as written (cut at 120 characters), or a short English note. */
  text: string;
  location: SourceLocation | null;
  /**
   * Only on the "component-instance" context of a script element's inline code written in JSX
   * (jsx-script.ts): the conditions the element is rendered under in its file, outermost first (the
   * component function around it, any JSX condition). With exactly one, the component, the block
   * runs at page load when the framework renders that component on load (InitSite.renderedOnLoad), as
   * an element site does; otherwise this context keeps it from running at load.
   */
  renderedUnder?: readonly ConditionFact[];
}

/** Options of prefilter() (group a). */
export interface PrefilterOptions {
  /** The OW-001 clause of the prefilter: also keep files with a send call and an absolute or base URL. Off
   * until approved. */
  outboundSends?: boolean;
  /**
   * Further needle sets matched in the same read of each file, so that a reader that searches the
   * whole tree for its own strings (the presence lists) does not read every file again. Each keeps
   * what a prefilter with that set alone keeps (manifests, unreadable files, a needle); in
   * PrefilterResult.also.
   */
  also?: readonly PrefilterNeedles[];
}

/** One attribute of an element; `value` is null when it is written as an expression. */
export interface ElementAttribute {
  name: string;
  value: string | null;
  location: SourceLocation;
  /**
   * JSX `class` / `className` written as an expression: the class words it always holds, whatever
   * its other parts are (a string argument of a class-name joiner such as `clsx("a", x)`, a word of
   * a template literal or a `+` concatenation set apart by spaces). Words under a condition are not
   * here. Absent when the value is not an expression or holds no such word.
   */
  words?: readonly string[];
}

/**
 * A markup element (HTML, Vue, Svelte, Astro, templates), a JSX element, or a script element built in
 * code (`createElement("script")` with its src written: facts/built-script.ts), for markers and script tags.
 */
export interface ElementFact {
  tag: string;
  attributes: ElementAttribute[];
  /** For an element built in code: where its src is written. */
  location: SourceLocation;
  /**
   * Set for <script src="..."> (CDN SDKs, Loader Script) and a script element given its src in code; a
   * JSX `<Script>` (a framework's script component) is a script too. A part of a URL written as a
   * template or a `+` that the scan cannot read is `*`.
   */
  scriptSrc: string | null;
  /**
   * A script element whose `src` is written as an expression the scan does not read as a URL
   * (`<Script src={trackerUrl}>`, Svelte `src={url}`); `scriptSrc` is then null. Only a script-src
   * shape known by its attributes can take such an element (InitShapeMatch `attributes`).
   */
  srcExpression?: true;
  /**
   * With `srcExpression`, for a JSX script or a script built in code: the expression its src is written
   * as, read again where imports are followed (init.ts), so a URL held by an imported `const` is read.
   */
  srcNode?: BabelNode;
  source: "markup" | "jsx" | "code";
  /** Only for source "code": the node that writes the src and its block, where the conditions it runs under are read. */
  built?: { ast: BabelFile; node: BabelNode; enclosing: readonly EnclosingContext[] };
}

export interface ExtractResult {
  scripts: ScriptBlock[];
  elements: ElementFact[];
  problems: FileNotRead[];
}

export type ParseDialect = "babel-ts" | "babel-tsx" | "babel-jsx" | "babel-jsx-flow";

export type ParseOutcome =
  | { ok: true; block: ScriptBlock; ast: BabelFile; dialect: ParseDialect }
  | { ok: false; block: ScriptBlock; notRead: FileNotRead };

export type FileNotReadReason =
  | "syntax-error"
  | "unsupported-language"
  | "unreadable"
  | "outside-target"
  | "too-large"
  | "not-utf8";

/** Every file that could not be read, with the reason. Sorted by file, then line. */
export interface FileNotRead {
  file: RelPath;
  reason: FileNotReadReason;
  /** Short English detail, e.g. "syntax error at 12:7" or "ReScript is not parsed". */
  detail: string;
  line: number | null;
  column: number | null;
}

// ---------------------------------------------------------------------------------------------
// Group (b): facts, init sites, resolver, enclosing conditions

/** Where a value was written, and the references followed to reach it (use site first). */
export interface ValueOrigin {
  at: SourceLocation;
  via: readonly SourceLocation[];
}

/** A resolved callee: the import it came from and the export path, or a global path. */
export interface CalleeRef {
  /** The import source ("@sentry/react", "./monitoring"), or null for a global (CDN, snippet). */
  module: string | null;
  /**
   * For an import: the export path. `import * as S from m; S.init()` and `import { init } from m;
   * init()` both give ["init"]; `import ph from m; ph.init()` gives ["default", "init"].
   * For a global: the member path with window/globalThis/self removed, e.g. ["posthog", "init"].
   */
  path: readonly string[];
}

/** What an expression can be, as far as static reading can tell. */
export type ResolvedValue =
  | { kind: "literal"; value: string | number | boolean | null; origin: ValueOrigin }
  | { kind: "undefined"; origin: ValueOrigin }
  | { kind: "regex"; pattern: string; flags: string; origin: ValueOrigin }
  | { kind: "template"; quasis: readonly string[]; expressions: readonly ResolvedValue[]; origin: ValueOrigin }
  | {
      kind: "object";
      /** Unique by key, last write wins (spreads applied in order). */
      properties: readonly ResolvedProperty[];
      /** Unknown spreads or computed keys that may set any property; their presence lowers certainty. */
      opaque: readonly ResolvedValue[];
      /**
       * Keys written after every entry of `opaque` that may set any property (an unknown spread, a
       * computed key): last write wins, so those entries cannot change them (`{ ...base, enabled: false }`).
       * Absent when there is none.
       */
      overrides?: readonly string[];
      origin: ValueOrigin;
      /**
       * Keys that `x.<key> = ...` may add after `const x = {...}`, written in the same function before
       * the use (cancelled by a `delete x.<key>` before it), each with the conditions around its
       * assignment that do not also enclose the use. The value is unknown and the object keeps its
       * `opaque` mark, so nothing reads as absent; only key-name rules read these.
       */
      possibleKeys?: readonly PossibleKey[];
    }
  | { kind: "array"; elements: readonly ResolvedValue[]; origin: ValueOrigin }
  /** Ternary and logical operators: the set of values the expression can take. */
  | {
      kind: "one-of";
      operator: "?:" | "||" | "&&" | "??";
      options: readonly ResolvedValue[];
      /** Source text of the test (ternary) or of the left operand, truncated to 120 characters. */
      testText: string;
      origin: ValueOrigin;
    }
  /** An environment variable: a named unknown (process.env.X, import.meta.env.X). */
  | { kind: "env"; name: string; source: "process.env" | "import.meta.env"; origin: ValueOrigin }
  /** A call or `new` whose callee resolved, kept so that integrations inside a config can be matched. */
  | {
      kind: "call";
      callee: CalleeRef;
      isNew: boolean;
      args: readonly ResolvedValue[];
      origin: ValueOrigin;
      /**
       * The tests under which this call is an element of a list, when it came from a spread of
       * alternatives of arrays (`...(c ? [x()] : [])`), outermost first. Shown with a finding
       * written inside the call; never evaluated, never a gate.
       */
      conditions?: readonly ConditionFact[];
    }
  /** A function or arrow (beforeSend, maskTextFn, ...). Its presence matters, its body is not evaluated. */
  | { kind: "function"; origin: ValueOrigin }
  /** Anything else: located, with the reason. */
  | {
      kind: "unknown";
      /**
       * "untied": not a value in code but an element the scan saw and could not recognise (a call
       * of the option's later method not tied to the init, an integration that may be built where
       * its config cannot be read). Closed world: it makes a conclusion unknown, never a condition.
       * "no-init": the config or key of the init that a call tied to no init belongs to (that init
       * is not in the scanned code, or not reached together with the call).
       * "conditional": a later call of the option's method that does not run on load unconditionally
       * (under a condition, in a loop or try/catch arm, inside a function or handler):
       * like "untied", it makes a conclusion unknown and never raises certainty.
       */
      reason: "expression" | "depth-limit" | "unresolved-import" | "unresolved-identifier" | "parameter" | "untied" | "conditional" | "no-init";
      text: string;
      origin: ValueOrigin;
    };

/** A key an object may gain by a member assignment (see `possibleKeys`). */
export interface PossibleKey {
  key: string;
  /** Where the key is written (the member's property). */
  keyAt: SourceLocation;
  conditions: readonly ConditionFact[];
}

export interface ResolvedProperty {
  key: string;
  value: ResolvedValue;
  /** The key's location (where the property is written). */
  keyAt: SourceLocation;
}

/** One enclosing condition, outermost first in a list. Never classified by name. */
export interface ConditionFact {
  kind:
    | "if"
    | "else"
    | "ternary"
    | "logical-and"
    | "logical-or"
    | "nullish"
    | "early-return"
    | "switch-case"
    | "jsx-conditional"
    | "function"
    | "callback"
    /**
     * Later calls only: a loop body, a try block, a catch clause, and the
     * markup around a block (a script type that does not run at load, an event attribute, a template
     * block, a component instance). An init's list never holds these.
     */
    | "loop"
    | "try"
    | "catch"
    | "markup"
    /** A preload site's only condition: the package.json script or deployment command that loads the hook. */
    | "command";
  /** Source text of the condition, or the function name, or the callee of the callback; ≤ 120 characters. */
  text: string;
  location: SourceLocation;
  /**
   * An init's conditions only: present when the resolver fixes the test to a literal whose
   * truthiness skips the init (`const OFF = true; if (!OFF) init(...)`): the init appears never to run,
   * a gate like the SDK-off switch (findings kept, capped at "unresolved"). Lists the constants the
   * test reads and where each literal is written (empty for an inline literal).
   */
  never?: readonly { name: string; location: SourceLocation }[];
}

export type Delivery = "npm" | "cdn-versioned" | "cdn-latest" | "snippet" | "loader-script";

/**
 * Where an init runs, as the scan can place it (KbOption.onlyInBrowser): "browser" when it may run
 * in a page (a script, snippet or loader delivery, an HTML file, a file a client-side or both-sides
 * framework entry loads, a client init file), "server" when only server-side entries or init files load
 * it. Unplaced (null) otherwise.
 */
export type InitRuntime = "browser" | "server";

/** A call that changes an initialised SDK later: set_config, startSessionRecording, addIntegration, ... */
export interface LaterCall {
  method: string;
  callee: CalleeRef;
  args: readonly ResolvedValue[];
  location: SourceLocation;
  conditions: readonly ConditionFact[];
  /** How the call was tied to the init site; "own-site" for the call of a site that is a call tied to no init. */
  binding: "same-binding" | "same-module-import" | "global" | "own-site";
}

/** One place an SDK is initialised. */
export interface InitSite {
  /** Deterministic: `${vendor}:${file}:${startLine}:${startColumn}`. */
  id: string;
  vendor: VendorId;
  /** The knowledge-base initShapes[].id that matched. */
  shapeId: string;
  /** The package the init came from (import source resolved to a package name), or null (CDN, snippet). */
  package: string | null;
  delivery: Delivery;
  /** For CDN and Loader Script deliveries: the script URL as written. */
  scriptUrl: string | null;
  /** A component that injects its vendor's versionless script (InitShapeMatch jsx `loadsScript`): that script's URL. */
  loadsScript?: string;
  location: SourceLocation;
  /** The config argument or configProp, resolved; null when the shape has none. */
  config: ResolvedValue | null;
  /** The key argument or keyProp (posthog.init(key, ...), DSN inside config is read from `config`). */
  key: ResolvedValue | null;
  /** Integration constructors found in the config (e.g. replayIntegration({...})), as resolved calls. */
  integrations: readonly Extract<ResolvedValue, { kind: "call" }>[];
  laterCalls: readonly LaterCall[];
  conditions: readonly ConditionFact[];
  /**
   * Present on an element a component renders (a JSX init shape) whose only condition is that
   * component, when the framework renders the component on load: it is the written export of a page,
   * layout or other framework entry that no module imports (the framework renders it where that entry
   * loads), or it is rendered with no condition by such a component, through other components (their
   * render sites in `via`, innermost first). The element's markup reaches the page whichever side
   * rendered it, so its one function condition says nothing about starting at load
   * (startConditions in src/facts/conditions.ts).
   */
  renderedOnLoad?: {
    entry: RelPath;
    via: readonly SourceLocation[];
    /** For an init at the top of a JSX script element's inline code: that element and the component that renders it. */
    inlineOf?: { element: SourceLocation; component: string };
  };
  /** True for a snippet found inside a string literal: listed, never analysed. */
  inString: boolean;
  /**
   * Present (true) when the site is a later call tied to no init found in this project: what it
   * supplies is reported here, at its own location, at most "unresolved"; its config and key are
   * unknown (they are that init's), and its only later call is the call itself.
   */
  untiedCall?: true;
  /**
   * Present on a site the per-file reading recognised by the callee's name alone because the import
   * of the SDK could not be traced (a barrel too deep, a CommonJS re-export, a path alias): the
   * import source as written. Such a site is at most "unresolved".
   */
  untracedImport?: string;
  /**
   * Present (true) with untracedImport when the site was recognised by its receiver's written type,
   * not by name: `ph.init(...)` on a parameter typed from the SDK's package (`ph: PostHog`; A12 for
   * inits). untracedImport is then the type's package.
   */
  untracedByType?: true;
  /**
   * Present (true) when the call is made on a tag snippet's command stub bound to a local name
   * (`const twq = (...args) => { if (twq.exe) twq.exe(...args); else twq.queue.push(args); }`), read as
   * the global of that name: that the vendor's script reads it (`window.twq = twq`) is not traced, so
   * what the site sets up is at most "unresolved".
   */
  localStub?: true;
  /**
   * Present (true) when the per-file reading (the floor) found this site with a value the cross-file
   * linking did not report: the site is kept as the floor read it, and the run records an loss of
   * the invariant (a defect of the scan, never of the scanned code).
   */
  floorKept?: true;
  /**
   * The site is a preload hook named in a package.json script or a deployment file. The
   * command that loads it is the site's condition; whether it runs in production, what the
   * environment sets and whether the product is set up to send are not visible, so everything the
   * site shows is at most "unresolved". `unreadable`: why Node cannot load the hook there (a flag that
   * cannot load it, a version before the module exists), shown with the finding.
   */
  preload?: { command: string; unreadable: string | null };
  /**
   * Providers that only point at a client made elsewhere (`<PostHogProvider client={posthog}>`), not
   * sites because this init of their vendor was found: they report what this init reports.
   */
  references?: readonly SourceLocation[];
}

export interface ImportFact {
  /** As written: "@sentry/react", "./consts". */
  source: string;
  /** Local binding name -> imported name ("default", "*", or the export name). */
  bindings: readonly { local: string; imported: string }[];
  kind: "import" | "require" | "dynamic-import" | "export-from";
  location: SourceLocation;
  /** Every specifier is type-only: the compiler removes the import, so it loads nothing (reach ignores it). */
  typeOnly?: true;
  /** A dynamic import, or a `require()` inside a function or a condition: it loads only when that code runs. */
  lazy?: true;
}

export interface EnvReadFact {
  name: string;
  source: "process.env" | "import.meta.env";
  location: SourceLocation;
}

/** A string literal with the shape of a vendor key (key.embedded; SH-001..003). The value is never output unredacted. */
export interface KeyStringFact {
  vendor: VendorId;
  keyName: string;
  location: SourceLocation;
  /**
   * True when the literal is the fallback of a value read at run time: `X || "..."` / `X ?? "..."` for
   * any X not written in place (an environment read, a helper call), a destructuring default from the
   * environment, `${X:-...}` in a deployment file.
   */
  isEnvFallback: boolean;
  /**
   * The literal is the `.default(...)` of a field in a schema (`schema`) or the
   * default argument of an environment helper (`helper`), the fallback of the environment variable
   * `name` (null when it is not written as a name). `envShown`: the parse from the environment, or
   * the helper's read of it, is visible (SH-001 at "code"; otherwise "unresolved"). `helperImport`:
   * the helper is imported, and the pipeline settles `envShown` from that module before the rules
   * run (src/facts/env-default.ts). `isEnvFallback` is true whenever this is present.
   */
  defaultOf?: { kind: "schema" | "helper"; name: string | null; envShown: boolean; helperImport?: { source: string; imported: string } };
  /**
   * The literal is the value of a module-level `const` that is written, by its name, as the fallback of
   * a value read at run time in the same file (`env.X ?? FALLBACK_KEY`, also from an arm of
   * `?:` or `&&` there): each such use, where SH-001 reports. The literal's own `isEnvFallback` stays
   * as its position gives it.
   */
  fallbackUses?: SourceLocation[];
  /**
   * The matched text, for a file read as lines (a deployment file, SH-002), which has no syntax tree
   * to read it back from. In memory only, never serialised; output passes through redaction.
   */
  text?: string;
  /**
   * The value is a key because of where it is written, not by its form (a key with no distinctive
   * form, KbKey.envVars and KbKey.initOptions): assigned to an environment variable the vendor's SDK
   * reads the key from, on a line of a deployment file (`env`), or written at the option of a tied
   * init that carries the key (`option`; `path` empty: the init's key argument). `text` holds the
   * value. Redaction hides this text in every output (src/report/redact.ts), since no pattern finds it.
   */
  assignedTo?: { kind: "env"; name: string } | { kind: "option"; path: readonly string[] };
  /**
   * The key's match runs to the end of the text written, and the value goes on after it: an
   * expression of a template literal (`` `sk-…${id()}` ``), an operand added with `+`, or a variable
   * in a deployment file (`KEY=sk-…${SUFFIX}`). What is written is then only the start of the value,
   * not a whole key (issuedPartState "partial").
   */
  continues?: true;
}

/** Everything one file contributes. AST references are in-memory only and never serialised. */
export interface FileFacts {
  file: RelPath;
  imports: readonly ImportFact[];
  envReads: readonly EnvReadFact[];
  keyStrings: readonly KeyStringFact[];
  elements: readonly ElementFact[];
  /** Vendor snippets found inside string literals (listed, not analysed), with the first snippet shape whose needles the string holds. */
  snippetsInStrings: readonly { vendor: VendorId; shapeId: string; location: SourceLocation }[];
  /** The parsed blocks, for the resolver and later stages. */
  asts: readonly { block: ScriptBlock; ast: BabelFile }[];
}

/** An opaque handle on one AST node, for stages that need to come back to it. */
export interface NodeRef {
  file: RelPath;
  node: BabelNode;
}

/**
 * Facts for any source file on demand, provided by the pipeline (group e) to the resolver and the
 * init finder. Import targets are read through it even when the prefilter dropped them. Files that
 * cannot be read are recorded in filesNotRead by the loader, once.
 */
export interface SourceLoader {
  facts(path: RelPath): FileFacts | null;
}

/** Created once per run and shared by the stages after it. */
/** How a value is resolved: `strict` folds only what nothing may change (src/resolve/resolve.ts). */
export interface ResolveOptions {
  strict?: boolean;
}

export interface Resolver {
  resolve(ref: NodeRef, options?: ResolveOptions): ResolvedValue;
  resolveCallee(ref: NodeRef): CalleeRef | null;
}

// ---------------------------------------------------------------------------------------------
// Group (c): versions and lockfiles

export type PackageManager = "npm" | "yarn" | "pnpm" | "bun";

export type VersionSource =
  | {
      kind: "lockfile";
      file: RelPath;
      manager: PackageManager;
      /** The lockfile's own format marker as written: "3", "1", "6.0", "9.0", "13.0", "bun-1", ... */
      formatVersion: string;
      line: number | null;
    }
  /** Only a range is known: no lockfile, or a binary bun.lockb. */
  | { kind: "range"; packageJson: RelPath; range: string; unreadLockfile: RelPath | null }
  | { kind: "cdn-url"; url: string; location: SourceLocation }
  /** An unversioned snippet or a "latest" CDN URL: the latest version as of the knowledge base's check date. */
  | { kind: "latest"; reason: "unversioned-snippet" | "latest-cdn"; location: SourceLocation }
  | { kind: "unknown"; reason: string };

export interface PackageVersion {
  package: string;
  /** Exact version, or null when only a range or nothing is known. */
  version: string | null;
  /** The range declared in the nearest package.json, if any. */
  range: string | null;
  source: VersionSource;
}

/** Parsed lockfiles of the target, keyed by the directory that holds each lockfile. */
export interface LockfileIndex {
  /** Sorted by directory. */
  lockfiles: readonly { dir: RelPath; file: RelPath; manager: PackageManager; formatVersion: string }[];
  /**
   * One row per (lockfile, importer, package): the version installed for the package.json at
   * `importer` (a workspace directory, "" for the lockfile's own directory). Sorted by lockfile,
   * importer, package, version.
   */
  entries: readonly { lockfile: RelPath; importer: RelPath; package: string; version: string; line: number | null }[];
  /** Files that look like lockfiles but could not be read; also reported in filesNotRead. */
  problems: readonly FileNotRead[];
  /**
   * Set by buildLockfileIndex; absent on a hand-made index, which then gives less precise versions
   * (no npm-workspace walk, no wrapper-to-entry edges), never more certain ones.
   * The importers (workspace directories relative to the lockfile, "" for its own) each lockfile knows. Sorted.
   */
  importers?: readonly { lockfile: RelPath; importer: RelPath }[];
  /** Every installed registry package, sorted by lockfile, package, version, line. */
  installed?: readonly InstalledPackage[];
}

export interface InstalledPackage {
  lockfile: RelPath;
  package: string;
  version: string;
  line: number | null;
  /** Resolved dependencies (dependencies, optional and peer where the lockfile resolves them), sorted. */
  dependencies: readonly { package: string; version: string }[];
}

/** The key the knowledge base is looked up by. */
export interface KbLookupKey {
  vendor: VendorId;
  /**
   * The package whose code holds the defaults (may differ from the init package, e.g. an internal
   * replay package). `version` is the version of this package, not of the init package: each
   * default's range is written in the numbers of the package that holds it.
   */
  defaultsPackage: string | null;
  version: PackageVersion | null;
  delivery: Delivery;
  /** PostHog `defaults: '<date>'` as written, or null. */
  defaultsDate: string | null;
  /**
   * Where `defaults` is set to something that cannot be read (an expression, two possible dates, a
   * spread that may set it); null or absent when it is a literal or not set. When set, no default
   * that depends on the date is used (lookupDefault gives "none").
   */
  defaultsDateUnresolved?: SourceLocation | null;
  /**
   * The init package's own version (e.g. @posthog/react's, while `version` is posthog-js's). Off
   * switches restricted to packages (KbSdkGate.onlyPackages) are written in these numbers. Absent on
   * hand-made keys: `version` is used then.
   */
  /**
   * The key of each integration-role init shape the site takes (by shape id)
   * whose package holds its own defaults behind another entry package than the site's (Amplitude's
   * replay plugin: its defaults are in session-replay-browser's numbers, the init's are
   * analytics-browser's). An option located only in such a shape's config is looked up by it.
   * Present only when that package and its version are known and differ from the site's.
   */
  integrations?: Readonly<Record<string, KbLookupKey>>;
  initVersion?: PackageVersion | null;
  /**
   * The init package has its own version line (KbPackage.versionLine "own"): `version` is that
   * package's, and only rows that name the package are read at it. Absent otherwise.
   */
  ownLine?: true;
}

// ---------------------------------------------------------------------------------------------
// Group (d): knowledge base (the JSON in kb/<vendor>.json; draft fields verbatim plus machine fields)

export type KbStatus = "verified-code" | "verified-doc" | "unverified";

export type KbEvidence =
  /** line null: an absence claim (the excerpt is what was searched for and not found). */
  | { kind: "tarball"; package: string; version: string; file: string; line: number | null; excerpt: string }
  | { kind: "doc"; url: string; quote: string; retrieved: string }
  | { kind: "cdn"; url: string; retrieved: string; line?: number; excerpt: string };

export interface KbPackage {
  name: string;
  role: "entry" | "integration" | "internal" | "wrapper";
  latest: string;
  linesChecked: string[];
  weeklyDownloads: number | null;
  notes?: string;
  /**
   * Machine field (kb/overlay): "own" when the package numbers its releases apart from the vendor's
   * other packages and is not read in their numbers (a desktop SDK at 8.x built on the vendor's 11.x
   * packages). Its init sites take it as the package that holds their defaults, at its own version,
   * and only knowledge-base rows that name it (KbAppliesTo `packages`) apply there; every other
   * versioned row (defaults, `exposedWhen`, gates, data-call versions) reads its version as unknown.
   */
  versionLine?: "own";
}

/** Machine form of an init shape (added at import). Consumed by the init finder. */
export type InitShapeMatch =
  | {
      kind: "call" | "new";
      /** Export paths as in CalleeRef.path, for imports from any of initShapes[].importFrom. */
      exportPaths: string[][];
      /** Global paths as in CalleeRef.path, for CDN and snippet deliveries. */
      globalPaths: string[][];
      configArgIndex: number | null;
      keyArgIndex: number | null;
      /**
       * "later": the call changes an existing instance (addIntegration, lazyLoadIntegration);
       * "integration": the call builds an integration that an init takes (in its config or through a
       * later call); a site of its own only when not tied to an init, and then whether the SDK runs
       * and whether it records are decided by an init the scan does not show. Default "init".
       */
      role?: "init" | "later" | "integration";
      /** The shape applies only in files whose path ends with one of these (`*` within a name). */
      files?: string[];
      /** The shape does not apply when one of these files exists next to the matched call's file. */
      unlessFiles?: string[];
      /** The shape does not apply when the resolved config has (or may have) one of these keys. */
      unlessConfigKeys?: string[];
      /**
       * Machine field: the shape applies only when the resolved config has one of these keys
       * written with a value that is not undefined, null or "" (Microsoft UET's `clarityProjectId`
       * starts Microsoft Clarity). An unknown or opaque config does not count: the shape then does not apply.
       */
      whenConfigKeys?: string[];
      /**
       * Machine field: the property path in the config where the init lists the integrations it
       * takes (Grafana Faro's `instrumentations`). Absent: `integrations` (Sentry). Whether a recorder
       * integration is provably absent is read from this list (closed world, effective.ts).
       */
      integrationsAt?: string[];
      /**
       * Machine field: the shape loads its recorder only when the init's config has one of these
       * keys (Rollbar's snippet loads the replay bundle only for a `replay` key, or loads the URL under
       * `rollbarJsUrl`). When the config provably has none of them and no file that may run with the
       * init names one, the site has no replay concern: recording is impossible, as for an init that
       * takes no replay integration. Absent: the recorder does not depend on a config key.
       */
      recorderOnlyWithConfigKeys?: string[];
      /**
       * Machine field: the shape is matched beside another vendor's shape at the same call: one
       * call, two setups (a server `Sentry.init` with tracing on also starts the Sentry AI
       * integrations). It never takes the call from that vendor: later calls tie to the other
       * vendor's site, and a call only shapes of this kind match is a site of this vendor alone.
       */
      alongside?: true;
      /**
       * Machine field: packages of `importFrom` that run on either side (a framework SDK built for
       * the browser and the server). The setup the shape describes exists only on the server: a site
       * imported from one of these (or recognised by name only) counts only where the scan places
       * its file on the server; placed in the browser it is no site, and where the scan cannot place
       * it, what it exposes is at most "unresolved". The shape's other packages run on the server only.
       */
      eitherSide?: string[];
      /**
       * Machine field: the setup records only calls made through these libraries (the AI
       * integrations patch `ai`, `openai`, ...). A site counts only where the package that holds the
       * init's file (its nearest package.json), a package of the target it depends on, or the
       * workspace root lists one of them as a dependency; otherwise there is nothing to record.
       */
      needsDependency?: string[];
      /**
       * Machine field (with needsDependency): the versions of each library the setup is verified to
       * record, per range of the SDK's own version (KbDependencyPair). A site keeps its certainty only
       * when a library of needsDependency its package lists falls inside a row for the SDK version in
       * use; otherwise what it exposes is at most "unresolved" (lowered and shown, never hidden). A
       * version that cannot be read is inside no row. Absent: the name alone decides, as before.
       */
      pairs?: KbDependencyPair[];
      /**
       * Machine field: the only concerns a site of this shape has (a server SDK records no
       * session and captures no clicks). Every other concern of the vendor has no option for the
       * site, so no default of another shape's SDK reaches it. Absent: every concern of the vendor.
       */
      concerns?: Concern[];
      /**
       * Machine field: the shape applies only when the resolved config has (or may have) one
       * of these keys (a per-call telemetry setting, the only place a per-call SDK records anything).
       * A call that leaves every key out is no site; the shapes that `governs` it count it.
       */
      onlyConfigKeys?: string[];
      /**
       * Machine field: a global setup whose default reaches the calls of
       * `shapes` (of `vendor`; absent: this vendor). Its settings keep their certainty only while a call
       * it reaches exists where the setup may run: a call leaving the shape's `onlyConfigKeys` out, or
       * writing that key as a literal object without `off` (a property path under the key and its
       * value). With none (every call passes its own setting the scan cannot settle, or no call), the
       * site is at most "unresolved".
       */
      governs?: { vendor?: string; shapes: string[]; off?: { property: string[]; value: string | number | boolean | null } };
      /**
       * Machine field, on a role "integration" shape: the init adds this integration by itself
       * when its own options call for it (a replay sample rate set), so the integration's absence from
       * a literal integration list proves nothing about recording; the init's options decide it.
       */
      addedByInit?: true;
      /**
       * Machine field: where the init writes the name of the instance it creates, as the calls that
       * name instances list it (a tracker id: `newTracker('sp1', ...)` argument 0; an app key in the
       * config: argument 0, property `app_key`). Read only for calls that name the instances they act
       * on (instancesArgIndex, KbCommand.instanceSuffix, KbCommand.instanceFirst).
       */
      instanceId?: { argIndex: number; property: string[] };
      /**
       * Machine field, on a role "later" shape: the argument that lists the names of the instances
       * the call acts on (`enableFormTracking(config, ['sp1'])`); absent or undefined there, the call
       * acts on every instance. A call with a written list is tied only to the inits whose instanceId
       * is listed; a list or a name the scan cannot settle leaves the call untied (at most unresolved).
       */
      instancesArgIndex?: number;
      /**
       * Machine field, on a call shape: functions in the config that the SDK calls with the instance
       * the init sets up (PostHog's `loaded`, called with the instance as parameter 0). `property` is
       * the function's path in the config, `paramIndex` the parameter that is the instance. Inside such
       * a function a call on that parameter is read as a call on the instance the init's callee is
       * called on (`posthog.init(...)`: `posthog`), so it is found, tied and judged as that call is.
       */
      instanceCallbacks?: { property: string[]; paramIndex: number; evidence: KbEvidence[] }[];
    }
  | {
      kind: "jsx";
      exportNames: string[];
      configProp: string | null;
      keyProp: string | null;
      /** The shape applies when this prop is present, and then wins over shapes without it. */
      requiredProp?: string | null;
      /**
       * Machine field: the component takes its options as separate props (`<C trackLinks sessionReplay={{ ... }} />`),
       * so the element's props, read in order, are the site's config: each prop a key, a spread prop merged
       * where it resolves to an object and otherwise an unknown part (configProp is then null).
       */
      configFromProps?: true;
      /**
       * Machine field: the component injects this vendor script, which the vendor serves without a version,
       * and the script reads the component's options. The init runs in that script: it is delivered as the
       * vendor's CDN script (its latest), never read at the package's version.
       */
      loadsScript?: { url: string; evidence: KbEvidence[] };
    }
  | {
      kind: "script-src";
      /** URL globs: `*` is any run of characters; matched against the src without its scheme and without a query or fragment. */
      urlPatterns: string[];
      /** How the script delivers the SDK; absent: decided from the URL (a version segment gives cdn-versioned, else cdn-latest). */
      delivery?: Delivery;
      /** Machine field: the only concerns a site of this shape has, as for a call shape (a delivery whose config the scan does not read). */
      concerns?: Concern[];
      /**
       * Machine field: a script served from any host (a self-hosted loader) is this shape's only when the
       * element carries every one of these `data-*` attributes; a relative source then matches as served
       * from the page's own host, and a Loader Script site of it takes the element's `data-*` attributes
       * (named without `data-`) as its config.
       */
      attributes?: string[];
      /**
       * Machine field, only with `attributes`: the shape does not take an element that carries one of
       * these settings (`data-<key>`, named without `data-`), as a call shape's `unlessConfigKeys` reads
       * its config: another product's tag that carries the same required attribute writes them.
       */
      unlessConfigKeys?: string[];
    }
  /**
   * Machine field: a snippet that hands the SDK its settings by assigning an object to a
   * global (`NREUM.init = { ... }`, `window._rollbarConfig = { ... }`). The assigned object is the
   * site's config. A path is matched with `window`, `globalThis` or `self` in front or none; a
   * one-part path also matches a `var` declaration at a script's top level. The root name must not
   * be a binding of a function, a parameter or an import.
   */
  | {
      kind: "assign";
      globalPaths: string[][];
      /** As for a call shape: the only concerns a site of this shape has. */
      concerns?: Concern[];
      /** As for a call shape: the config keys without which the shape loads no recorder. */
      recorderOnlyWithConfigKeys?: string[];
    }
  /** Every needle must be present in one block's code (or, for a snippet inside a string, in one literal). */
  | {
      kind: "snippet";
      needles: string[];
      /** Machine field: the only concerns a site of this shape has, as for a call shape. */
      concerns?: Concern[];
    }
  /**
   * A hook module Node loads before the app (`node --import <m>`, `-r <m>`, also inside
   * NODE_OPTIONS), read from package.json scripts and deployment files, never from source. `flags`: the
   * flags that can load it (a module the package exports for the `import` condition only cannot be
   * loaded with `-r` / `--require`); `since`: the first version of the shape's package that has it.
   */
  | { kind: "preload"; modules: string[]; flags: ("import" | "require")[]; since: string | null };

export interface KbInitShape {
  id: string;
  shape: string;
  importFrom: string[];
  /** A draft may describe the index in prose; `match` holds the machine form. */
  configArgIndex: number | string | null;
  configProp?: string | null;
  keyProp?: string | null;
  notes?: string;
  match?: InitShapeMatch;
}

/** Machine form of where an option sits in code (added at import). Consumed by the effective configuration. */
export type OptionLocator =
  /** A property path inside the config of an init shape (or of an integration shape). */
  | {
      in: "init-config";
      shapeId: string;
      property: string[];
      /**
       * Machine field: keys the SDK reads in place of `property`'s first key, tried before it in
       * this order; the first one written (not absent, not undefined) wins whole, and the option is read
       * at the rest of `property` inside it (AI SDK 7.x reads `telemetry ?? experimental_telemetry`:
       * property `["experimental_telemetry", "recordInputs"]`, firstOf `[{ key: "telemetry", since:
       * "7.0.0" }]`). `since`: the first version of the defaults package that reads the key; an older
       * version reads only `property`. Where the scan cannot tell which key the SDK takes (a version not
       * known, a key that may be unset or null), every reading it may take is kept, so the value that
       * shows the most is never dropped.
       */
      firstOf?: { key: string; since?: string }[];
      /**
       * Machine field: paths the SDK reads, in this order, when what is read before them is unset or
       * null (Rollbar 3.x reads `scrubTelemetryInputs ?? replay.maskAllInputs`). `since`: the first
       * version that reads the path; an older version reads only what comes before it. Where the
       * version is not known, the path's reading is kept beside the reading without it; where what is
       * read first may hold a value the scan cannot read, the path's values may be replaced by it
       * (PathRead.shadowed), so a value read there is never more certain than that value.
       */
      orElse?: { path: string[]; since?: string }[];
    }
  /**
   * A property path inside an argument of a later call (set_config, ...). `method` is the path after
   * the instance root joined with "." (`getReplay.start`, `set_config`); argIndex null or an empty
   * property: the call itself (its presence), unless `value` asks for the argument itself.
   */
  | {
      in: "later-call";
      method: string;
      argIndex: number | null;
      property: string[];
      /**
       * The call counts only when it is made on the instance one of these init shapes returns (the
       * shape's export or global path, then `method`): `replay.flush()` on a replay integration,
       * not the namespace's own `flush()`.
       */
      onShapes?: string[];
      /** Machine field: with an empty property, the argument at argIndex itself is the value (`twq('set', name, 'false', id)`). */
      value?: true;
      /**
       * Machine field: the SDK reads the value this call sets at each send, not once at init, so
       * a call that runs on load unconditionally holds for the whole run wherever it is written (the X
       * Pixel's `disableForPixel` set, read at every send). Without it, a later call's value leaves the
       * default in effect until the call runs. The evidence shows where the SDK reads it.
       */
      wholeRun?: { evidence: KbEvidence[] };
      /**
       * Machine field: the call holds for the init only when it runs before it (a Google tag
       * consent default: gtag.js runs its queued commands in order, and a default set after
       * `config` does not hold for what `config` sends). A call of this method on load, with no
       * condition, from a file loaded with the init, is tied to the init when it runs before it, never
       * when it runs after it (then it is an untied mention, which can only lower certainty); a tied
       * call's value holds for the whole run. Every later-call locator of the vendor with this method
       * is read so. The evidence shows the order rule.
       */
      before?: { evidence: KbEvidence[] };
      /**
       * Machine field: the call acts only on the instance whose key the argument at `argIndex` names
       * (the X Pixel's `twq('set', name, 'false', pixelId)` switches off only that pixel). A call
       * naming another key is not this init's; a call whose named key, or the init's key, the scan
       * cannot read may be either, so its value is unknown for this init. A call with no such argument
       * is left to the option's own reading. The evidence shows the SDK keeping the value per key.
       */
      forKey?: { argIndex: number; evidence: KbEvidence[] };
    }
  /** A property path inside the config of an integration call named by its export (empty: its presence). */
  | { in: "integration"; exportName: string; property: string[] }
  /** A marker on an element (class or attribute). */
  | { in: "marker"; marker: string };

/** The eight "who decides" kinds. */
export type DecidedByKind =
  | "code-only"
  | "code-wins"
  | "dashboard-wins"
  | "dashboard-wins-if"
  | "both-must-allow"
  | "either-enables"
  | "most-restrictive"
  | "dashboard-only";

export interface DecidedByRule {
  kind: DecidedByKind;
  /** For dashboard-wins-if: the option id whose presence lets the dashboard win. */
  ifOption?: string;
  /**
   * Machine field, for dashboard-wins-if: the dashboard wins when `ifOption` is exposed (its written
   * value or, unset, its default is risky), the code when it is protected; otherwise the code's value
   * at most "unresolved". Without it, any written value of `ifOption` lets the dashboard win. For a
   * switch that is on by default (a remote-settings fetch the code can turn off).
   */
  ifExposed?: true;
}

/** Small vocabulary of risky values. */
export type RiskyPredicate =
  | { op: "equals"; value: string | number | boolean | null }
  | { op: "not-equals"; value: string | number | boolean | null }
  | { op: "greater-than"; value: number }
  | { op: "non-empty" }
  | { op: "unset" }
  | { op: "broad-selector" }
  /** A selector string that is not broad (SR-001): a mask list narrower than the page leaves the rest
   * recorded. */
  | { op: "narrow-selector" }
  /**
   * A block selector string that selects no image (SR-003): no comma-separated part is
   * `img`, `*` or a broad selector, so every image is recorded.
   */
  | { op: "misses-images" }
  | { op: "broad-url-match" }
  /** An integration present, a later call made, an option set to anything. */
  | { op: "present" }
  /**
   * An object whose member at `path` is the literal `value` (PostHog `capture_performance: {
   * network_timing: true }`). Any other object is not decided by this predicate (null); a
   * non-object value is false (the option's other predicates read it).
   */
  | { op: "member-equals"; path: string[]; value: string | number | boolean | null }
  /**
   * A list (Bugsnag `enabledBreadcrumbTypes`; identity cookie lists): a list with an element
   * equal to one of `values`. A list of literals holding none of them is false; an element the scan
   * cannot read (a spread, an expression) leaves it undecided (null); a value that is no list is false
   * (the option's other predicates read it: `null` meaning every type, an absent key).
   */
  | { op: "includes"; values: (string | number | boolean | null)[] }
  /**
   * A list (Sentry `maskAttributes`) that lacks one of `values`: true when one of them is
   * not among its literal elements; false when it holds every one; undecided (null) when one is
   * missing from the elements read and an element the scan cannot read may be it. A value that is no
   * list is false (the option's other predicates read it).
   */
  | { op: "omits"; values: (string | number | boolean | null)[] };

export type KbAppliesTo =
  /**
   * `packages` (machine field): the row applies only when the package that holds the defaults
   * (KbLookupKey.defaultsPackage) is one of these, for a vendor whose packages number apart (a 2.x-3.x
   * client, a 4.x client, a server SDK). Absent: every package of the vendor.
   */
  | { kind: "semver"; range: string; packages?: string[] }
  | { kind: "delivered-script"; checked: string }
  | { kind: "dashboard" };

export interface KbDefault {
  versions: string;
  value: unknown;
  checkedVersions: string[];
  status: KbStatus;
  evidence: KbEvidence[];
  notes?: string;
  appliesTo?: KbAppliesTo;
  /** The machine value when `value` is prose. */
  machine?: string | number | boolean | null;
  /**
   * Machine marker: the option does not exist, or the SDK ignores it, in this row's versions. A
   * value written in code there has no verified effect (the version-range class reports it at most
   * "unresolved"); the row's own value is what the SDK does with nothing written.
   */
  absent?: true;
  /**
   * Machine marker: this row's list is added to a list written in code, never replaced by it
   * (Sentry's selector options): the SDK uses both.
   */
  appended?: true;
}

export interface KbDashboard {
  canSet: boolean;
  precedence: string;
  evidence: KbEvidence[];
  rule?: DecidedByRule;
  /**
   * Machine field: how the SDK combines this option with the project setting it fetches, read at the
   * SDK's source. Only an option that has it takes a fetched project setting (`--resolve-remote`);
   * one without it stays "dashboard" when the settings are fetched.
   */
  combine?: KbCombine;
}

/**
 * How code and a fetched project setting combine (KbDashboard.combine):
 * - code-wins-per-field: the value written in code wins; unset, null or undefined in code (or a value
 *   outside `valid`), the project's field decides (the SDK reads `code ?? project`), and the field
 *   absent, `absent` does ("sdk-default": the SDK's own default);
 * - or: either side true turns it on; the project's field decides only where code leaves it unset;
 * - remote-toggle: the project's `field` is the on/off switch itself (false: off).
 */
export interface KbCombine {
  kind: "code-wins-per-field" | "or" | "remote-toggle";
  /** Path in the fetched response, dot-separated (e.g. sessionRecording.masking.maskAllInputs). */
  field: string;
  /** The value the SDK acts on when the field is absent or null: "sdk-default" or a JSON value. */
  absent?: unknown;
  /** The first version of the package that reads the field this way. */
  since: string;
  /**
   * The value at which the SDK records no session (a sample rate of 0): recording off, wherever the
   * SDK reads the project's settings at all (the remote-toggle row's `since`). Before `since` the SDK
   * acts on the project's value alone; from `since` the code's own value wins where it is written.
   */
  off?: unknown;
  /**
   * The values the SDK takes from code (a code-wins-per-field row whose SDK validates them, a sample
   * rate): a number in [min, max], text read with parseFloat. Any other written value the SDK discards
   * and takes the project's, as it does a written null or undefined.
   */
  valid?: [number, number];
  /**
   * A value written null or undefined (it falls through) where the project's field is absent too: the SDK
   * builds the object it reads the field from only where a field under `group` (another code-wins-per-field
   * row whose field starts with it) is written in code with a value that does not fall through, or is
   * present in the project's settings, and then takes `built`; otherwise the written value reaches the
   * recorder as written, where it acts as `acts` (posthog-js copies every written session_recording option
   * into the recorder's options; rrweb masks every input only for `true`).
   */
  passThrough?: { group: string; built: unknown; acts: unknown; evidence: KbEvidence[] };
  evidence: KbEvidence[];
}

export interface KbOption {
  id: string;
  concern: Concern;
  where: string;
  type: string;
  defaults: KbDefault[];
  riskyValues: unknown[];
  effect: string;
  dashboard: KbDashboard;
  gate?: unknown;
  notes?: string;
  locate?: OptionLocator[];
  risky?: RiskyPredicate[];
  /** For config.remote options: the concerns this setting hands to the dashboard. */
  opens?: Concern[];
  /**
   * Machine field: option ids that must all be exposed (by their own risky predicates) for this
   * option to matter (`networkCaptureBodies` acts only on the URLs a non-empty
   * `networkDetailAllowUrls` lists). While one of them does not hold, this option's default is not in
   * play and a risky value written for it is reported at most "unresolved" (written values are never
   * dropped); while one cannot be told, at most as certain as that one.
   */
  activatedBy?: string[];
  /**
   * Machine field: the option exposes nothing in its concern by itself; it only
   * activates the options that name it in `activatedBy` (a URL allow list that selects the requests
   * whose bodies another option captures; automatic capture, which sends element text only while a
   * text option allows it). The combination leaves it out of the alternatives; its value still
   * decides their activation, and it is named in `exposedBy` beside an option it activates that
   * exposes the concern. Its `risky` predicates say when it is on.
   */
  activatesOnly?: true;
  /**
   * Machine field: a value written for the option is never a finding's own location. It makes a
   * default that the init sets in motion apply (tracing that turns on default AI integrations, a flag
   * their defaults read): a finding whose exposure it is named in (`exposedBy`) sits where the
   * default takes effect, at the init call, unless an exposing option without this field is written
   * in code, and every written value of such an option is given as a related location.
   */
  relatedOnly?: true;
  /**
   * Machine field (as Smartlook `record()` needs): the option only ever exposes. Its
   * risky values unmask one part of its concern that the SDK masks by default (e-mail addresses or
   * digits inside page text); its other values, written or default, leave the rest of the concern
   * undecided, so they never make the concern protected: such a value reads as "unknown" and does not
   * decide a concern another option of it decides (as an unknown nobody wrote, OptionEval.weak).
   */
  exposesOnly?: true;
  /**
   * Machine field: a default that is the event data the product exists to collect (an autocapture
   * plugin's clicked-element text, the page URL it sends), for nearly every user of it. It is kept out
   * of its concern, so no rule reports it, and the inventory header lists it on every init it applies
   * to while it is exposed (or the dashboard decides it). Such an option is located only where code
   * can write a value that turns the default off (Braze's device property allow list): its only risky
   * predicate is then `unset`, so no written value is risky and none is dropped; a written value
   * decides, and the header does not list it.
   *
   * `{ item }`: a header item of its own, for a setting no rule judges and no concern
   * used for judgement holds (Datadog React Native's touch positions). It takes no part in the concern
   * it is filed under; the header lists it as `item` whenever its value is risky: the value written in
   * code, else its default (or the dashboard's). A written risky value is shown, never dropped.
   */
  listed?: true | KbListedItem;
  /**
   * Machine field (ER-006): the option acts only when the init runs in the browser (the
   * browser build of a package that also runs on Node: Rollbar's network body options do nothing in
   * its server build). On an init the scan places on the server, the default is not in play and a
   * risky value written for it is at most "unresolved"; on an init it cannot place, the option exposes
   * at most "unresolved" (ReadingMode.runsIn).
   */
  onlyInBrowser?: true;
  /** Machine field (ER-001 and ER-005): when the option acts, per init version (a version no row covers is not
   * known). */
  exposedWhen?: KbWhenRow[];
  /** Machine field (ER-002): when the request data the option attaches carries headers or cookies (which, per
   * group: KbWhenRow.parts), and how they are copied. */
  headersWhen?: KbWhenRow[];
  /** Machine field (ER-002 and ER-005): the kind of event data an option of event.payload adds. */
  payloadKind?: KbPayloadKind;
  /** Machine field (ER-003): what a dashboard-side scrubbing option removes on the vendor's server. */
  scrubs?: KbScrubs;
  /** Machine field (ER-003): the key names an SDK option makes the SDK redact before sending. */
  redacts?: KbRedacts;
  /** Machine field: versions in which this option is not applied while another option is exposed. */
  inertWhen?: KbInertWhen[];
  /**
   * Machine field: the change that protects this option's concern, as the Fix line says it ("set
   * session_recording.maskTextSelector: '*'"), naming the option as code writes it and the value;
   * with the evidence that the option takes that value. Absent: the Fix line stays the rule's
   * vendor-neutral sentence (an option name without evidence is never printed).
   */
  fix?: KbFix;
  /**
   * Machine field (SR-021): what an element this option's selectors match keeps out of the recording
   * beyond the option's own concern, for that element and every descendant. A block list (concern
   * replay.media) records a matched element as an empty placeholder of the same size, so its text is
   * not recorded either: such an option protects replay.text, and a rule that asks whether an
   * element's text is masked reads its selectors beside the mask lists. Only options whose value is a
   * selector string or list carry it; written with the evidence that the matched element's content is
   * not recorded.
   */
  protects?: KbOptionProtects;
  /**
   * Machine field: a verified risky default of this option is reported by the
   * concern's rule although code writes nothing (automatic matching that reads input values from the
   * page). Without it, a rule that reports written values only leaves the default to the header.
   */
  reportDefault?: true;
  /**
   * Machine field: what the terminal's Sends line says for a finding this option exposes (KbOptionSends):
   * a clause it adds, or the sentence in place of the rule's.
   */
  sends?: KbOptionSends;
  /**
   * Machine field: the init shapes at whose sites the option exists. A vendor whose shapes take
   * different settings for one concern (a function wrapper with an off switch beside a client wrapper
   * with none) keeps each option at its own shapes. Absent: every shape that has the concern.
   */
  shapes?: string[];
  /**
   * Machine field: an environment variable that can change the option's
   * value. Its value is not visible from code, so a state the variable can change is at most
   * "unresolved"; only a direction the variable cannot override decides at the setting's own certainty.
   */
  envOverride?: KbEnvOverride;
}

/** The Sends line's words for a finding an option exposes (KbOption.sends). */
export interface KbOptionSends {
  /** A clause the line adds ("the tag hashes each value in the browser before sending"). */
  clause?: string;
  /**
   * The sentence in place of the rule's ({vendor} is the vendor's name), where the rule's words
   * would misname what holds the data (a gateway that keeps requests in its own logs exports no
   * telemetry).
   */
  sentence?: string;
}

/** Machine field: an environment variable that changes an option's value (KbOption.envOverride). */
export interface KbEnvOverride {
  /** The variable's names, as the SDK reads them. */
  names: string[];
  /**
   * Which values written in code the variable can override: every value ("any"), only the risky ones
   * (the variable can only turn the concern off, "risky"), or none (code wins, "none").
   */
  overridesWritten: "any" | "risky" | "none";
  /** The variable changes what holds when code writes nothing. */
  overridesDefault: boolean;
  /** What the variable does, in a few words ("TRACELOOP_TRACE_CONTENT=false turns content off"). */
  text: string;
  evidence: KbEvidence[];
}

export interface KbOptionProtects {
  concerns: Concern[];
  evidence: KbEvidence[];
}

export interface KbFix {
  /** Lower-case imperative, no final full stop; contains the option's own name (the id's last part). */
  do: string;
  /**
   * The value to write, as JavaScript source (`true`, `'*'`), when `do` is "set <name>: <value>":
   * the JSON output's machine-applicable edit replaces a literal written for the option with it.
   * Absent when the fix is not one value (adding to a list, removing entries).
   */
  set?: string;
  evidence: KbEvidence[];
}

/** One test on an init's config: a property path from the config's root. */
export interface KbConfigTest {
  path: string[];
  equals?: string | number | boolean | null;
  notEquals?: string | number | boolean | null;
  /** true: the property is written (any value); false: it is not. */
  present?: boolean;
}

/**
 * For init versions in `versions`, the option acts when any group of tests holds in full; a row with
 * no group says the option does nothing in those versions. An unverified row never decides.
 */
export interface KbWhenRow {
  versions: string;
  anyOf: KbConfigTest[][];
  /**
   * Machine field (kb/overlay): the row applies only at an init whose defaults package is one of these,
   * read at that package's own version (a package on its own version line, KbPackage.versionLine).
   * Absent: every package of the vendor except one on its own version line.
   */
  packages?: string[];
  /** headersWhen only: how the SDK copies what it attaches in these versions. */
  copy?: "verbatim" | "filtered";
  /**
   * headersWhen only (required there when `anyOf` has groups): what each group of `anyOf`, at the
   * same index, makes the SDK attach when it holds; a message names only the parts whose group holds.
   */
  parts?: KbAttachedPart[][];
  status: KbStatus;
  evidence: KbEvidence[];
  notes?: string;
}

/**
 * A library a setup records calls of (InitShapeMatch.pairs): the library's versions the SDK is verified
 * to patch, for a range of the SDK's own version. Both sides decide: outside either range, nothing is
 * known to be recorded.
 */
export interface KbDependencyPair {
  /** A name of the shape's needsDependency. */
  dependency: string;
  /** The SDK's own versions (the init package's) this row covers. */
  sdkVersions: string;
  /** The library's versions the SDK patches there. */
  versions: string;
  status: KbStatus;
  evidence: KbEvidence[];
  notes?: string;
}

/** A part of a failed request's data an SDK attaches to an error event (KbWhenRow.parts). */
export type KbAttachedPart = "request-headers" | "response-headers" | "cookies";
export const KB_ATTACHED_PARTS: readonly KbAttachedPart[] = ["request-headers", "response-headers", "cookies"];

/** The kind of event data an option of event.payload adds. */
export type KbPayloadKind = "request-data" | "console-output";

/**
 * What an SDK option redacts before sending (ER-003; a redacted-keys list option): a list written in
 * code replaces the default list (never added to it); a name matches exactly, ignoring case; only keys in
 * the event fields listed are redacted. A regular expression in a written list may redact other names too
 * (the scan does not apply it), and a list written as an expression redacts nothing the scan can rely on.
 */
export interface KbRedacts {
  /** The event fields redacted (as in KbDataCall.eventField). */
  eventFields: string[];
  /** The names redacted when code writes no list: the SDK's default list. */
  defaultKeys: string[];
  /** The init versions in which defaultKeys is verified (a range); outside them the default is not known. */
  versions: string;
}

/** What the vendor's server scrubs by default (a dashboard-side option). */
export interface KbScrubs {
  /** Lower-case snippets: a key whose lower-cased name contains one is scrubbed. */
  keySnippets: string[];
  /** The event fields scrubbed (as in KbDataCall.eventField). */
  eventFields: string[];
}

/**
 * While `option` is exposed (its risky value `value`) on an init version in `versions`, this option is
 * not applied: its concern is exposed as certainly as `option` is (Sentry `maskAttributes` while
 * `maskAllText` is false, 7.73.0-10.50.0).
 */
export interface KbInertWhen {
  option: string;
  value: string | number | boolean | null;
  versions: string;
  status: KbStatus;
  evidence: KbEvidence[];
  notes?: string;
}

/** A concern a marker opens up for its element, and from which SDK versions (absent: every version). */
export interface KbExposes {
  concern: Concern;
  versions?: string;
}

/**
 * A call on the vendor's SDK that carries the user id, profile fields or event data, at an argument
 * and a property path inside it (ID-001, ID-002, ER-002, ER-003). An unverified row is reported at
 * most "unresolved".
 */
/** KbOption.listed as a header item of its own: the text the header lists it as. */
export interface KbListedItem {
  item: string;
}

export interface KbDataCall {
  /** The callee path after the vendor's package or global root, joined with "." (`identify`, `people.set`). */
  method: string;
  /**
   * Machine field: the call is made on this global path, a queue the vendor's snippet defines
   * (Microsoft UET's `window.uetq.push(...)`); its root then counts as one of the vendor's globals and
   * only calls on it match. Absent: any of the vendor's packages or global roots.
   */
  global?: string[];
  /**
   * `llm-content`: the call sends the text a language model was given or returned (prompt,
   * response) at the argument and property, as an AI event of its own (AI-001), unless one of
   * `withheldWhen` holds.
   */
  carries: "user-id" | "user-traits" | "event-data" | "llm-content";
  argIndex: number;
  /** A property path inside the argument; empty for the argument itself. */
  property: string[];
  /**
   * A call written as (name, value): the index of the argument that is the key name (event data, or a
   * profile field set on an object that a later call sends, as Amplitude's `Identify#set`).
   */
  nameArgIndex?: number;
  /**
   * Machine field: how the names of the fields this call sets are read, where they are not simply
   * the keys of the object at the argument and property (KbCallFields).
   */
  fields?: KbCallFields;
  /**
   * Machine field (integration step three), on a (name, value) row: the calls that send the object
   * the (name, value) calls collect, with the argument that takes it, as the user's profile (`user`,
   * Amplitude `identify`) or as a group's (`group`, `groupIdentify`). An object that only `group`
   * calls are seen to send describes a group and never feeds the user's profile (identity.traits).
   */
  sentBy?: { method: string; argIndex: number; as: "user" | "group" }[];
  /** event-data: the event field the data lands in (`extra`, `contexts`, `breadcrumbs.data`, `properties`). */
  eventField?: string;
  /** event-data: the call reports an error or attaches data to error reports (ER-002). */
  errorReport?: boolean;
  /** The init versions in which the call exists (absent: every version the vendor's rows cover). */
  versions?: string;
  /**
   * Machine field: the SDK keeps only these keys of the object at the argument and property
   * and drops the rest (Elastic's `setUserContext` keeps id, username and email), so the rules read
   * only these. Absent: every key is kept.
   */
  keepsKeys?: string[];
  /**
   * Machine field: the call is this package's API (a server SDK's `identify({ ... })`), so it
   * applies only to a call whose callee is imported from one of these packages (or a subpath), never
   * to a global or another package of the vendor. Absent: every call of the vendor.
   */
  packages?: string[];
  /**
   * Machine field: option ids of the vendor, each `activatesOnly`, that must all hold at the
   * call's init for the call to send anything to the vendor (a plugin the init takes, an event
   * processor passed to it, a project setting the dashboard holds). Read as KbOption.activatedBy is:
   * while one is provably off at the init, the call sends nothing and is not read; while one cannot be
   * told, or the dashboard decides it, a hit is at most as certain as that (CallSite.activation).
   * Absent: the call sends whenever it is made.
   */
  activatedBy?: string[];
  /**
   * Machine field, on an `llm-content` row: the values that make the SDK leave the content out of
   * what the call sends (a privacy switch the call takes, one on the client passed to it). Each is
   * read at its argument and property: written equal to `equals`, the content is left out (no
   * finding); written otherwise, it is sent as written. Not written: `default` is the value the SDK
   * reads (verified with the row); with no default, the value is not known. A value the scan cannot
   * settle never leaves the content out: the finding stays, at most "unresolved".
   */
  withheldWhen?: KbWithheldWhen[];
  /**
   * Machine field: the argument is a context that may hold several kinds of subject. When its `key`
   * is written as `value`, every other property is one kind's own context, and only the one named
   * `userKey` describes the user: the rules read that context's keys (another kind's attributes
   * describe that subject, never the user's profile). Written otherwise, the argument is read whole.
   */
  multiKind?: { key: string; value: string; userKey: string };
  status: KbStatus;
  evidence: KbEvidence[];
  notes?: string;
  /**
   * The SDK sends a transform of the value, not the value: "sha256", an unsalted SHA-256 hash computed
   * in the browser (ID-001 reports such an identifier as a note).
   */
  sentAs?: "sha256";
}

/** A value that makes the SDK leave an `llm-content` data call's content out (KbDataCall.withheldWhen). */
export interface KbWithheldWhen {
  argIndex: number;
  property: string[];
  equals: boolean;
  /** The value the SDK reads when the property is not written; absent: not known (another object's setting). */
  default?: boolean;
  /** What the value is, in plain words (for the finding's text). */
  what: string;
}

/** How an option a data call waits for (KbDataCall.activatedBy) stands at one init (ResolvedInit.activators). */
export interface ActivatorState {
  state: SettingState;
  certainty: Certainty;
  /** What the state rests on, in plain words (an integration not taken, a value written, a default). */
  reason: string;
}

/** The kinds of direct identifier ID-002 reports. */
export type TraitKind = "email" | "phone" | "name" | "ip";

/**
 * How a data call names the fields it sets (KbDataCall.fields): one reading of a call's fields, with
 * three inputs. By default a field is a key of the object at the argument and property.
 */
export interface KbCallFields {
  /**
   * The call sets one field on what the SDK sends itself. A string: the field its method names
   * (`setEmail` sets `email`), whose value is the argument at argIndex, read as an object with this
   * one key. `true`, with nameArgIndex: the field its name argument names (`setTrait('email', v)`),
   * read as a keyed field is, never as one collected on an object that another call sends.
   */
  sets?: string | true;
  /**
   * The vendor's own short field names this call reads as direct identifiers (`em` an email
   * address, `ph` a phone number, `fn` a first name), with the evidence that the vendor reads them so.
   * ID-002 matches them only in this vendor's calls (exact after normalising; an unverified list is
   * not used), beside the shared name lists.
   */
  names?: KbFieldNames;
}

/** A vendor's own short field names for direct identifiers (KbCallFields.names). */
export interface KbFieldNames {
  names: Record<string, TraitKind>;
  status: KbStatus;
  evidence: KbEvidence[];
}

export interface KbMarker {
  name: string;
  kind: string;
  effect: string;
  status: KbStatus;
  evidence: KbEvidence[];
  notes?: string;
  /**
   * Machine field: the concerns this marker keeps out of the recording for the element it is on and
   * every descendant. A rule reads it from element facts (a marker on `<html>` or `<body>` covers the
   * page). A marker whose status is unverified never decides: it can only lower certainty.
   */
  protects?: Concern[];
  /** Machine field (SR-032): concerns the marker does not keep out (it acts only on other collection). */
  noEffectOn?: Concern[];
  /** Machine field (AC-002): concerns the marker opens up for its element. */
  exposes?: KbExposes[];
  /**
   * Machine field (SR-033): the SDK checks only that the attribute is there, never its value, so a
   * value written to mean "off" (`"false"`) still opens up what `exposes` names.
   */
  valueIgnored?: true;
  /**
   * Machine field: option ids of the vendor, each `activatesOnly`, that must all hold at the init the
   * element is tied to for the marker to act (a click marker that acts only while the switch that installs
   * its listener is on). Read as KbDataCall.activatedBy is: while one is provably off there, the marker does nothing
   * and gives no hit; while one cannot be told, or the dashboard decides it, a hit is at most as certain
   * as that.
   */
  activatedBy?: string[];
  /**
   * Machine field: the HTML elements the SDK reads the marker on (the clicked element's closest
   * `button` or `a`). On another HTML element it does nothing and gives no hit; on a component (a
   * capitalised or dotted tag) the element it renders is not read, so a hit there is at most
   * "unresolved". A marker whose value the SDK requires to be non-empty also gives no hit when the
   * value is written empty.
   */
  onElements?: string[];
}

export interface KbRegion {
  hostPattern: string;
  /** Derived at import: the hosts the row names (empty for rows that name none). */
  hosts?: string[];
  /**
   * The values of the vendor's site setting that select this region, written exactly so (Datadog's
   * `site: "datadoghq.eu"`): a site is not a host, so the host patterns never match it. Each value is
   * quoted in the row's own evidence (src/kb/schema.ts).
   */
  siteValues?: string[];
  region: string;
  status: KbStatus;
  evidence: KbEvidence[];
  notes?: string;
}

export interface KbKey {
  name: string;
  /**
   * A regular expression for the key's shape; null when the vendor documents no recognisable shape
   * (never matched). Never empty or zero-width (src/kb/schema.ts keyPatternProblem).
   */
  pattern: string | null;
  publicByDesign: boolean | null;
  status: KbStatus;
  evidence: KbEvidence[];
  notes?: string;
  /** Read by OW-001. */
  payloadFields?: string[];
  /**
   * The environment variables the vendor's SDK reads this key from (evidence per name). A value
   * assigned to one of them on a line of a deployment file is a key fact whatever its form; only a
   * verified row decides, and only for a key that is not public by design.
   */
  envVars?: KbKeyEnvVar[];
  /**
   * The options of the vendor's inits that carry this key. A literal written at one of them, in an
   * init tied to the vendor, is a key fact whatever its form; only a verified row decides, and only
   * for a key that is not public by design.
   */
  initOptions?: KbKeyInitOption[];
  /**
   * Machine field: the part of a match of `pattern` that the vendor issues (a capture group) and
   * the shape it always has. A match whose part does not have that shape is a placeholder
   * (`https://xxx@...`), not a key. Only a verified row decides.
   */
  issuedPart?: KbIssuedPart;
}

/** An environment variable the vendor's SDK reads a key from (KbKey.envVars). */
export interface KbKeyEnvVar {
  name: string;
  status: KbStatus;
  evidence: KbEvidence[];
  notes?: string;
}

/** An init option that carries a key (KbKey.initOptions). */
export interface KbKeyInitOption {
  /** The vendor's init shapes (KbInitShape.id) the option belongs to. */
  shapes: string[];
  /** The option's path in the init's config; empty: the init's key argument (the shape's keyArgIndex). */
  path: string[];
  status: KbStatus;
  evidence: KbEvidence[];
  notes?: string;
}

/** The issued part of a key (KbKey.issuedPart). */
export interface KbIssuedPart {
  /** The capture group of KbKey.pattern that holds the issued part. */
  group: number;
  /** A regular expression the whole part must match (`^[0-9a-f]{32}$`). */
  pattern: string;
  /**
   * True when the vendor also accepts keys of other shapes than the one it issues (a self-hosted
   * install that takes any key text from its configuration): a part without the shape is then not a
   * placeholder for that alone, and the key is read as an unverified one (filler, partial and
   * unverified checks of issuedPartState). Absent or false: a part without the shape is a placeholder.
   */
  otherShapes?: boolean;
  /**
   * A second part the vendor issues with the key, which is a secret (a DSN's password: the project
   * key's secret key): the capture group of KbKey.pattern that holds it and the shape it always has.
   * A URL-shaped key whose password is read and lacks this shape, or is an obvious filler, carries no
   * secret (secretReason): it is read as the public key it holds. The issued part's status and
   * evidence cover it.
   */
  secretPart?: KbSecretPart;
  status: KbStatus;
  evidence: KbEvidence[];
  notes?: string;
}

/** The secret part of a key (KbIssuedPart.secretPart). */
export interface KbSecretPart {
  /** The capture group of KbKey.pattern that holds the secret part. */
  group: number;
  /** A regular expression the whole part must match (`^[0-9a-f]{32}$`). */
  pattern: string;
  notes?: string;
}

export interface KbScrubbingHook {
  name: string;
  effect: string;
  status: KbStatus;
  evidence: KbEvidence[];
  notes?: string;
}

/**
 * frameworkInitFiles and frameworkEntries. A row counts as an entry point only when it is not
 * unverified, its framework's package is declared, `loadedBy` is "framework" or "sdk" (an init-file
 * row without it is a naming convention that counts only when reached), and every condition in
 * `requires` holds; a condition that cannot be decided means the row does not count.
 */
export interface KbFrameworkFiles {
  framework: string;
  files: string[];
  status: KbStatus;
  evidence: KbEvidence[];
  notes?: string;
  /** Where the file's code runs; "edge" is a server-side runtime of its own (Next.js Edge runtime). */
  side?: "client" | "server" | "both" | "edge";
  /**
   * A row whose files take their side from a directive (Next.js App Router): directive text -> side.
   * A file reached from such an entry is on the side of the nearest file on the import path (the
   * file itself first) that starts with one of these directives, else on the row's `side`.
   */
  directives?: Record<string, "client" | "server">;
  /** Who loads the file: the framework, the SDK's build plugin, or the user (a convention). */
  loadedBy?: "framework" | "sdk" | "user";
  /**
   * The function the file exports that the framework calls (Next.js `instrumentation.*`: `register`).
   * A dynamic import or `require()` of a literal path written in that function's own body loads with the entry: the
   * file it imports is reached, under the conditions around the import (src/reach/reach.ts). Only on a
   * row the framework loads.
   */
  entryFunction?: string;
  /**
   * Only with entryFunction: the runtimes the framework calls that function on, told apart by an
   * environment variable. An import in the function written under tests that leave only runtimes of
   * `needEntry` loads only when the project shows an entry on one of them (src/reach/reach.ts).
   */
  runtimes?: KbEntryRuntimes;
  requires?: FileCondition[];
  /** The condition in words, as the evidence states it (for people; `requires` is the machine form). */
  condition?: string;
}

/** KbFrameworkFiles.runtimes (Next.js `register` and `process.env.NEXT_RUNTIME`). */
export interface KbEntryRuntimes {
  /** The environment variable the framework sets to the runtime's name, read as `process.env.<env>`. */
  env: string;
  /** Every value the framework calls the function with. */
  values: string[];
  /** The runtimes an app may not use at all, each with what shows that it does. */
  needEntry: KbRuntimeEntry[];
}

export interface KbRuntimeEntry {
  /** One of `values`. */
  value: string;
  /**
   * Project files (globs, relative to the project) that run on this runtime. Such a file's own runtime, as the
   * framework reads it (an exported `runtime`, else the `runtime` of its exported `config`), keeps it there when it is
   * absent or one of `runtimeExports`; moves it off only as `leaveWith` says; any other value, or one not written as a
   * literal in the file, is not read either way (src/reach/reach.ts).
   */
  files: string[];
  /** `runtime` values that put a project source file on this runtime (`export const runtime = ...`, or `runtime` in an exported `config` object). */
  runtimeExports: string[];
  /** When a file of `files` whose runtime is another value leaves this runtime. Without it, no value moves it off. */
  leaveWith?: KbRuntimeLeave;
}

/**
 * KbRuntimeEntry.leaveWith: a file of `files` whose runtime is one of `runtimes` leaves the entry's runtime in a
 * project where every condition of `honoured` holds, stays on it where every condition of `ignored` holds, and is not
 * read either way otherwise (a version not read, a version between the two, a setting the scan does not read).
 */
export interface KbRuntimeLeave {
  runtimes: string[];
  honoured: FileCondition[];
  ignored?: FileCondition[];
}

/** Machine conditions on a framework row, evaluated per project directory (a package.json). */
export type FileCondition =
  /** The project's installed version of `name` satisfies `range`. */
  | { kind: "package"; name: string; range: string }
  /** A project file matching one of the globs contains `text` outside comments (present: true), or none does (present: false). */
  | { kind: "file-mentions"; files: string[]; text: string; present: boolean }
  /**
   * package.json scripts[script] contains `arg` as a word (present: true) or does not (present: false).
   * With `command`, the script must itself run that command (e.g. "next build"); a script that runs
   * something else (another script, a task runner) or is missing cannot be read and the condition is
   * undecided. An `arg` of the form NAME=value is undecided when the script assigns NAME another value.
   */
  | { kind: "script-arg"; script: string; command?: string; arg: string; present: boolean }
  /** Any one group of conditions holds in full. */
  | { kind: "any"; of: FileCondition[][] };

/** What lifts an SDK-wide or recording-wide off switch. */
export type KbGateLift =
  | { laterCall: string }
  /** An integration whose callee name starts with this text (case-insensitive). */
  | { integrationPrefix: string }
  | { option: string; predicate: RiskyPredicate };

/**
 * An init value that stops the SDK (scope "sdk": no rule applies except SH-003) or its recording
 * (scope "replay"). Outside `onlyPackages` / `onlyClientInitFiles` the same
 * value is shown as a condition, never as a gate. Only a literal value is a switch.
 */
export interface KbSdkGate {
  id: string;
  scope: "sdk" | "replay";
  target: { shapeIds: string[]; argument: "key" } | { shapeIds: string[]; option: string };
  /** Any matching predicate on the resolved value turns the init off. */
  when: RiskyPredicate[];
  /** Range of the defaults package (src/version/semver.ts) where the gate holds; an unknown version makes it a condition. */
  versions: string;
  onlyPackages?: string[];
  /** The gate holds for onlyPackages only in a client init file (a framework row with side "client"). */
  onlyClientInitFiles?: boolean;
  /**
   * Machine field: the SDK removed the switch after `versions` (the behaviour of an older major): on
   * a known version newer than them it does not hold, instead of being unknown. A version below
   * them, or an unknown version, still leaves it open.
   */
  removedAfter?: true;
  liftedBy?: KbGateLift[];
  /**
   * Machine field: the value is a condition on the scope, never an off switch. When it is written,
   * the text (what the value changes) is shown with the scope's findings; it never holds, never
   * makes the scope unknown and never changes a certainty.
   */
  condition?: string;
  status: KbStatus;
  evidence: unknown[];
  notes?: string;
}

/** The hosts OW-001 counts as the vendor's ingestion. */
export interface KbIngestionHost {
  host: string;
  /** A regular expression the request path must match; absent means any path. */
  pathPattern?: string;
  status: KbStatus;
  evidence: unknown[];
  notes?: string;
}

/**
 * Machine field: named constants a vendor package exports (a string enum such as
 * `ImagePrivacyLevel.MASK_NONE`), read as literals where code writes `<Export>.<MEMBER>` on a binding
 * imported from one of `packages` by that export name. Only members listed here resolve.
 */
export interface KbPackageConstant {
  packages: string[];
  export: string;
  members: Readonly<Record<string, string | number | boolean>>;
  status: KbStatus;
  evidence: KbEvidence[];
  notes?: string;
}

export interface KbVendor {
  vendor: VendorId;
  checked: string;
  /** The draft's note on the vendor (the Google tag draft names the served script it read). */
  notes?: string;
  packages: KbPackage[];
  initShapes: KbInitShape[];
  options: KbOption[];
  markers: KbMarker[];
  packageConstants?: KbPackageConstant[];
  regions: KbRegion[];
  keys: KbKey[];
  scrubbingHooks: KbScrubbingHook[];
  notVisibleFromCode: string[];
  /** Removed in the public build. */
  openQuestions?: string[];
  /** PostHog `defaults` dates; shape as in the draft. */
  defaultsDates?: Record<string, unknown>;
  frameworkInitFiles?: KbFrameworkFiles[];
  frameworkEntries?: KbFrameworkFiles[];
  sdkGates?: KbSdkGate[];
  ingestionHosts?: KbIngestionHost[];
  /** Calls that carry the user id, profile fields or event data. */
  dataCalls?: KbDataCall[];
  /** Profile field names the vendor reserves for a direct identifier (`$email`); see KbReservedField. */
  reservedFields?: KbReservedField[];
  /**
   * Machine field: command calls of a global function (`fbq('init', id, {...})`,
   * `gtag('consent', 'default', {...})`). A call of `global` whose first arguments are these string
   * literals, written in the call, is read as the call of the path `[...global, ...args]`; every
   * argument keeps its written index. The longest matching command wins.
   */
  commands?: KbCommand[];
  /**
   * Machine field: the calls on a global the vendor's setup defines that only the vendor's API takes
   * (FullStory's `FS('trackEvent', ...)` and `FS.event(...)`); see KbGlobalApi.
   */
  globalApi?: KbGlobalApi[];
}

/**
 * The vendor's own calls on one global, with evidence. A global of two letters or fewer (`FS`, `hj`)
 * is also another library's name (Emscripten's file system object is `FS`), so a call on it shows the
 * vendor used only in one of these forms, never as "any call on it" (scripts/presence-import.mjs).
 */
export interface KbGlobalApi {
  /** The global (one name). */
  global: string[];
  /** The global called with this word as its first argument: `FS('trackEvent', ...)`. */
  commands?: string[];
  /** The argument index the command word is at; 0 when absent (Yandex's `ym(counterId, 'reachGoal', ...)` has it at 1). */
  commandAt?: number;
  /** A method of the global: `FS.event(...)`. */
  methods?: string[];
  status: KbStatus;
  evidence: KbEvidence[];
  notes?: string;
}

/**
 * A profile field name the vendor reserves and documents as holding a direct identifier (Mixpanel's
 * `$email`, `$name`, `$phone`). Matched exactly, as written, in that vendor's calls that set profile
 * fields; any other name with a leading "$" keeps the name rules of src/rules/names.ts.
 */
export interface KbReservedField {
  name: string;
  holds: "email" | "name" | "phone";
  status: KbStatus;
  evidence: KbEvidence[];
  notes?: string;
}

/**
 * One command (KbVendor.commands): the literal words that name it, and how it is written. A command
 * is read as the call of the path `[...global, ...args]`.
 */
export interface KbCommand {
  /**
   * The global the command's path starts with (one name). Absent only for a command function that is
   * read as a package's export alone (`exported`), whose global name the snippet leaves to the user.
   */
  global?: string[];
  args: string[];
  /**
   * Machine field: the index of the first command word among the written arguments (`ym(id, 'init',
   * {...})`: 1). Absent: 0. Every argument keeps its written index.
   */
  at?: number;
  /**
   * Machine field: the command function is also this export of one of these packages (`import aa from
   * 'search-insights'; aa('init', {...})`: path `["default"]`), whatever local name the import takes.
   * Such a call is read as the call of the export path followed by the command's words
   * (`["default", "init"]` on the package), so init shapes name it in `exportPaths`.
   */
  exported?: { packages: string[]; path: string[] };
  /**
   * Machine field: the command is queued, not called: pushed onto the array at this global path
   * (`_paq`, `Countly.q`, `uetq`), either as one array whose elements are the command's words and
   * arguments (`elements: "array"`: `_paq.push(['setUserId', id])`) or as the push's own arguments
   * (`elements: "arguments"`: `uetq.push('set', {...})`). Absent: a call of the global function
   * (`fbq('init', id, {...})`).
   */
  queue?: { path: string[]; elements: "array" | "arguments" };
  /**
   * Machine field: the command is the vendor's method of that name (`Countly.q.push(['user_details',
   * u])` is `Countly.user_details(u)`), so its arguments are the method's: the command's words are left
   * out and the rows index the rest. Absent: every argument keeps its written index (the config of
   * `fbq('init', id, {...})` is argument 2).
   */
  asMethod?: true;
  /**
   * Machine field: the command's word may carry the names of the instances it acts on after a
   * separator (`snowplow('enableFormTracking:sp1;sp2', ...)`: `separator` ":", names split by
   * `list` ";"). Without the suffix the command acts on every instance.
   */
  instanceSuffix?: { separator: string; list: string };
  /**
   * Machine field, on a queue of arrays: the array may start with the name of the instance the
   * command acts on, before the command's words (`Countly.q.push([appKey, 'track_forms'])`).
   */
  instanceFirst?: true;
  /**
   * Machine field: the command's argument at `argIndex` (as the rows index it) is a function the
   * vendor's script calls, once it has loaded, with its global object as the first parameter
   * (`LOQ.push(['ready', LO => LO.visitor.identify(...)])`): inside that function the parameter is
   * that global, whatever its local name, so a call on it is read as a call on that global.
   */
  callbackGlobal?: { argIndex: number; global: string[] };
}

export interface KnowledgeBase {
  /** The newest date a row was checked (a vendor's `checked`, a row's `checked` or `retrieved`; shown in the output header). */
  checked: string;
  /** Sorted by vendor id. */
  vendors: readonly KbVendor[];
}

/** One default looked up for a key (newer-than-verified versions are capped here). */
export interface KbDefaultLookup {
  vendor: VendorId;
  optionId: string;
  /** "none" when no default applies to the key. */
  found: "exact" | "newer-same-major" | "latest-unversioned" | "none";
  value: unknown;
  status: KbStatus | null;
  /** The defaults[].versions range or appliesTo that matched. */
  matched: string | null;
  /** The knowledge base's check date for this vendor. */
  checked: string;
  /** The strongest certainty this default can support (sdk-default, vendor-default, unresolved). */
  certaintyCap: Certainty;
  /** Every matched row is `appended`: the default list is added to a list written in code. */
  appended?: true;
}

export interface KbValidationIssue {
  vendor: string;
  /** JSON pointer into the vendor file. */
  pointer: string;
  message: string;
}

// ---------------------------------------------------------------------------------------------
// Group (e): reachability, effective configuration, configuration file, CLI, output

export type EntryKind =
  | "package-main"
  | "package-module"
  | "package-browser"
  | "package-exports"
  | "package-bin"
  | "html-script"
  /** An HTML page: one entry for all its scripts, inline and `src`, in document order. */
  | "html-page"
  | "bundler-entry"
  /** A file the configuration file names in `entries`. */
  | "config-entry"
  | "framework-entry"
  | "framework-init-file";

export interface EntryPoint {
  file: RelPath;
  kind: EntryKind;
  /** Where the entry was declared (package.json, an HTML file, a bundler config), or the KB framework id. */
  declaredIn: RelPath | string;
}

/** Whether a file is reached from an entry. */
export interface Reachability {
  status: "reached" | "not-reached" | "unknown";
  /** For reached: the entry and the import chain from it to the file (entry first). */
  entry: EntryPoint | null;
  chain: readonly RelPath[];
  /** English, for not-reached and unknown: e.g. "not imported from any entry point". */
  reason: string | null;
}

export type SettingState = "exposed" | "protected" | "dashboard-dependent" | "unknown";

export type ProvenanceEntry =
  /**
   * A value in code. `absent`: no such call was found tied to the init (a call that would start
   * recording, say); `location` is then the init's, not a line where the call is written.
   */
  | { kind: "code"; optionId: string; location: SourceLocation; via: readonly SourceLocation[]; absent?: true }
  | {
      kind: "kb-default";
      vendor: VendorId;
      optionId: string;
      matched: string;
      status: KbStatus;
      checked: string;
      value: unknown;
    }
  | { kind: "delivered-script"; vendor: VendorId; optionId: string; checked: string }
  | { kind: "dashboard"; vendor: VendorId; optionId: string }
  | { kind: "declared"; configFile: RelPath; line: number; key: string }
  /**
   * A project setting fetched with `--resolve-remote`: the response's `field` held `value` (absent:
   * the field was not in it) at `fetchedAt`, from `url` (the key masked).
   */
  | {
      kind: "remote";
      vendor: VendorId;
      optionId: string;
      field: string;
      value?: unknown;
      fetchedAt: string;
      url: string;
      /** How the project limits which sessions record (a sample rate below 1, a linked flag, triggers, a minimum duration); absent when it does not. */
      limits?: readonly string[];
      /** The fetched value turns recording off (the switch off, or a sample rate of 0, KbCombine.off). */
      recordingOff?: true;
    }
  /**
   * A part the scan could not settle. `holds`: the option this value may set, and where the key of
   * the option's path it is written under is written (`telemetry: build(p)`): a finding resting on
   * what it may leave unset sits there, as at a written value (ruleLocation).
   */
  | { kind: "unresolved"; location: SourceLocation; text: string; reason: string; holds?: { optionId: string; location: SourceLocation } };

/** One concern of one init site. */
export interface EffectiveSetting {
  concern: Concern;
  state: SettingState;
  /** The KB rule that applied and who actually decided here. */
  /** winner "declared": a project value, declared in the configuration or fetched (the provenance says which). */
  decidedBy: { rule: DecidedByKind; winner: "code" | "sdk-default" | "vendor-default" | "dashboard" | "declared" | "none" };
  certainty: Certainty;
  /** Sorted: code, declared, kb-default, delivered-script, dashboard, unresolved; then by location. */
  provenance: readonly ProvenanceEntry[];
  /** The KB option ids that bear on this concern, sorted. */
  options: readonly string[];
  /**
   * Only when `state` is "exposed": the option ids whose own reading is exposed, sorted. A rule
   * reports at the code line of one of these (ruleLocation in src/rules/core.ts), else at the init.
   */
  exposedBy?: readonly string[];
  /**
   * The concern's options marked KbOption.listed that are exposed here, or that the
   * dashboard decides, by their own reading (default or dashboard; never code). Listed in the inventory
   * header, never reported; they take no part in `state`.
   */
  listed?: { options: readonly string[]; state: SettingState; certainty: Certainty; provenance: readonly ProvenanceEntry[] };
  /**
   * Only when `state` is "exposed": every option that exposes the concern does so by a risky default
   * that code the scan could not read may change (a spread, a config held in a call, a whole value
   * written at a key of the path), nothing being written for it. The finding stays, at most
   * "unresolved", and the setting is also named under "could not tell" (report/untold.ts).
   */
  throughUnread?: true;
  /**
   * The header items of their own filed under this concern (KbOption.listed `{ item }`) whose value,
   * written in code or the default, is risky: each listed in the header as its text; they take no part
   * in `state`.
   */
  listedItems?: readonly { option: string; text: string; state: SettingState; certainty: Certainty; provenance: readonly ProvenanceEntry[] }[];
}

/** Can recording or the SDK run at all for this init site. */
export interface Enablement {
  /**
   * What the code makes the SDK and recording appear to be. "disabled" / "impossible" are never
   * proven (a start or opt-in call can come from code the scan cannot tie): they never remove a
   * finding or make a concern protected; they cap the certainty of the findings they bear on at
   * "unresolved" and add their evidence (Finding.gate).
   *
   * "disabled": an off switch holds (code, in the verified range). "conditional": a value known only
   * at run time decides (an expression, or a restriction such as a server package reading its key
   * from the environment). "unknown": an off switch is written but the knowledge base did not check
   * it for this version, package, file or kind of init, or the site is an integration not tied to an
   * init; every concern but key.embedded is then at most "unresolved".
   */
  sdk: "enabled" | "disabled" | "conditional" | "unknown";
  replay: "possible" | "impossible" | "dashboard-dependent" | "unknown";
  /** True when tracking starts at page load (consent.startup); null when not known. */
  startsAtLoad: boolean | null;
  provenance: readonly ProvenanceEntry[];
}

export interface Destination {
  kind: "vendor-cloud" | "other-host" | "unknown";
  /** e.g. "EU", "US", or "unknown". */
  region: string;
  /** Host only, never a path or query. Null when not resolved. */
  host: string | null;
  /**
   * The host is one value the setting can take, beside another the scan cannot read (an environment
   * variable in `process.env.X || "<literal>"`, an expression, a call not tied to the init): the
   * region is the literal's only when that other value is not used. Absent when the host is certain.
   */
  conditional?: true;
}

/** One init site with everything the rules look at. */
export interface ResolvedInit {
  site: InitSite;
  version: PackageVersion | null;
  key: KbLookupKey;
  reachability: Reachability;
  enablement: Enablement;
  destination: Destination;
  /** All concerns except own.payload, in CONCERNS order. */
  effective: readonly EffectiveSetting[];
  /**
   * The options the vendor's data calls and markers wait for (KbDataCall.activatedBy,
   * KbMarker.activatedBy), by option id, as they stand at this init. Absent when they wait for none.
   */
  activators?: Readonly<Record<string, ActivatorState>>;
}

/** The configuration file. Each declared value keeps its line for provenance. */
export interface ToolConfig {
  /** Target-relative path of the file read, or null when none. */
  file: RelPath | null;
  include: readonly string[];
  exclude: readonly string[];
  declared: {
    distribution: Declared<"saas" | "self-hosted" | "both"> | null;
    consentRequired: Declared<boolean> | null;
    requireRegion: Declared<string> | null;
    sensitivePaths: Declared<readonly string[]> | null;
    /** vendor -> setting id -> declared value. */
    dashboard: Readonly<Record<string, Readonly<Record<string, Declared<string>>>>>;
  };
  rules: Readonly<Record<string, Declared<"off" | Severity>>>;
  experimental: boolean;
  /**
   * The app's entry files the user names (`entries`), target-relative, normalised; each one exists in
   * the target. Each is an entry point as one found in the target is (EntryKind "config-entry").
   * Present only when the file has the key.
   */
  entries?: readonly Declared<RelPath>[];
  /** `"resolveRemote"`: the scan GETs the PostHog replay settings (src/remote). Present only when the file has the key. */
  resolveRemote?: Declared<boolean>;
  /**
   * The project settings GET for this scan, by init site id (InitSite.id); set by the CLI after the
   * requests, never read from the file. Absent when the feature is off: nothing changes then.
   */
  remote?: RemoteSettings;
}

/** What the GET of one setup's project settings gave (src/remote). */
export type RemoteSiteResult =
  | {
      fetched: true;
      /** ISO 8601, UTC. */
      fetchedAt: string;
      /** The URL with the key masked. */
      url: string;
      keyFrom: "cli" | "code" | "env";
      /** The response's `sessionRecording`: false (recording off) or the settings object. */
      sessionRecording: false | Readonly<Record<string, unknown>>;
    }
  | {
      fetched: false;
      /** Why not, in the user's words. */
      reason: string;
      /** The URLs tried, the key masked; empty when none was. */
      tried: readonly string[];
      fetchedAt?: string;
    };

export interface RemoteSettings {
  /** InitSite.id -> result, for every PostHog web setup of the scan. */
  sites: Readonly<Record<string, RemoteSiteResult>>;
}

export interface Declared<T> {
  value: T;
  line: number;
}

/** One finding in the JSON output. Field order here is the output order. */
export interface Finding {
  ruleId: RuleId;
  title: string;
  severity: Severity;
  certainty: Certainty;
  vendor: VendorId;
  concern: Concern;
  sdk: { package: string | null; version: string | null; versionSource: VersionSource | null };
  location: SourceLocation;
  /** Other places the finding is about (RelatedLocation); absent when none. SARIF result.relatedLocations. */
  relatedLocations?: RelatedLocation[];
  /** The evidence line, with key-shaped strings redacted. */
  evidence: string;
  effective: EffectiveSetting | null;
  enablement: Enablement | null;
  /**
   * The code makes the SDK or recording appear off for this finding: the finding is still reported,
   * at most "unresolved", with the gate's evidence. Null when no gate applies.
   */
  gate: FindingGate | null;
  conditions: readonly ConditionFact[];
  /** Whether the finding's file runs: for a call site tied to an init in another file, the call file's own. */
  reachability: Reachability;
  /** A call site tied to an init in another file: the init's reachability, beside the call file's (AJ1 D2). */
  initReachability?: Reachability;
  fingerprint: string;
  /** Facts from code, and inferences each labelled with its certainty. */
  message: { facts: readonly string[]; inferences: readonly { text: string; certainty: Certainty }[] };
  remediation: string;
  /**
   * A machine-applicable form of the Fix: replace the written value at
   * `location` (its exact text is `written`) with `replacement`. Present only when the knowledge
   * base's fix gives the value for the option written at that place, as a literal in the init's own
   * code (not read through a name from elsewhere); null otherwise.
   */
  edit: FindingEdit | null;
  docs: readonly string[];
  destination: Destination;
  /** new: counts for CI; known: in the baseline; suppressed: by a comment with a reason. */
  status: "new" | "known" | "suppressed";
  /** Present when `status` is "suppressed": the comment's reason and where it is written. */
  suppression: { reason: string; location: SourceLocation } | null;
}

/** Finding.edit: one replacement in one file. Field order here is the output order. */
export interface FindingEdit {
  location: SourceLocation;
  written: string;
  replacement: string;
}

/** An outbound send listed without judgement. Empty in this version. */
export interface OutboundSend {
  location: SourceLocation;
  via: string;
  host: string | null;
  unresolvedText: string | null;
  bodyFields: readonly string[];
}

/** Header of the output: one line per vendor found. */
export interface VendorSummary {
  vendor: VendorId;
  /** The knowledge base judges this vendor (a PresentVendor is shown only). */
  judged: true;
  packages: readonly PackageVersion[];
  initSites: readonly string[];
  replay: Enablement["replay"] | "none";
  destinations: readonly Destination[];
  startsAtLoad: boolean | null;
  /**
   * Only when startsAtLoad is null: what the inits leave open, kept apart so the terminal does not
   * merge two readings (only under a condition; not known because the SDK appears off; both).
   */
  startsAtLoadOpen?: "condition" | "not-known" | "both";
  /** Defaults that apply to everyone and are listed, not reported. */
  listedDefaults: readonly string[];
  /**
   * Present only when the vendor is used but no init of it was found anywhere: where it is used (a
   * provider handed an instance made elsewhere). Its unset options give no findings; initSites is
   * then empty and replay "unknown".
   */
  usedWithoutInit?: readonly SourceLocation[];
  /**
   * Present only when the project also uses forms of this vendor that its
   * judged knowledge-base file does not read (a server package, a loader script; the presence list's
   * items kept for it). Listed here, "also used, not judged in this version", so the vendor is one
   * entry; the forms are shown, never judged.
   */
  alsoUsedNotJudged?: readonly PresenceEvidence[];
}

/**
 * A product the release lists that has no judged knowledge-base file in this version, seen where the tree
 * depends on or loads it (src/presence/presence.ts). Shown, never judged: no rule reads it and it
 * never gives a finding. Field order here is the output order.
 */
export interface PresentVendor {
  /** The product's id in the presence list (not a VendorId: the knowledge base does not judge it). */
  vendor: string;
  judged: false;
  /** The product's display name. */
  name: string;
  /** One entry per kind, item and file (the first place in the file), sorted by location. */
  evidence: readonly PresenceEvidence[];
}

/** Where a product is seen. A script is named by the list's URL pattern, never by the URL as written. */
export interface PresenceEvidence {
  kind: "dependency" | "import" | "script" | "call";
  item: string;
  location: SourceLocation;
}

/** One entry of the report's vendor list: judged (VendorSummary) or only present (PresentVendor). */
export type ReportVendor = VendorSummary | PresentVendor;

export interface ToolInfo {
  name: string;
  version: string;
  kbChecked: string;
}

/** `inventory`: no rules applied. */
export interface InventoryReport {
  tool: ToolInfo;
  files: { listed: number; read: number };
  /** Sorted by vendor id; `judged` tells the two kinds apart. */
  vendors: readonly ReportVendor[];
  inits: readonly ResolvedInit[];
  filesNotRead: readonly FileNotRead[];
  notVisibleFromCode: readonly { vendor: VendorId; items: readonly string[] }[];
  outboundSends: readonly OutboundSend[];
}

/**
 * Why a finding is capped: "sdk-appears-off", an off switch of the SDK holds in code;
 * "recording-appears-off", recording appears not to happen (rates 0 or absent with no start call
 * found, a recording switch, an integration list without the recorder). Not proven either way: a
 * call the scan cannot tie can turn it on. Field order here is the output order.
 */
export interface FindingGate {
  state: "sdk-appears-off" | "recording-appears-off";
  /** What the gate rests on: the switch, rates or integration list in code, and defaults; sorted. */
  evidence: readonly ProvenanceEntry[];
}

/** `scan`. */
export interface ScanReport {
  tool: ToolInfo;
  files: { listed: number; read: number };
  /**
   * NO_ENTRY_POINT_NOTICE (src/report/labels.ts), when the scan found an SDK set up in code and no
   * entry point at all, found or declared (`entries`): no file is reached, so every finding in code is
   * at most "unresolved" (a key in a deployment file keeps its certainty). Present only then.
   */
  noEntryPoint?: string;
  /** Sorted by vendor id; `judged` tells the two kinds apart. */
  vendors: readonly ReportVendor[];
  findings: readonly Finding[];
  filesNotRead: readonly FileNotRead[];
  notVisibleFromCode: readonly { vendor: VendorId; items: readonly string[] }[];
  suppressed: { count: number; invalid: readonly { location: SourceLocation; reason: string }[] };
  outboundSends: readonly OutboundSend[];
  /**
   * The settings a rule judges (Rule.judgesSetting) that the scan could not tell from code
   * (report/untold.ts): neither reported nor cleared, so named rather than left silent; and those
   * reported, at most "unresolved", only because their risky default stands unless code the scan
   * could not read changes it (`reported`). Present only when there is one, so a report without them
   * is unchanged.
   */
  couldNotTell?: readonly UntoldSettings[];
  /**
   * The project settings `--resolve-remote` asked for, one per PostHog web setup, sorted by setup.
   * Present only when the feature is on, so a report without it is unchanged.
   */
  remote?: readonly RemoteSetupReport[];
}

/** One setup's project settings, as fetched or why not (ScanReport.remote). Keys are masked. */
export interface RemoteSetupReport {
  vendor: VendorId;
  /** The setup call, `<file>:<line>`. */
  setup: string;
  fetched: boolean;
  /** ISO 8601, UTC; null when nothing was fetched. */
  fetchedAt: string | null;
  /** The URL the settings came from, or null. */
  url: string | null;
  /** Where the key came from: the command line, the code, or an environment variable. Null: no key. */
  keyFrom: "cli" | "code" | "env" | null;
  /** "recording off in the project", "recording on in the project", or why nothing was fetched. */
  result: string;
}

/** One setup call's settings the scan could not tell from code (ScanReport.couldNotTell). */
export interface UntoldSettings {
  vendor: VendorId;
  /** The setup call. */
  location: SourceLocation;
  /**
   * Each setting (its concern) with the rules that judge it. `reported`: a finding reports it (at
   * most "unresolved"), because its default is risky (EffectiveSetting.throughUnread).
   */
  settings: readonly { concern: Concern; ruleIds: readonly string[]; reported?: true }[];
}

/**
 * What a rule sees (contract in ARCHITECTURE.md "Rules"). Rules look only at effective settings and
 * facts, never at vendor names in code (test:rule-vendor-free). A rule never applies the SDK or
 * recording gates (buildFindings does), never reads `startsAtLoad` as a gate, and never looks for
 * later calls itself in other files: what links across files is in `inits`.
 */
export interface RuleInput {
  /**
   * Every init site, the per-file reading (the floor) merged with the cross-file reading: presence
   * is the floor's, certainty the linking's. A rule reports from these. Sorted by site id.
   */
  inits: readonly ResolvedInit[];
  /**
   * The floor itself (every file read on its own), for checks only: a rule never drops a setting
   * the floor shows exposed; reporting from `inits` already keeps it.
   */
  floor: readonly ResolvedInit[];
  facts: readonly FileFacts[];
  config: ToolConfig;
  kb: KnowledgeBase;
  /**
   * Calls of the named methods on a vendor's SDK (identify, capture, event payload), each tied to its
   * init by the same rules as later calls, or to none (then the rule reports it at most "unresolved").
   * Sorted by location.
   */
  callSites(vendor: VendorId, methods: readonly string[]): readonly CallSite[];
  /**
   * The init a fact of a vendor in `file` (a marker on an element) is tied to, by the same rule as a
   * call site: the vendor's only init in the file, else its only init whose file one entry loads
   * together with `file`; else null (the rule then reports at most "unresolved"). By side, an element
   * is in the page whichever side rendered it: a client init file covers it, server inits never.
   */
  initFor(vendor: VendorId, file: RelPath): string | null;
  /**
   * The calls in an object's own file that take it as an argument (the object as CallSite.receiver
   * names it), each with the callee's last written name and the argument's index. Absent: none read.
   */
  objectPasses?(object: string): readonly ObjectPass[];
}

/**
 * A second place a finding is about, beside its own location (ID-001: the call that sends the
 * identifier written at the finding's line), with what that place is.
 */
export interface RelatedLocation {
  location: SourceLocation;
  /** What the place is, one short clause starting with a capital ("Sent by the identify call"). */
  message: string;
}

/** A call that takes an object as an argument (RuleInput.objectPasses). */
export interface ObjectPass {
  /** The callee's last written name (`groupIdentify` in `client.groupIdentify(...)`). */
  method: string;
  argIndex: number;
  location: SourceLocation;
}

/** A call on a vendor's SDK found in the files read (RuleInput.callSites). */
export interface CallSite {
  vendor: VendorId;
  /** The last segment of the callee path (`identify`, `captureException`). */
  method: string;
  callee: CalleeRef;
  args: readonly ResolvedValue[];
  location: SourceLocation;
  /** The conditions around the call, outermost first. */
  conditions: readonly ConditionFact[];
  /**
   * Present when the call is on a function parameter whose written type is imported from one of the
   * vendor's packages (`client: PostHog`, `import type { PostHog } from ...`): the package the type
   * names. The type is the developer's statement, not a traced import ("SDK import not traced"), so
   * such a call is tied to no init (`initId` null, at most "unresolved").
   */
  untracedImport?: string;
  /**
   * The object the method is called on, as a key: the binding the receiver names (the place it is
   * declared) or the `new` that builds it, followed through a chain of calls on it
   * (`x.set(..).set(..)`); absent for any other receiver. ID-002 reads the (name, value) calls made
   * on one object as one call.
   */
  receiver?: string;
  /**
   * The init the call belongs to: the vendor's only init in the call's own file, else its only init
   * whose file one entry loads together with the call's file. Null when no init or more than one
   * qualifies: a hit is then at most "unresolved".
   */
  initId: string | null;
  /**
   * The init the call would be tied to, were it not one that runs only when a callback or a function
   * nothing runs at load calls it (an event listener, an effect, a consent callback; call-sites.ts
   * runsAtLoad): its location. `initId` is then null; the finding names it. Absent otherwise.
   */
  initNotOnLoad?: SourceLocation;
  /**
   * Set on a data call's site (rules/core.ts dataCallSites) when the call sends only while
   * options it waits for hold (KbDataCall.activatedBy) and one is not proven to: the most a hit there
   * can be, and why. callSiteHit applies it.
   */
  activation?: { certainty: Certainty; reasons: readonly string[] };
}

/**
 * A rule's raw result, before certainty capping, suppression, baseline and fingerprinting. A hit at
 * a call site (identify, capture, event payload) sets `initId` to the init the call belongs to
 * (CallSite.initId); with null it is never capped by a gate, so it must be at most "unresolved"
 * (buildFindings enforces it).
 */
export interface RuleHit {
  ruleId: RuleId;
  initId: string | null;
  vendor: VendorId;
  concern: Concern;
  severity: Severity;
  certainty: Certainty;
  location: SourceLocation;
  effective: EffectiveSetting | null;
  message: Finding["message"];
  /** A hit at a call site (rules/core.ts callSiteHit): its finding reads the call file's own reach. */
  callSite?: true;
  /** Other places the finding is about (Finding.relatedLocations). Absent when none. */
  relatedLocations?: RelatedLocation[];
  /**
   * A hit at a call tied to no init: the npm package the call resolves to (its import, or the
   * package of the receiver's written type), so the finding names the SDK it is about
   * (Finding.sdk) even with no init to take it from. Absent otherwise.
   */
  package?: string;
}

export interface Rule {
  id: RuleId;
  title: string;
  concern: Concern;
  /** The severity a hit takes unless the rule says otherwise per hit. */
  severity: Severity;
  /** SR-020, ER-004, CN-010: shown only with --experimental and never counted for the exit code. */
  experimental: boolean;
  /**
   * The rule judges each init's effective setting of its concern (concernHits): a setting it cannot
   * tell from code gives no finding either way, so the report names it under "could not tell"
   * (report/untold.ts). Absent for rules that judge calls, keys or other facts.
   */
  judgesSetting?: true;
  /**
   * Further concerns the rule judges as it judges `concern` (concernHits, markerElementHits, "could not
   * tell", `explain`'s fixes), each hit carrying its own concern: AC-002 reads the options and markers
   * that add element attributes to captured events as it reads those that add input values.
   */
  alsoConcerns?: readonly Concern[];
  /** `explain`: what the rule looks at, in one or two sentences of plain English. */
  looksAt: string;
  /** `explain`: why it matters, without legal conclusions. */
  why: string;
  remediation: string;
  /**
   * The terminal's "what is sent and to whom" line: one plain clause that starts with its verb ("Sends
   * ...", "Starts ..."), `{vendor}` standing for the vendor's name. For a finding that is not certain
   * the terminal puts the condition after the verb ("Sends, if replay is on: ..."). Terminal only;
   * never in JSON.
   */
  sends?: string;
  /**
   * The Fix line per vendor: with a knowledge-base option of the finding's concern that has `fix`,
   * the finding's remediation is that change, then `tail`; without one it is
   * `neutral`, which names no vendor's option. Absent: the remediation is `remediation`.
   */
  fix?: { neutral: string; tail?: string };
  /**
   * The title a finding that is not proven from code shows in the terminal: the same statement as
   * `title` without asserting the outcome ("Session replay may record page text unmasked").
   * Terminal only; JSON keeps `title`.
   */
  checkTitle?: string;
  evaluate(input: RuleInput): readonly RuleHit[];
}

/** Every concern a rule judges: its own, then `alsoConcerns` (Rule.alsoConcerns). */
export function ruleConcerns(rule: Pick<Rule, "concern" | "alsoConcerns">): readonly Concern[] {
  return [rule.concern, ...(rule.alsoConcerns ?? [])];
}

/** Everything the output renderers need besides the report. */
export interface RenderContext {
  color: boolean;
  /** Only set when stdout is a terminal; never part of JSON, SARIF or Markdown. */
  elapsedMs: number | null;
}
