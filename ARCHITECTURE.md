# Architecture

A static checker for the configuration of session-replay, analytics and error-monitoring SDKs in JS/TS code. It is
one ESM file with no runtime dependency (`dist/<name>.mjs`, esbuild), built from `src/` (TypeScript, `.ts` import
extensions, erasable syntax only so Node can also strip types). The contracts below keep the components apart: each
owns its own files, and every type two components share is in `src/types.ts`, and only there.

## Invariants (every group, every change)

1. **Deterministic.** Same input, same bytes: no time in JSON/SARIF/Markdown or piped output (the elapsed time is
   shown only when stdout is a terminal), except, only when `--resolve-remote` (or `"resolveRemote": true`) is on, the
   time each PostHog project setting was fetched and the URL it came from (the key masked); every array sorted by a stated key before it leaves its producer; nothing
   depends on readdir order or on where the target sits on disk. Paths in output are POSIX and target-relative; the
   absolute target path never appears in any output.
2. **No network unless turned on.** The bundle imports only `node:fs`, `node:path`, `node:util`, `node:url`,
   `node:crypto`, `node:os`, `node:v8` and `node:worker_threads`. The knowledge base is bundled JSON (`kb:verify` is a
   dev script, never in the bundle). The one network call is the global `fetch` in `src/remote/fetch.ts`, the only
   module that names it, called only when `--resolve-remote` or `"resolveRemote": true` is on: one GET per (host,
   PostHog public project key) to `<assets host>/array/<key>/config`, nothing else sent. Off, nothing is fetched and
   every output is what it was without the feature (`test/remote/resolve-remote.test.ts`, `test/safety/offline`).
3. **No execution.** No `child_process`, `vm`, `require()`, `import()`, `eval` or `new Function` in the bundle, and one
   worker thread: the bundle itself, for the scan (below). Target files are read as text, never imported or installed.
4. **Reads stay inside the target.** Every read goes through `TargetFs` (`src/io/target-fs.ts`), which resolves real
   paths and refuses anything outside the root. The walk never descends into a symlinked directory. The exceptions
   are `--config <file>` and `--baseline <file>`, paths the user names explicitly.
5. **No writes but `--out`.** The only write is `CliIo.writeFile` in `src/cli/main.ts`, for `--out` (and
   `baseline --out`). Nothing is written into the target.
6. **English only** in code, comments, output and test names; no legal-conclusion words; no company, repository or
   person names; no private paths. Locations: 1-based lines, 1-based columns, exclusive `endColumn` (SARIF).
7. **Allowed dev dependencies:** `@babel/parser` 8, `@babel/types` (types only), `ignore`, `esbuild`, `vitest`,
   `vite`, `typescript`, `@types/node`. Adding one is a size decision (1 MiB): ask, do not add.

## Pipeline and module map

`src/pipeline.ts` runs the stages in order; `inventory` stops before the rules, `scan` adds them.

