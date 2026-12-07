# Sentdog

**Sentdog finds the settings in your JavaScript and TypeScript code that make session-replay, analytics and
error-monitoring SDKs send more than you meant:** unmasked page text and form inputs in replays, request bodies in
error reports, email-named values as user ids, tracking that starts before declared consent, keys left in source.

An SDK sends what its options and its version's defaults say, and many defaults change between versions or are decided
in the vendor's dashboard. Sentdog reads your code, resolves the SDK version from your lockfile, and checks each setting
against a knowledge base of verified defaults by version. Sends nothing unless turned on (`--resolve-remote` or
`resolveRemote` in the config); when on, it only GETs the PostHog replay settings with the public project key. It never
runs your code, has no runtime dependencies, and uses no AI.

```sh
npx sentdog scan                  # the current folder
npx sentdog scan --target ./web   # another folder
```

Needs Node.js 22.18+ on the 22 line, or 24.11+. Exit code 1 means a finding fails CI.

## What a scan looks like

```text
$ npx sentdog scan
sentdog 0.2.0 · knowledge base checked 2026-12-02 · 5 files, 1 read as code · offline
1 finding fails CI (1 high) · exit 1

Sentry  @sentry/react 10.20.0 (package.json, no lockfile) · set up at src/monitoring.ts:3
  replay: on (10 % of sessions) · sends to: not known from code
  starts as soon as its code runs

Fail CI (1)
✖ high    Sentry: Session replay records page text unmasked  set in code · SR-001
  src/monitoring.ts:8
  maskAllText: false,
  Sends the text shown on recorded pages (names, messages, account details) to Sentry.
  Fix: Set maskAllText: true in the replay integration's options; unmask only the elements that are known to hold no personal data.
  If this is intended: add // sentdog-ignore SR-001 -- <reason> on the line above

Could not tell from code, so neither reported nor cleared (sentdog inventory shows why):
  Sentry set up at src/monitoring.ts:3: replays show element attributes, replays unmask large page areas
...
```

Each finding says what is sent, to whom, and how to change it. Only findings proven from code (set in code, or a known
default of your SDK version) fail CI. A finding the code does not settle is under "To check", with what is open: a dashboard setting, a default the vendor delivers, names that only suggest the data, a value or a setup the scan cannot resolve, whether the SDK or its recording runs at all, a file no page entry is shown to reach or one listed in .gitignore, or a call tied to no setup.

## What it checks

- **Session replay**: page text, input values, images, element attributes, canvas, iframes, request and response
  bodies and headers, console output, request URLs; unmask rules that cover most of the page.
- **Autocapture and events**: element text and input values sent as event data, secret-named keys, and (experimental,
  with `--experimental`) whole objects.
- **Error monitoring**: default personal-data collection, request data and console output attached to reports.
- **Identity and consent**: email-named values as user ids, direct identifiers on user profiles, tracking that starts
  before declared consent, opt-out signals turned off, a region other than the declared one.
- **Keys**: vendor secret keys in source, project keys baked into deployment defaults or used as a fallback literal.

Judged in this version: Sentry, PostHog, Mixpanel, Amplitude, Segment, rrweb, LogRocket, Datadog RUM, OpenReplay,
Smartlook, Highlight, Statsig, LaunchDarkly, Unleash, DevCycle, Flagsmith, GrowthBook, Optimizely, Split, X Pixel, Pinterest Tag, TikTok Pixel, Meta Pixel, Reddit Pixel, Snap Pixel, Microsoft UET, Google tag, FullStory, Hotjar, Microsoft Clarity, Heap, Lucky Orange, Mouseflow, Inspectlet,
OpenTelemetry OpenAI instrumentation, Traceloop OpenLLMetry, OpenInference (Arize Phoenix), W&B Weave, Braintrust,
PromptLayer, Portkey, Langfuse, LangSmith, Helicone, Vercel AI SDK, Sentry AI monitoring, PostHog LLM analytics, Lunary,
Laminar, Opik, AgentOps, New Relic, Azure Application Insights, Grafana Faro, Bugsnag, Rollbar, Elastic APM RUM, Splunk RUM,
Customer.io, Jitsu, Hightouch, Treasure Data, RudderStack, Snowplow, Countly, Matomo, OpenPanel, Gleap, Pendo, Braze,
Mux Data, Firebase Analytics, Sentry React Native, Datadog React Native, AppsFlyer, Instabug, PostHog React Native, ClickStack (HyperDX), Algolia Insights, Adobe Experience Platform Web SDK, Dub, HubSpot, LinkedIn Insight Tag, Intercom, Brevo, Yandex Metrica, Branch, Umami.
Mixpanel includes its Node.js client; Sentry includes `@sentry/nestjs`, `@sentry/bun` and `@sentry/electron`.
Other products the scan recognises are listed as present, without findings.
`npx sentdog explain <ID>` explains any rule; `npx sentdog kb show <vendor>` shows the defaults and their sources.

