# Changelog

Each release lists the products it judges, the products it only shows as present, and what it cannot see. Versions
follow semantic versioning; before 1.0.0 a minor version may change the JSON and SARIF output.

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
