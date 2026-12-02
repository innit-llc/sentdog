# Changelog

Each release lists the products it judges, the products it only shows as present, and what it cannot see. Versions
follow semantic versioning; before 1.0.0 a minor version may change the JSON and SARIF output.

## 0.1.1 (2026-12-03)

Setups and calls that 0.1.0 did not see. The same 34 rules on session replay, autocapture and event data, error
monitoring, identity, consent, region, keys and AI telemetry; none was added or removed.

### Judged

The rules run on the settings of these SDKs, against the defaults of the SDK version found in the lockfile:
Sentry, PostHog, Mixpanel, Amplitude, Segment, rrweb, LogRocket, Datadog RUM, OpenReplay, Smartlook, Highlight,
Statsig, LaunchDarkly, Unleash, DevCycle, Flagsmith, GrowthBook, Optimizely, Split, X Pixel, Pinterest Tag, TikTok Pixel, Meta Pixel, Reddit Pixel, Snap Pixel, Microsoft UET, Google tag, FullStory, Hotjar, Microsoft Clarity, Heap, Lucky Orange, Mouseflow, Inspectlet,
OpenTelemetry OpenAI instrumentation, Traceloop OpenLLMetry, OpenInference (Arize Phoenix), W&B Weave, Braintrust,
PromptLayer, Portkey, Langfuse, LangSmith, Helicone, Vercel AI SDK, Sentry AI monitoring, PostHog LLM analytics, Lunary,
Laminar, Opik, AgentOps, New Relic, Azure Application Insights, Grafana Faro, Bugsnag, Rollbar, Elastic APM RUM, Splunk RUM,
Customer.io, Jitsu, Hightouch, Treasure Data, RudderStack, Snowplow, Countly, Matomo, OpenPanel, Gleap, Pendo, Braze,
Mux Data, Firebase Analytics, Sentry React Native, Datadog React Native, AppsFlyer, Instabug, PostHog React Native, ClickStack (HyperDX), Algolia Insights, Adobe Experience Platform Web SDK, Dub, HubSpot, LinkedIn Insight Tag, Intercom, Brevo, Yandex Metrica, Branch, Umami.
Judged for the first time: Mixpanel's Node.js client (`mixpanel`), and Sentry's `@sentry/bun` and `@sentry/electron`
(main and renderer processes, against Sentry Electron's own versions).

### Shown as present only

As in 0.1.0.

### Added

Now found:

- **Names that end like an email address.** A user id or profile property whose name ends in `email`, `mail`
  or `email address` (`newEmail`, `viewer_email`, `signupEmailAddress`) is listed to check (ID-001, ID-002). A name
  that asks a yes/no question (`hasEmail`, `isEmailEnabled`) or ends in another word (`emailVerified`) is not; an exact
  `email`, `emailAddress` or `userEmail` keeps its certainty.
- **Sentry for NestJS.** `Sentry.init` from `@sentry/nestjs` is the setup, with its version from the lockfile, whatever
  its options. 0.1.0 found it only when an option turned on personal data, and then without a version.
- **Sentry for Bun and Electron.** `Sentry.init` from `@sentry/bun`, `@sentry/electron/main` or
  `@sentry/electron/renderer` is the setup. In the Electron main process, `dataCollection.userInfo: true` is ER-001,
  and the version's default for it is listed. With Sentry Electron 7.19.0 to 7.20.2, `sendDefaultPii: true` written
  without `dataCollection` is ER-001 in code, and `sendDefaultPii: false` is not a finding; other Electron versions
  list a written `sendDefaultPii` to check. `replayIntegration` from `@sentry/electron/renderer` is judged as Sentry's
  browser replay (SR-001, SR-003), and the AI integrations from `@sentry/electron/main` as Sentry AI monitoring
  (AI-001); an AI integration written in a `@sentry/nestjs` setup is judged as for `@sentry/node`.
- **Names through TypeScript.** A value written as `(user as User).email`, `user!.email`, `(user satisfies User).email`
  or in parentheses is read by its name, as `user.email` is: an email used as a user id is ID-001.
- **Mixpanel's Node.js client.** `Mixpanel.init(token)` from `mixpanel` is the setup; `people.set` and `track` are
  read as data calls, so a `$email` profile property is ID-002.
- **PostHog `alias`** (posthog-js and posthog-node) is read as a user-id call: an email-named alias is ID-001.
- **PostHog's `loaded` callback.** Calls on the instance PostHog passes to it (`loaded: (ph) => ph.identify(...)`,
  also as `function (posthog) { ... }`) are calls on PostHog, with the same certainty as calls on PostHog itself.