## Use it in CI

```yaml
- uses: actions/setup-node@v7
  with: { node-version: 24 }
- run: npx sentdog@0.2.0 scan --format sarif --out sentdog.sarif
```

`--fail-on high|medium|low|never` sets the lowest severity that fails (default `high`). Exit codes: `0` nothing fails
CI, `1` findings fail CI, `2` the tool could not run. Formats: `pretty` (default), `json`, `sarif`, `md`.

The repository is also a GitHub Action that installs the exact version outside your checkout, runs nothing from it,
and uploads the results to code scanning (`permissions: security-events: write`); see `action.yml` for its inputs.

PostHog decides much of session replay in its project settings, so those findings say "depends on dashboard".
`--resolve-remote` (or `{ "resolveRemote": true }` in `sentdog.config.json`, or the Action's `resolve-remote: true`)
fetches those settings from the address the PostHog SDK uses, with the project key the code writes or the environment
variable it names, directly or through a `const` in the same file (`--posthog-token <key>` when the code holds no
project key at all). A proxy or unknown host is asked first, then PostHog's US and EU hosts; a request is tried once
more only after a timeout, a connection error or HTTP 5xx. A `sentdog.config.json` inside the scanned folder can turn
this on too, so check that file in code you did not write. Recording off in the project, or the project's sample rate
of 0 where the SDK acts on it, lowers its findings to "to check"; a risky setting the project holds fails CI like one in
code, unless code the scan cannot read may change it. The fetch time and URL (key masked) are shown.

To adopt it on an existing codebase, record what is there today and fail only on new findings:

```sh
npx sentdog baseline --out sentdog-baseline.json
npx sentdog scan --baseline sentdog-baseline.json
```

## When a finding is intended

Write a comment on the line above, with the reason:

```ts
// sentdog-ignore SR-001 -- marketing pages only, no user data on them
maskAllText: false,
```

Put what code cannot show in `sentdog.config.json` at the scanned folder's root, such as
`{ "declared": { "consentRequired": true } }`; the `rules` setting turns a rule off or changes its severity.
A finding in a file no entry point is shown to reach (an HTML page, a framework's entry file) is to check; when the
scan finds no entry point at all, it says so first. Name your app's entry files in the same file:
`{ "entries": ["src/server.ts"] }`.

## What it does not do

- It does not watch network traffic or read vendor dashboards, except PostHog's web replay settings when
  `--resolve-remote` is on; dashboard-dependent findings are marked as such.
- It reads JavaScript and TypeScript (with JSX, Vue, Svelte, Astro, and script tags in HTML and server templates) and
  the deployment files where keys are set. SDKs for other languages are not read.
- It reports what the code sends. Whether that is acceptable for your product is your decision; Sentdog gives no
  legal assessment.

## Commands

```text
sentdog scan [--target <dir>] [--format pretty|json|sarif|md] [--out <file>] [--fail-on <level>]
             [--config <file>] [--baseline <file>] [--experimental] [--verbose]
             [--resolve-remote] [--posthog-token <key>]...
sentdog baseline [--target <dir>] --out <file>
sentdog inventory [--target <dir>]   SDKs, versions, setup locations and effective settings, no rules
sentdog explain <rule>
sentdog kb show <vendor> [--option <id>]
```

## Licence

Sentdog is source-available under the [Functional Source License 1.1, ALv2 Future License](LICENSE) (FSL-1.1-ALv2).
You may use, modify and redistribute it for any purpose other than a Competing Use: making it available to others in a
commercial product or service that substitutes for it, substitutes for another product or service we offer using it
that exists on the date we make Sentdog available, or offers the same or substantially similar functionality
(see LICENSE). Each release becomes available under the Apache License 2.0 two years after it is published.
Copyright 2026 INNIT LLC. Bundled third-party code: [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt).
Product names are trademarks of their owners; Sentdog is not affiliated with them.