| Stage | Module | Group |
|---|---|---|
| read boundary | `src/io/target-fs.ts`: `nodeFs`, `createTargetFs(root, fs?)`, `isInside` | a |
| 1 walk | `src/walk/walk.ts`: `walkTarget(root, fs, options): WalkResult`, `classifyFile(path): FileKind` | a |
| 2 prefilter | `src/walk/prefilter.ts`: `buildNeedles(kb)`, `prefilter(files, fs, needles): PrefilterResult` | a |
| 3 extract | `src/extract/extract.ts`: `extractMarkup(file, kind, text): ExtractResult`, `wholeFileBlock(file, kind, text)` | a |
| 4 parse | `src/parse/parse.ts`: `parseBlock(block): ParseOutcome` (never throws on bad input) | a |
| 5 facts | `src/facts/facts.ts`: `collectFacts(file, parsed, markupElements, kb): FileFacts` | b |
| 6 init sites | `src/facts/init.ts`: `findInitSites(facts, kb, resolver): InitSite[]` (later calls linked) | b |
| 7 resolve | `src/resolve/resolve.ts`: `createResolver(fs, loader): Resolver`, `resolveImportPath(fs, from, source)` | b |
| 8 conditions | `src/facts/conditions.ts`: `enclosingConditions(ast, target): ConditionFact[]` | b |
| 9 versions | `src/version/semver.ts`: `parseVersion`, `compareVersions`, `satisfies` (null when unreadable) | c |
| | `src/version/lockfile.ts`: `buildLockfileIndex(fs, files): LockfileIndex` | c |
| | `src/version/version.ts`: `resolvePackageVersion(fs, index, fromFile, pkg)`, `versionFromScriptUrl(url, loc)` | c |
| | `src/version/kb-key.ts`: `kbLookupKey(site, version, kb, fs, index): KbLookupKey` | c |
| knowledge base | `src/kb/load.ts`: `loadKnowledgeBase()` (static JSON imports of `kb/*.json`) | d |
| | `src/kb/schema.ts`: `validateKbVendor(json): KbValidationIssue[]` | d |
| | `src/kb/lookup.ts`: `vendorOf`, `optionsForConcern`, `lookupDefault(kb, key, optionId)` (caps defaults newer than the verified range) | d |
| | `kb/<vendor>.json`, `scripts/kb-import.mjs`, `scripts/kb-verify.mjs` | d |
| 10 reach | `src/reach/reach.ts`: `findEntryPoints(fs, files, kb)`, `computeReachability(fs, files, entries, file)` | e |
| 11 effective | `src/effective/effective.ts`: `computeEnablement`, `computeEffective`, `computeDestination` | e |
| 11a floor and merge | `src/floor/floor.ts`: `mergeFloor`, `checkFloorInvariant`, `floorCertainty`; the per-file reading is `readFloor` in `src/pipeline.ts` | e |
| | `src/effective/certainty.ts`: `weakest`, `canFailCi` | e |
| 12 report | `src/report/assemble.ts`: `summarizeVendors`, `notVisibleFromCode`, `buildFindings` | e |
| | `src/report/{pretty,redact}.ts`, `json.ts`, `fingerprint.ts`, `style.ts` | e |
| config | `src/config/config.ts`: `defaultConfig()`, `loadConfig(fs, explicitPath)` | e |
| CLI | `src/cli/{args,main,exit,bin}.ts`, `src/pipeline.ts` | e |
| helpers | `src/facts/ast.ts` (walk, locations), `src/resolve/scope.ts`, `src/version/lock-text.ts`, `src/effective/value.ts` (reading values, predicates, globs), `src/report/labels.ts` | b, b, c, e, e |
| rules | `src/rules/index.ts` (registry), `src/rules/core.ts` (helpers), `src/rules/names.ts`, `src/rules/<RULE-ID>.ts`; `src/facts/call-sites.ts` (`RuleInput.callSites`); `src/cli/explain.ts` (`explain`, `kb show`) | rule core; one author per rule file |
| CI outputs | `src/report/sarif.ts` (SARIF 2.1.0), `src/report/line-hash.ts` (codeql-action's `primaryLocationLineHash`), `src/report/markdown.ts` (the terminal report in a fenced block, plus suppressions and edits), `src/report/baseline.ts` (record, parse, apply: "known"; a suppressed finding stays suppressed); `action.yml` | e |
| more rules | `src/rules/SR-021.ts` (`declared.sensitivePaths`; the pipeline reads the declared files for the rules), the experimental `SR-020`, `ER-004`, `CN-010` (only with `--experimental`; the experimental rules alone also see the views beside a marked view, so the flag never changes another rule's findings), `src/rules/markers.ts` | rule core |

**Ownership.** A group edits only its own modules, its tests (`test/walk|extract|parse/` for a; `test/facts|resolve|
conditions/` and `test/fixtures/_init/` for b; `test/version/` for c; `test/kb/`, `kb/`, `scripts/kb-*` for d;
`test/cli|reach|effective|certainty|report|config/` for e). Shared:
`src/types.ts`, `src/name.ts`, `src/errors.ts`, `package.json`, the lockfile, `tsconfig.json`, `vitest.config.ts`,
`scripts/build.mjs`, `test/harness/`, `test/safety/`, `test/determinism/`, `test/lightness/`, this file. A group that
needs a contract change asks for it, keeps a local type in its own
module meanwhile, and the integrator applies it. Group (e) owns `src/pipeline.ts` and may adapt the wiring there.

## Contracts in brief (types in `src/types.ts`)

- **Unbuilt stages** throw `NotImplementedError(stage)` (no stage does in this version); the CLI prints "this part is
  not built yet: <stage>" and exits 2. Tests that need a stage call it through `orSkipStub(ctx, fn)`, which skips with
  the stage's name.
- **(a)** `WalkResult.files` sorted by path; `.gitignore` cascaded per directory with `ignore` (a dotenv file it lists
  is still listed, marked `gitIgnored`, and its findings are at most "unresolved"), then default excludes,
  then config include/exclude. `ScriptBlock` carries `startLine`/`startColumn0` of its first character in the original
  file and `parseBlock` passes them to Babel (with `startIndex` 0, which Babel 8 requires when
  `startLine` > 1), so node `loc` is in original-file coordinates while `node.start`/`node.end` index
  into `block.code`. Markup blocks carry `enclosing` (server template, template condition, component
  instance, event handler); `prefilter` takes `PrefilterOptions` (the OW-001 clause stays off). Parse failures and
  unscannable markup become `FileNotRead`, never exceptions.
- **(b)** `CalleeRef` = import source + export path (`import * as S; S.init()` and `import { init }; init()` both give
  `["init"]`; a default import gives `["default", ...]`), or `module: null` + global path (window/globalThis/self
  dropped). `ResolvedValue` kinds: literal, undefined, regex, template, object (unique keys, last write wins, unknown
  spreads in `opaque`; a conditional spread of objects stays there too, without the keys written after it, and
  `readPath` reads each of its alternatives; a value written before an unknown spread is `shadowed` by it, so a risky
  value it gives is reported where it is written at most "unresolved", naming the spread), array, one-of (`?:` `||` `&&` `??`), env, call, function, unknown (with reason and text);
  every value has a `ValueOrigin` (`at` plus the `via` chain of references, use site first). Imports are followed up
  to 3 hops; import targets are read through the `SourceLoader` even when the prefilter dropped them. Init ids are
  `vendor:file:line:column`. Init shapes are matched by the machine field `KbInitShape.match` (below).
- **(c)** `PackageVersion.source` says where the version came from (lockfile with manager and format marker, range
  only, CDN URL, "latest" for unversioned snippets and latest CDNs). `LockfileIndex.entries` holds one row per
  lockfile, importer (workspace directory) and package. No YAML library.
- **Integration (I1).** The contract changes the groups requested are applied once in `src/types.ts`;
  where two groups chose different machine forms, one was kept: SDK-off switches are the top-level
  `sdkGates` (`KbSdkGate`, scope `sdk` or `replay`, `liftedBy` later calls, integration prefixes or
  options), not `options[].gate`; framework rows carry `side`, `loadedBy` (`framework` | `sdk` | `user`),
  `entryFunction` (the exported function the framework calls, on a row it loads) and machine `requires`
  (`FileCondition`) beside the prose `condition`; script-src `urlPatterns` are
  URL globs (`*` = any run, scheme optional, query and fragment ignored), not regular expressions; a
  script-src shape with `attributes` takes a script from any host that carries them (one whose `src` is
  an expression by the attributes alone, `ElementFact.srcExpression`), never one that carries a setting
  of its `unlessConfigKeys`; a JSX `<Script>` (a framework's script component) is a script element;
  range semantics live only in `src/version/semver.ts` (the KB writes a narrow comparator form that
  `isKbRange` in `src/kb/schema.ts` checks). `computeEnablement` / `computeEffective` take the method
  names that lift a gate and are called anywhere in the files read (`calledMethods`), so a lift the
  init linking does not tie (an accessor) makes the switch a condition, never a hidden "off".
- **Unknown never collapses.** Every off switch has the outcomes holds / does not
  hold / condition / unknown (`evalGate` in `src/effective/effective.ts`): a switch written on a
  version, package, kind of init or status the knowledge base did not verify is `unknown`
  (`Enablement.sdk` "unknown"; every concern but `key.embedded` is then at most `unresolved`); a
  package or client-file restriction makes it a condition. Rows of one switch split over
  version ranges are read together. "Recording impossible" from a literal integration list holds
  only when no call that adds or builds an integration (`role` "later" or "integration" shapes) is
  made anywhere in the files read; a site of an integration-role shape never decides the SDK or
  recording. `KbLookupKey.initVersion` carries the init package's own version for
  package-restricted switches. In reach, a file found only by a name pattern is never an entry
  when it is a test, spec, story, mock or fixture file (`isTestLikePath`), and `script-arg`
  conditions with a `command` are undecided when the script does not itself run it.
- **Closed world.** A conclusion drawn from the absence of something is allowed
  only when every element of the examined set was recognised; one unrecognised element makes the
  result unknown. The examined sets and what counts as recognised: the literal `integrations` list
  (every element a call the knowledge base names: a shape's export, or an `integration` locator's
  export from the vendor's packages; a wrapper, a package outside the vendor's, a spread, an
  unresolved value is not), used for "recording impossible", for options "not in play" (the v7
  Replay class's rates on a v8 init) and for the integration lift of an off switch; the calls of a
  presence-only option or a later-call option (`absenceWatchNames`: the method, the accessor a dotted
  method starts with, `INTEGRATION_ACCESSORS` for a method on an integration instance; a
  `later-call` locator with `onShapes` counts only calls on that integration's instance, so the
  namespace's `flush()` is not the replay's); the lifts of an off switch (a lifting call, adder or
  option the scan cannot tie or read makes the switch unknown, not a condition). The pipeline reports
  in `calledMethods` every watched name *mentioned* anywhere in the files read that is not the callee
  of a call the init linking recognised (a call, `.bind`, an import specifier, a string member), plus
  the export names of integration-role sites. An absent call is evaluated as an absent value
  (`undefined`), never as a stand-in literal. An off switch written as an expression is a condition
  whatever the version or kind of init. A written literal switch has the version-range class's same-major
  rule: on a newer release of a checked major it holds; on another major, below the checked range or with
  no known version it is unknown. An init whose SDK state is unknown caps every finding tied to it, a call site's included, at
  "unresolved", as an off switch does (`initCap`, `src/report/assemble.ts`). In reach, every path segment from the scan root
  counts for `isTestLikePath`, also inside a nested app; a test-like file is never an entry of any
  kind and never a link in an import chain.
- **Gates lower certainty, they never hide.** Proving statically that the SDK or
  recording is off keeps failing (a start or opt-in call can come from another file, an exported
  instance, a dispatcher), so an "off" (`Enablement.sdk` "disabled", `Enablement.replay`
  "impossible": rates 0 or absent with no start call found, a recording switch, an integration list
  without the recorder) never removes a finding and never makes a concern protected. Every concern
  keeps the state its own values give; the concerns a gate bears on (all but `key.embedded` for the
  SDK, `replay.*` for recording) are capped at "unresolved" with the gate's evidence
  (`capByGate`), and each finding carries `gate: { state, evidence }` and an inference that says
  what was not proven. Such a finding never fails CI. An absent call is itself at most
  "unresolved" (provenance `absent: true`). A gate that says *on* still needs positive evidence
  (next item). Rules never apply the gates themselves and never read `startsAtLoad` as a gate (it
  is null while the SDK appears off).
- **Positive evidence only where one entry loads both files.** A later call
  that starts recording, adds an integration, lifts an opt-out or supplies option values is linked
  to an init only when its file is the init's own file or one entry reaches both the init's file and
  the call's file (`createEvidenceReach` in `src/reach/reach.ts`). A demo, docs or debug page, the
  second page of a multi-page app, a `bin` script, another app, a test or a file nothing imports
  gives the init nothing. The pipeline computes the entries before `findInitSites` and passes
  `counts`; a candidate call that does not count is reported through `onNotCounted` (with the call):
  its watched names join that init's `calledMethods` (gates and absences stay open), and the call
  itself is read precisely, so it keeps "not set" open only for the options its argument may set
  (`UntiedEvidence` in `src/effective/effective.ts`). The test-like list (`src/walk/test-like.ts`)
  serves reach only. Recording left "unknown" caps a dashboard-dependent replay concern at
  "unresolved" as it does an exposed one.
- **A value written in code is reported where it is written.** A later call tied
  to no init is a site of its own (`untiedCall: true`, binding `own-site`) at the call's location:
  its config and key are unknown values (reason `no-init`, read against the vendor's init shape so
  nothing takes a default of an init that is not there), its only later call is itself, and the SDK
  and recording are "unknown" with the reason "not tied to an init found in this project", so
  everything it supplies is at most "unresolved". A call whose argument is an integration that is a
  site of its own (`addIntegration(replayIntegration({...}))`) is reported by that site; a later
  call is never tied to an integration's site. Such a call is also an untied call for every init of
  its vendor. Linking only ever changes certainty: the property test in
  `test/report/positive-evidence-reach.test.ts` breaks the link for every kind of later call (a file
  out of reach, a page or entry that never loads the init, no entry, another app) and checks that no
  finding disappears and no exposed value turns unknown or protected.
- **Presence is decided per file; linking decides only certainty.** Six checks in a
  row found a linking path that dropped a value, so the decision is split. (1) The *floor*
  (`readFloor`): every file read on its own, with a resolver that sees only that file (an import
  resolves to unknown; package.json and lockfile still give the version) and later calls tied only
  within the file. Every risky value written at a site of any knowledge-base shape (init,
  integration, later call, CDN, snippet, `import()`-bound namespace) and every knowledge-base
  default of an option an init leaves unset is a floor finding, at "unresolved". Files where the
  cross-file reading found no shape are skipped (the per-file reading can only resolve fewer
  callees); a site whose inputs are identical in both readings reuses the cross-file result. (2) The
  cross-file reading (reach, linking, gates, co-reach) runs as before; `mergeFloor` lets it only set
  certainty and add evidence: a concern the floor shows exposed stays exposed at that site (a
  different state there becomes evidence, "the cross-file reading gives ...", at most
  "unresolved"); a floor site held by another site (a later call tied there, an integration in its
  config, a provider in `InitSite.references`) is carried when that site shows the same concerns
  exposed, else kept at its own location. (3) `checkFloorInvariant` runs on every scan: a floor
  finding the cross-file reading has nowhere is kept as the floor read it (`InitSite.floorKept`),
  listed in `InventoryRun.floorLosses`, said on stderr, and makes the CLI exit 2 in test mode
  (`INVARIANT_ENV` = "strict", set by `vitest.config.ts`). `test/report/floor-check.ts` checks the
  invariant independently of `src/floor/`; every tree of the evidence and floor tests and every
  fixture runs it. (4) Conditional reach never raises certainty: reach reads import edges from
  syntax trees (`attachImportReader`; a type-only import or a string is no edge, a file that did not
  parse gives only conditional edges); a dynamic import or a `require()` inside a function or
  condition is a conditional edge, which makes a file "unknown", never "reached", and never counts
  for positive evidence. The one exception is declared in the knowledge base: on a framework row with
  `entryFunction` (Next.js `instrumentation.*` and its `register`), a dynamic import or a `require()` of a
  literal path written in that exported function's own body (not in a function inside it) reaches the file it
  imports, and the conditions around the import (the function, a `NEXT_RUNTIME` test) become the first
  conditions of every init site there (`entryCallOf`, `withEntryCall` in `src/pipeline.ts`). With the row's
  `runtimes`, one bound decides what reading `register` may change, so that a form it does not read gives what a
  scan that reads nothing of it gives. (a) An import reaches its file only when every test and exit on its path is
  read as letting it run on a runtime the app uses (`importHold`): a literal runtime test (the Edge branch only with
  an Edge entry: a `middleware` with a default page extension, an `export const runtime = "edge"`; `hasRuntimeEntry`
  is three-valued, and a middleware whose runtime, as Next.js reads it (only from `export const`: `exportedRuntime`
  reads an exported `let` or `var` as not set), is `'nodejs'` is no Edge entry only where the
  KB row's `leaveWith.honoured` holds for its app (Next.js 15.5 and later), an Edge entry where `leaveWith.ignored`
  does (before 15.2), and not read otherwise, as is a runtime not written as a literal: not read neither reaches the
  import nor holds anything (the file stays "unknown", the reason naming the middleware)), another
  environment variable (directly or through a name bound to it), a constant read as true (strictly folded: a name
  nothing in its file writes again, a member only of an object its file shows every use of); otherwise the file stays "unknown", the reason naming the
  test. (b) An init the function holds, or a call tied to one, is lowered only by a test read as reading the runtime
  (directly, through a name bound from it, a switch on it, a call of a function of the file that reads it) or as
  fixed off (`setupHold`, through `entrySiteHeld`, read over the init's whole path in the function however the entry
  exports it: a re-export, a default export, `export *`, an alias, a wrapping call); a test on a member, a call, a
  parameter or a name not traced to the runtime changes nothing. Names are read by the binding the resolver's scope
  finds where the test is written (`NameScope`), constants also through the condition fold. (c) An init whose own
  path in its file is read as running only on Edge (Node.js and the browser ruled out by the runtime) is held
  wherever it is written only when no project of the target shows an Edge entry (`edgeOnlyHold` over
  `targetProjects`): folders cannot tell which app loads a file, so one Edge entry anywhere, or one not read, holds
  nothing; nor is it held in a file in no project or in an app the row does not apply to (`edgeHoldRuntimes`). (b)
  keeps the app of the instrumentation file, the app Next.js calls `register` for, and (c) never holds a setup (b)
  found in a `register` whose app shows an Edge entry. The tests
  are read per runtime value and once with the value open (`readRuntimes`): what is ruled out with the value open is fixed off in code. A switch on the
  runtime is read per value, by the case it jumps to; an exit in a loop, a `try` or a label is not read. Held
  findings, and those of calls in other files tied to them, are at most "unresolved" (`isRuntimeHeld`); a file
  held only by a test not read is "unknown" as a lazily loaded file is, and calls tied to it keep their own reach.
  A test fixed in code around a reached import is folded into its conditions, so the
  "appears switched off in code" gate reads it as it reads an init's own. The edge
  stays conditional for positive evidence and for ties; a later call under an environment or feature switch (`isRunTimeSwitch` in
  `src/facts/conditions.ts`) never counts. An untied call or mention lowers an init only when its
  file may run with the init (`EvidenceReach.mayRunWith`: same file, one entry reaching both by any
  edge, or either reached by no entry); a test-like file, or a file whose entries never load the
  init (a docs page with its own entry), neither raises nor lowers. An HTML page is one entry
  (`html-page`) for all its scripts, inline and `src`, besides each script's own entry. A later call
  is never tied to a site written inside its own arguments, and an integration's global call keeps
  its own shape (never the page's CDN or snippet shape). `import("pkg").then((ns) => ...)` binds
  `ns` (or its destructured names) to the package, and the parameter of
  `lazyLoadIntegration("x").then((r) => ...)` is the vendor's `x`.
- **Positive evidence only from calls that run on load, unconditionally.** Classifying
  a condition's text kept missing forms, so no condition is read as harmless. A later call counts for
  an init only when `runsWheneverInitRuns` (`src/facts/conditions.ts`) holds: in another file, at its
  module's top level with no condition at all; in the init's own file, within the init's own context
  (the same enclosing functions, every other condition one that also encloses the init; a function
  in the init's own config, such as `loaded`, is the init's own call chain). A later call's
  conditions also hold loops, try and catch arms, non-static class fields and the markup around its
  block (`ConditionFact` kinds `loop`, `try`, `catch`, `markup`; an init's list never holds these).
  Anything else is its own site with its condition, at most "unresolved", and the init names it
  ("getReplay.start runs only when ...", unknown reason `conditional`). `isRunTimeSwitch` picks words
  only. A `<script>` runs at load only with no type, a JavaScript type or `module`, never with
  `nomodule` (`scriptRunsAtLoad` in `src/extract/extract.ts`): a page's edge to any other script is
  conditional, and an inline one carries an `EnclosingContext` of kind `script-type`. Example and
  demo folders, and documentation folders with no package.json of their own inside, are test-like
  only directly under the scan root or beside a package.json (`isExampleLikePath` in
  `src/walk/test-like.ts`, with the tree's `ProjectLayout`): deeper, the same name is
  ordinary code, and a documentation site with its own package.json is a shipped project. The
  floor reads later calls in a mode (`ReadingMode.floor`) where what a later call of an option's
  method cannot be read to set never makes a value unknown, recognises a call written as a
  knowledge-base global path through an import that does not lead to a vendor package by its name
  (`InitSite.untracedImport`, "SDK import not traced"; kept by `mergeFloor` without a loss, and
  dropped where the cross-file reading traced the same site), and a global init holds the script it
  took its delivery from in `InitSite.references` (a Loader Script read on its own): the vendor's
  script on every page that may load the init's file (`FindInitOptions.loadsWith`, round 8), while a
  Loader Script on a page that loads no init of its vendor is a site of its own. `mergeFloor`
  applies same-site holds before judging holders.
- **Positive evidence only from calls that run after the init.** A top-level call in
  the init's file counts only when the init itself runs in no function. Beyond the conditions, a
  later call counts only when it runs after the init (`EvidenceReach.runsAfter`,
  `sameFileRunsAfter` in `src/reach/reach.ts`): in the init's file, later in source order (on a
  page, in the same block later or in a block the browser runs later: classic scripts while the page
  is read, then deferred and module scripts, each in document order; `async` has no order); in
  another file, only for an init in no function, and only when one entry that reaches the init's
  file runs the call's module after it (ES module order: every static import before the module that
  imports it, in the order written; a page's scripts as above). A CommonJS `require()` written after
  the init is placed as if hoisted (lowering only).
- **(d)** `kb/<vendor>.json` = the draft fields verbatim plus machine fields: `defaults[].appliesTo`/`machine`,
  `risky` (`RiskyPredicate`), `dashboard.rule` (`DecidedByRule`, the eight kinds), `opens`, `frameworkEntries`,
  `keys[].payloadFields`, and two added by S0 because the design names no machine form for them:
  `initShapes[].match` (`InitShapeMatch`: call/new export and global paths with argument indexes, JSX provider with
  config and key props, script-src URL patterns, snippet needles, and assignment global paths: a snippet's
  `X.init = { ... }` or classic top-level `var _xConfig = { ... }` whose assigned object is the config) and `options[].locate` (`OptionLocator`: a property
  path in an init or integration config, in a later call's argument, or a marker). `lookupDefault` never returns an
  `unverified` value and returns a `certaintyCap`. The drafts' and the import report's locations are command-line
  arguments of the scripts; no path into the private records is written under this folder.
  `keys[].pattern` is null when the vendor documents no shape, never empty or zero-width (the schema
  and the import reject one; redaction skips one).
  `kb/overlay/<vendor>.json` is the editable source of corrections and hand-written machine fields;
  `kb/<vendor>.json` is generated by `scripts/kb-import.mjs` and never edited by hand.
- **(e)** `EffectiveSetting` per concern (all but `own.payload`, in `CONCERNS` order) with state, decided-by (rule kind
  and actual winner), certainty and sorted provenance (code line and `via`, KB option + range + status + check date,
  delivered script, dashboard, declared config line, unresolved expression). Certainty is the weakest part
  (`weakest`). Exit 1 only for findings with status `new`, certainty `code`/`sdk-default`, severity at or above
  `--fail-on`, not experimental, not OW-001 (`src/cli/exit.ts`). Fingerprint: the formula in `fingerprint.ts`.

## Rules

**The contract** (types in `src/types.ts`: `Rule`, `RuleInput`, `RuleHit`, `CallSite`). A rule is one file,
`src/rules/<RULE-ID>.ts`, exporting one `Rule` (`id`, `title`, `concern`, `severity`, `experimental`, `looksAt`,
`why`, `remediation`, `evaluate(input)`), registered once in `src/rules/index.ts` (sorted by id; `scan` runs them in
that order and sorts the findings afterwards). An author owns only their rule file and `test/fixtures/<RULE-ID>/`.

- **What a rule reads.** `RuleInput` only: `inits` (every init site, the per-file reading merged with the cross-file
  reading: presence is the floor's, certainty the linking's), `floor` (for checks only), `facts` (elements, ASTs),
  `callSites(vendor, methods)`, `config`, `kb`. A rule never names a vendor (`npm run test:rule-vendor-free`
  also checks comments); vendor facts come from the knowledge base (option ids, markers with `protects`, init shapes).
  If a rule needs a vendor fact the knowledge base has no machine field for, the author asks for it; the rule core adds the field to `kb/overlay/` and regenerates `kb/`.
- **What a rule never does.** It never applies a gate (SDK or recording appears off): `buildFindings` caps every
  hit whose init is under one at "unresolved" with the gate's evidence, and gates never hide. It never reads
  `startsAtLoad` as a gate (null while the SDK appears off: "may start"; a consent rule reads `consent.startup`). It never looks for later calls in other files: what links across files is
  already in `inits` (`InitSite.laterCalls`, positive evidence only on load, unconditional, co-reached, after the
  init). It never drops a setting the floor shows exposed (dropping a hit is for the rule's own semantics only, e.g.
  a protecting marker in the init's own file).
- **Hits.** `RuleHit.certainty` is the setting's own (the floor, gates, reach and the activation of options are
  already in it); `buildFindings` caps again for gates and reach, applies overrides, `--experimental`, redaction
  and fingerprints. A hit at a call site (identify, capture, event payload) sets `initId` from `CallSite.initId`; a
  hit with `initId: null` is at most "unresolved" (`buildFindings` enforces it for every concern
  but `key.embedded`, whose facts belong to the file). Written values are always reported.
- **Helpers** (`src/rules/core.ts`). `concernHits(rule, input, { severity?, adjust? })`: one hit per init whose
  setting of the rule's concern is exposed, at `ruleLocation` (the first code line of an option in
  `EffectiveSetting.exposedBy`, else of the concern's options, else the init), with `settingMessage` (code
  facts apart from inferences, each labelled with its certainty). `callSiteHit`: a hit at a call site, capped when
  untied; `buildFindings` caps a tied one by its init exactly as the init's own findings are. `pageMarkers(input, vendor, concern)`: knowledge-base markers that protect a concern on `<html>` or
  `<body>`; only one in the init's own file may make a setting protected (presence is per file), one elsewhere or an
  unverified one only lowers certainty. SR-001 is the worked example.
- **Call sites** (`src/facts/call-sites.ts`). Calls whose callee resolves (cross-file resolver) to one of the
  vendor's packages or global roots, with the asked last name; tied to the vendor's only init in the call's file,
  else to its only init whose file one entry loads together with the call's file (`EvidenceReach.countsFor`), else
  to none. Real inits are tried first: an integration built outside any init (`replayIntegration(...)` in a file of
  its own) is tied to only when no real init ties. Tying by side (`TieSides`, `src/reach/reach.ts`): a client init file the framework or the SDK loads (an
  entry from a KB row with side "client", such as Next.js `instrumentation-client.*`) covers every file its project's
  client-side entries reach unconditionally. A framework row with `directives` (the Next.js App Router, side "server")
  puts what it reaches on the server side unless the nearest file on the import path starts with `'use client'` or
  `'use server'` (`leadingDirectives`); the Pages Router and other client or both-sides rows are client-side. A
  server init (one in Next.js `instrumentation.*` or in a file it imports in any way) covers the App Router's
  server-side files; one whose file a KB row marks side "edge" (`sentry.edge.config.*`) covers them only on a route
  whose page or a layout above it exports a `runtime` other than `'nodejs'` (`declaresNonNodeRuntime`). A call ties
  among the inits that cover its file and those sharing an entry with it that are not on another side; a file on both
  sides, or two such inits, leave the call untied. Where no side applies, the tie is by a shared entry alone. In both
  rules an init stands for the files where it runs (`TieSides.anchors`): its own file for an init at its module's top
  level (every side that loads the module); for an init inside a function, the files that call that function. Only a
  call or a JSX render runs a function; any other reference (`export default f;`, a re-export, an object or class
  member, an argument to a wrapper such as `once(...)`, an assignment) passes it on to whatever now holds it, whose
  calls count in turn (`UseReader`, `src/facts/uses.ts`, through imports and re-exports), followed on from a call that
  is itself inside a function, up to `MAX_USE_HOPS`. A function in a file with its own directive (`'use client'`) runs
  on that file's side, and only when it is called. A file that only imports something else from the init's module
  never counts, and a function called nowhere visible counts only in an entry that exports it (the framework calls its
  exports; an export of a page, layout or other framework entry that no module imports is therefore never "maybe").
  At the depth limit, or where a reference reaches no call the walk can see (passed to a wrapper, put in an
  array, read, an export no module imports), it gives no anchor and the init is "maybe": `tieToInit` then also asks
  with the init counted at its own file and at every file that imports it, directly or through others (`wide`), and
  ties only when both answers name the same init, so such a reference never raises a certainty. A client init file that covers the call's file keeps priority over an init
  inside a function. Two further readings (`TieReading`) only add candidates: the extended one, where a module a
  client init file imports so that it always loads (at its top level, directly or through other modules) covers that
  file's side as the client init file does (as a module the server init file loads covers the server's), and imports
  of a workspace package by its name (`@acme/obs`) are followed for anchors and for those modules; and the competing
  one, where a module a client init file loads only through a dynamic import or a conditional `require()` covers too.
  `tieToInit` counts every init the plain or the extended reading ties (so two candidates leave the call untied, and
  it ties where the plain reading tied none), then adds the competing reading's inits only to leave a tie undone.
  Markers
  (`initFor`) are on elements, which reach the page whichever side rendered them: the client init file covers a marker
  in any file the project's client, both-sides or App Router entries reach, and server and edge inits never tie to it. Conditions are those of a later call. The method names a rule asks for must come from the
  knowledge base or be generic; never a vendor name.
- **Names** (`src/rules/names.ts`). `matchName(name, list)`: exact after lower-casing and removing `_`/`-` is
  "exact" (`code`), a looser hit "heuristic"; plural and count forms never match; a leading `$` is removed and the
  hit is at most "heuristic" (a specification choice of the rule core). `matchRequestPath` for
  ER-002; `expressionPath`, `nodePath`, `valuePath` give the names of an expression (none for a call's result);
  `isForAwaitVariable` recognises a stream chunk.
- **Combination** (`src/effective/effective.ts` `settingFor`). A concern is the alternatives of its
  options (exposed if any is), with three rules: an option no value of which is risky (`risky: []`) never takes part
  while another option does; an option every locator of which is an integration (`httpClientIntegration`,
  `requestDataIntegration`, `replayCanvasIntegration`) takes part only when the init takes the integration (absent
  by the closed world of the literal list: not in play; open: "unknown"); an option with `activatedBy` (machine field,
  `kb/overlay`) takes part only while every activating option is exposed (a risky value written for it stays, at
  most "unresolved", with what it waits for). An option nobody wrote whose default is not verified for the version
  (`weak`) does not decide a concern another option decides; it stays in the provenance. `EffectiveSetting.exposedBy`
  names the options that expose it.
- **Fixtures.** `test/fixtures/<RULE-ID>/<vendor>/hit-*` with the three variants, `ok-*` (nothing at all from any
  rule: keep an ok fixture free of values another rule reports). A single `.html` page with an inline module script
  is reached (the page is an entry) and takes the version from `_project/`; use a directory fixture for a tree.
- **CLI.** `explain <RULE-ID>` prints the title, what the rule looks at, why, how to fix and the vendor documentation
  the knowledge base cites for its concern; `kb show <vendor> [--option <id>]` prints values, version ranges,
  status and sources. Unknown names are usage errors (exit 2).

## Resolver, reach and conditions

- **Helpers (A1).** A call of a `const` arrow/function expression or of a function declaration never assigned again,
  whose body is one expression or one `return <expr>` (not async, not a generator), resolves to that expression in the
  function's own file, parameters unknown; an imported helper costs one of the 3 hops; recursion stops at the active set.
  A whole result that is unknown or an environment value keeps the earlier reading (a call's result gives no value
  name). Imported values follow aliases and workspace packages like callees. A spread of alternatives of arrays
  (`...(c ? [x()] : [])`) is one `one-of` element; the calls in each alternative carry the test in `call.conditions`,
  which `buildFindings` appends to `Finding.conditions` for a finding written inside that call (shown, never evaluated).
- **Fixed conditions (A2).** `enclosingConditions(..., { fold })` marks an init's condition `never` when the resolver
  fixes its test to a literal that skips the init (`conditionFolder`). A `let` is read as its initialiser only when
  nothing in its file writes it again (`FileIndex.reassigned`: assignment, update, destructuring and `for...in`/`of`
  targets), an array only when no element is written (`mutated`). The `register` bound folds strictly
  (`resolve(ref, { strict: true })`): a value that may be an object or an array is read only when its file shows
  every use of it (`FileIndex.escapes`: not exported, every reference the object of a member whose value is only
  consumed); `decideSdk` treats it as the SDK-off gate, with the
  test's line and each constant's line as the evidence (findings kept, capped; `key.embedded` and SH-003 not lowered).
- **Workspace packages (A4).** `packageEntryFile` reads `exports` subpath keys and one-star patterns (conditions
  `source`, `import`, `module`, `default`, `require`; never `types`); a target missing from the tree under the package's
  tsconfig `outDir` is read from its `rootDir` (both written there).
- **Possible keys (A10).** `object.possibleKeys`: keys `x.k = ...` adds in the same function before the use (a `delete`
  before it cancels), with the write's own conditions; the object keeps `opaque`. Only key-name rules read them.
- **Typed parameters (A12).** `CallSite.untracedImport`: a call on a parameter whose written type is imported from a
  vendor package; `initId` is always null (at most "unresolved").
- **Init callbacks.** A parameter of a function written in an init's config that the shape's
  `instanceCallbacks` names (PostHog's `loaded`, parameter 0) is the instance the init's callee is
  called on (`posthog.init` gives `posthog`), so a data call on it is found, tied and judged as the
  same call on that instance is; the function may be a property, a method, nested, or in a `const`
  object passed as the config in the same file. Its later calls stay the init's own call chain.
- **Bundler entries (A13).** `findEntryPoints(..., readBundlerEntries)`: `entry`/`input` values read with the resolver,
  `path.resolve`/`path.join` (from `path`/`node:path`) of `__dirname` or `dirname(fileURLToPath(import.meta.url))` and
  string segments; only a path literal in full is an entry.
- **Switch expressions (C3).** For an option that is an `sdkGates[].target.option` of the init's shape, a written
  expression reads as the alternative that stops nothing; the gate shows the condition.
- **Version-range class.** A written value (not a presence-only call option) keeps its certainty on a newer version of a
  checked major and is capped at "unresolved" below the option's first verified version or on a major none of its
  verified rows checked (`outsideVerifiedRange`).

## CLI

`scan`, `inventory`, `baseline`, `explain`, `kb show`, `--version`, `--help`; `node:util` `parseArgs`,
strict. Exit 0 / 1 / 2; unreadable target files never cause 2. `--out` writes the chosen format to the file, and stdout
then shows the terminal report unless the format is already the terminal one. Colour only on a terminal; `NO_COLOR`
(non-empty) turns it off, `FORCE_COLOR` (not "0") on, `TERM=dumb` off. `--fail-on` takes high|medium|low|never and the
JSON's error|warning|note (the same levels).

Terminal report (`src/report/pretty.ts`): one line per vendor (inits in test files counted, not listed; the
conditions its findings share said once); findings in three groups, fails CI / proven from code but not failing CI /
to check (not proven from code), each by severity (high, medium, low) then path; at most five lines per finding
(title; path and code; what is sent and to whom, with the condition when not certain, from the rule's `sends`; what
decides it, for a finding not proven; fix). Findings in test files, files not read and the settings code cannot see
are count lines; `--verbose` adds the reasoning under each finding and the lists. Display only: JSON, the findings,
the counts and the exit code never depend on the terminal view.

**The scan worker** (`src/cli/worker.ts`): `scan`, `inventory` and `baseline` run in a worker thread started on the
bundle's own file, with a heap limit of half the machine's memory (or a container's limit) when that is more than
Node's default; a `--max-old-space-size` given to Node is the limit as it is (V8 applies it to every thread). The
worker runs `main()` unchanged and hands back every write in order with the exit code; the main thread writes them
only when the worker finished. A scan past its limit ends the worker with `ERR_WORKER_OUT_OF_MEMORY`, not a V8
abort: stderr says so with the number of files read and how to give it more, the exit code is 2, and nothing is
written. Under Node's permission model without `--allow-worker` the worker is refused and the command runs on the
main thread as before. Every other command runs on the main thread.

## Tests

- `npm test` builds the bundle first (vitest global setup), then runs everything; `npm run test:<name>` runs one part.
- **Safety**: the bundle runs in a child process under `test/harness/guards/audit.mjs`, a
  test-only `--import` preload that blocks and records network calls (net, tls, dgram, dns, http(s), http2, fetch,
  WebSocket) and process starts (child_process, workers, vm; the one worker let through is the bundle itself, listed
  apart), and records every path read, listed or written (with real paths), in the scan worker too. Node's
  permission model (`--permission`, reads allowed in the target, writes only in the output directory, no child
  processes; workers allowed, and refused once per command to show the main-thread run prints the same) is the second layer; it does not see reads through a symlink inside an
  allowed directory, which is why reads are audited. Offline runs are also repeated inside `unshare -rn` and must
  give the same bytes (skipped where unavailable; CI sets `REQUIRE_NETNS=1`). The bundle's syntax tree is audited
  with Babel (not grep, so knowledge-base strings cannot trip it). Every detector is first proved to fire on a
  planted network call or process start, including trap files that leave a marker when run.
- **Determinism**: two copies of one tree written in opposite orders at two paths give the same bytes; in
  process, a `ReadOnlyFs` that lists every directory in reverse gives the same JSON.
- **Lightness**: `npm pack --dry-run` size ≤ 1 MiB, one script file, no runtime dependency, and a lone
  copy of the bundle prints `--version`. The start and scan times are measured by `scripts/measure.mjs`.
- **Memory**: syntax trees are most of what a scan holds, so only the loader's `facts` keeps them (files the
  prefilter kept and files the resolver follows), with their type-only subtrees emptied (`emptyTypeOnly`: the walk
  never enters them; a parameter's type name stays for A12). Reach asks the loader for a file's imports only and
  keeps the edges, not the tree; its specifier index keeps detached specifiers, not the files' text; and whether a
  file counts for an init is kept per set of entry files, not per pair of files. `test/timing/memory.test.ts` scans the
  5,000-file worst case under a capped heap and a resident-set limit per Node.js major, each with the measurement it
  comes from (`MEMORY_LIMITS`, `rssLimitFor` in `scripts/gen-synthetic.mjs`; the test prints what it measured).
- **Name constant**: the name appears only in `src/name.ts` (and must agree with `package.json`).
- **Fixtures** (`test/harness/fixtures.ts`): `test/fixtures/<rule id | _init>/<vendor | _names | ...>/<fixture>`,
  where a fixture is `<hit|ok|later>-<slug>[.mut-<rename|reflow|restructure>][.<ext>]`, a file or a directory. Every
  `hit-*` under a rule id has all three variants. A single-file fixture is scanned with the nearest `_project/`
  (package.json, lockfile) beside it. Markers in a comment on the reported line: `expect: <RULE-ID> <certainty>`,
  `expect-init: <vendor> <shapeId>`, `expect-later: <method>`. A later call tied to no init (`InitSite.untiedCall`) keeps its own site but is no init: its line carries only `expect-later`. Output and markers must match exactly; an `ok-*`
  produces nothing at all. Fixture trees must avoid paths the repository ignores (`node_modules/`, `dist/`, `.env`).
  No file holds a realistic secret key (a value the tool's own secret-key shapes report as a key): a fixture writes a
  synthetic key marker instead, and the copy that is scanned gets a made-up value of the knowledge base's shape on
  the same line; a test builds its key with `syntheticKey` (`test/harness/secret-values.ts`, checked by
  `test/language/secret-values.test.ts`).