- **A PostHog setup behind a loader helper.** A function that loads the SDK with `import()`, keeps the promise in a
  module variable and returns it (`loadPostHog().then((posthog) => posthog.init(...))`) no longer hides the setup:
  it is found at its `init` call and its options are judged.
- **Next.js `instrumentation.ts`** (also under `src/`, Next.js 15 and later). A file that `register()` loads with
  `import()` or `require()` of a literal path, in the function's own body, runs with the app when every test on the
  way to the import is one the scan reads as letting it run: `NEXT_RUNTIME` compared with `"nodejs"`, another
  environment variable (also through a constant set from one), or a constant that is true and that nothing in its
  file writes again (a member of an object only when the object is never written, passed to a call or exported).
  Settings written there are
  then set in code, shown with those tests as their conditions. A file loaded only when `NEXT_RUNTIME` is `"edge"`
  (`sentry.edge.config.ts`) runs only if the app uses the Edge runtime: a `middleware` file (`.ts`, `.tsx`, `.js` or
  `.jsx`, at the app's top or under `src/`), or a route or page with `export const runtime = "edge"`. A middleware
  that chooses the Node.js runtime (`runtime: "nodejs"` in `export const config`, or `export const runtime =
  "nodejs"`) runs on Node.js from Next.js 15.5, and still on Edge before 15.2; in between, in a version the scan does
  not read, or when its runtime is not written as one of Next.js's values, the scan does not read where it runs and
  the file shows what 0.1.0 showed. Next.js reads a runtime only from `export const`: a runtime or `config` exported
  with `let` or `var` sets nothing, so a middleware stays on Edge and a route on Node.js. Without an Edge entry (a
  `proxy.ts` runs on Node.js), its settings are listed to check and do not fail CI, and so are the calls in other
  files tied to a setup there. A `switch` on `NEXT_RUNTIME` before the import is read
  per runtime, by the case it jumps to. A test fixed off in code
  before or around the import (`if (MODE === "off") return;` with `const MODE = "off"`, `if (false)`) makes the
  file's settings appear switched off: they are listed to check, and so are the calls tied to a setup there. **Where
  the scan cannot read a test on the way to the import** (a helper call, a member of an imported object, `typeof
  EdgeRuntime`), the result is what 0.1.0 showed: the file's settings are listed to check, the reason naming the
  test, and calls in other files keep their own certainty.
- **`entries` in `sentdog.config.json`** names the app's entry files, relative to the scanned folder
  (`{ "entries": ["src/server.ts"] }`); files they import are reached as from an entry the scan finds. A path that
  does not exist, a folder, or a path outside the scanned folder is a configuration error (exit 2).
- **No entry point.** When the scan finds no entry point and an SDK is set up in code, the output says so on its
  second line (JSON `noEntryPoint`, a SARIF tool notification, a line under the Markdown heading): findings in code
  are then shown to check and do not fail CI. The exit code does not change.

### Changed

- **A Next.js setup that runs only on the Edge runtime** (under `if (process.env.NEXT_RUNTIME === "edge")`, or after
  an early return on `"nodejs"`) is listed to check and does not fail CI when nothing shows that it runs on Edge, and
  so are the calls in other files tied to it. In `register()`, however it is written or exported (in
  `instrumentation.ts`, re-exported from another file, as another file's default export, through `export *`, an
  alias, a wrapping call or `exports.register`), and in a function defined inside it, that is when the app of the
  instrumentation file shows no Edge entry. Elsewhere (at the top of a file, or in a module a page imports) the scan
  does not read which app loads the file, so that is only when no project of the scanned folder shows an Edge entry:
  with one anywhere, the setup shows what 0.1.0 showed. A `middleware` that chooses the Node.js runtime counts as no
  Edge entry from Next.js 15.5 (the version read from the lockfile, or an exact version in `package.json`) and as an
  Edge entry before 15.2; from 15.2 to 15.4, or where the version is not read, nothing is held for it and the setup
  shows what 0.1.0 showed. Outside `register()`, a test that leaves the browser possible (`!== "nodejs"`) holds
  nothing. Inside
  `register()`, a setup is also listed to check under a test that reads `NEXT_RUNTIME` in a way the scan does not
  decide (a constant set from it, a function of the same file that reads it) when the app shows no Edge entry, and
  under a test fixed off in code. **Where the scan cannot read a test in `register()`** (a helper from another file, a
  member of a settings object, a parameter, a name written again after it is set, an exit inside a `try` that does
  not read `NEXT_RUNTIME`), the result is what 0.1.0 showed. 0.1.0 showed all of these setups as set in code.
- **A value written again is not read as its first value.** A `let` written again anywhere in its file by
  destructuring (`[on] = [true]`, `({ on } = settings)`) or as the variable of a `for...of` or `for...in` loop, and
  an array whose elements are written anywhere in its file (`flags[0] = false`), are read as not known, as a plain
  `on = true` already was: a setting given such a value is listed to check, and a test on it no longer makes a setup
  appear switched off. 0.1.0 read them as their first value.
- **The header's "knowledge base checked" date** (JSON `tool.kbChecked`, SARIF `knowledgeBaseChecked`) is the
  newest date a row of the knowledge base was checked. 0.1.0 showed the oldest vendor's date.
- **Sentry AI monitoring reads the AI library's version.** A Sentry server setup that records AI calls through its
  default integrations (AI-001) keeps its certainty only when the app's AI library (`ai`, `openai`,
  `@anthropic-ai/sdk`, `@google/genai`, `langchain`, `@langchain/core`, `@langchain/langgraph`) is at a version the
  Sentry version in use is known to record. Otherwise, or when either version cannot be read, the finding is listed
  to check and does not fail CI (for example `ai` 7 with Sentry 10, which records `ai` below 7 only).

### Known limits

As in 0.1.0, and:

- `@sentry/electron` imported from the package root (not `/main` or `/renderer`) is recognised by name only, with no
  version.
- An SDK client kept in a class field (`this.client`) or called through the project's own wrapper function is not
  followed, and neither is a loader helper in another file.
- In Next.js `register()`, an import of a computed path, one in a function nested inside it, one in another
  exported function, or one in a `register` re-exported from another file, written as `export const register =
  <another name>` or given through a wrapping call does not count as loading with the app (as in 0.1.0).
- A `NEXT_RUNTIME` test written through a constant set from the variable, a copy of it or a function is not decided.
  A file `register()` loads under one is listed to check even when the app shows an Edge entry; a setup in
  `register()` under one, and the calls tied to it, are listed to check unless the app shows an Edge entry. A test
  through a helper imported from another file is not traced to `NEXT_RUNTIME` at all: what it guards shows what 0.1.0
  showed.
- In Next.js `register()`, an exit before a setup or an import that sits in a loop, a `try` or a labelled statement,
  or a `break` under a further test inside a `switch` case, is not read per runtime: where it reads `NEXT_RUNTIME`,
  what follows is listed to check unless the app shows an Edge entry; otherwise it shows what 0.1.0 showed. A setup
  in a function written outside the runtime test (in `register()`'s own body, elsewhere in the file or in a helper
  imported from another file) that `register()` calls under the test is read as running whenever its file runs. A
  function given to a wrapping call is read as `register` even where the wrapper never calls it.
- A Next.js setup that runs only on Edge outside `register()`, in an app that shows no Edge entry, is set in code
  (as in 0.1.0) when another project of the scanned folder, such as a nested or neighbouring app, shows one: the scan
  does not read which app loads a file.
- A Next.js `middleware` file with an extension added by `pageExtensions` in `next.config` (other than `.ts`, `.tsx`,
  `.js`, `.jsx`) is not read as an Edge entry: a setup that runs only on Edge in such an app is listed to check.
- In Next.js 15.2 to 15.4, a `middleware` that chooses the Node.js runtime runs on Node.js only with
  `experimental.nodeMiddleware` in `next.config`, which the scan does not read: where it runs is not read, and a
  setup that runs only on Edge in such an app shows what 0.1.0 showed.

## 0.1.0 (2026-12-02)

The first public release.

### Judged

The rules run on the settings of these SDKs, against the defaults of the SDK version found in the lockfile:
Sentry, PostHog, Mixpanel, Amplitude, Segment, rrweb, LogRocket, Datadog RUM, OpenReplay, Smartlook, Highlight,
Statsig, LaunchDarkly, Unleash, DevCycle, Flagsmith, GrowthBook, Optimizely, Split, X Pixel, Pinterest Tag, TikTok Pixel, Meta Pixel, Reddit Pixel, Snap Pixel, Microsoft UET, Google tag, FullStory, Hotjar, Microsoft Clarity, Heap, Lucky Orange, Mouseflow, Inspectlet,
OpenTelemetry OpenAI instrumentation, Traceloop OpenLLMetry, OpenInference (Arize Phoenix), W&B Weave, Braintrust,
PromptLayer, Portkey, Langfuse, LangSmith, Helicone, Vercel AI SDK, Sentry AI monitoring, PostHog LLM analytics, Lunary,
Laminar, Opik, AgentOps, New Relic, Azure Application Insights, Grafana Faro, Bugsnag, Rollbar, Elastic APM RUM, Splunk RUM,
Customer.io, Jitsu, Hightouch, Treasure Data, RudderStack, Snowplow, Countly, Matomo, OpenPanel, Gleap, Pendo, Braze,
Mux Data, Firebase Analytics, Sentry React Native, Datadog React Native, AppsFlyer, Instabug, PostHog React Native, ClickStack (HyperDX), Algolia Insights, Adobe Experience Platform Web SDK, Dub, HubSpot, LinkedIn Insight Tag, Intercom, Brevo, Yandex Metrica, Branch, Umami.

### Shown as present only

Every other product the scan recognises is listed among the vendors with "not judged in this version" and never
produces a finding, so a project that uses it is told so rather than shown nothing. Some judged products are also
shown as present where a project uses a form of them this release does not read (New Relic's loader script,
Azure Application Insights' loader snippet, its Node.js package and its click plug-in). A project that uses
both a judged form and such a form lists the product once, as judged, with the other forms named "also used, not judged
in this version" (JSON `alsoUsedNotJudged`, SARIF `vendorFormsNotJudged`). A judged product the project depends on,
imports or calls with no setup call found in the code (an SDK started natively, a setup in a file the scan does not
read) is listed as "used; no setup call found in the code" with its data-call findings (JSON `usedWithoutInit`). So is
a judged product whose own setup forms alone appear: the loader of its snippet, or a call on the global its setup
defines, as a tag manager's snippet leaves it (`fbq("track", ...)`, `gtag("event", ...)`, `ttq.track(...)`). Those
forms are the judged setup itself, so they are never "also used, not judged"; a loader of it in a file with no setup
of the product still is. Only a product's own forms are listed: never another product's package (an OpenAI client is
not Helicone, the PostHog Node.js client is not PostHog's AI wrappers), and never a name the file binds itself.

### Added

- 34 rules on session replay, autocapture and event data, error monitoring, network data attached to events, identity,
  consent, region, keys and the prompts and responses AI telemetry records (`sentdog explain <ID>` for each).
- `scan`, `baseline`, `inventory`, `explain` and `kb show`; terminal, JSON, SARIF 2.1.0 and Markdown output.
- Certainty on every finding: only findings proven from code (set in code, or a known default of the SDK version)
  fail CI; the rest are listed to check.
- Suppression comments with a reason (`sentdog-ignore <ID> -- <reason>`), baselines, and `sentdog.config.json` for
  what code cannot show (declared consent, region, dashboard settings) and for turning rules off.
- A GitHub Action that installs an exact version outside the checkout and uploads SARIF to code scanning.

### Known limits

- Settings made in a vendor's dashboard are not visible. Findings that depend on them are marked "depends on
  dashboard" and never fail CI; declare the setting in `sentdog.config.json` to settle them.
- A value computed at run time, or set in code the scan cannot follow, gives an "unclear from code" finding, or for a
  replay setting the scan cannot tell, a line under "Could not tell from code"; neither fails CI.
- Only JavaScript and TypeScript sources (with JSX, Vue, Svelte, Astro, and script tags in HTML and server templates)
  and deployment files are read. Files the parser cannot read are listed as not read.
- The upload of the SARIF output to GitHub code scanning has been checked against the SARIF schema, not on a live
  repository.
- A setting that an SDK applies only in the browser build of a package that also runs on Node.js is judged where the
  scan can tell that the init runs in a page (an HTML page, a script or snippet, a file a client-side framework entry
  loads); elsewhere its finding is "unclear from code", with the reason.
