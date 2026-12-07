// Words the reports use for states, certainties and vendors. English only, no legal-conclusion words;
// the certainty labels are the words shown in brackets.

import { CONFIG_FILE_NAME } from "../name.ts";
import type { Certainty, Concern, Destination, PackageVersion, SettingState, Severity, VendorId, VendorSummary } from "../types.ts";

/**
 * Said at the top of every output of a scan that found an SDK set up in code but no entry point at all
 * (ScanReport.noEntryPoint): no file can be shown to run, so no finding in code fails CI. The one place
 * this sentence is written.
 */
export const NO_ENTRY_POINT_NOTICE = `No entry point found: findings in code are shown to check and do not fail CI. Name your app's entry files in ${CONFIG_FILE_NAME} "entries".`;

/** The label shown in brackets after a finding or a setting. */
export function certaintyLabel(c: Certainty, checked: string | null = null): string {
  switch (c) {
    case "code":
      return "set in code";
    case "sdk-default":
      return "SDK default";
    case "remote":
      return "project setting, fetched";
    case "vendor-default":
      return checked === null ? "vendor default" : `vendor default, checked ${checked}`;
    case "dashboard":
      return "depends on dashboard";
    case "unresolved":
      return "could not resolve";
    case "heuristic":
      return "guess from names";
  }
}

/**
 * The terminal's word for a certainty: the same words as certaintyLabel except "could not resolve",
 * which the terminal says as "unclear from code". JSON keeps certaintyLabel's words.
 */
export function certaintyWord(c: Certainty): string {
  return c === "unresolved" ? "unclear from code" : certaintyLabel(c);
}

/**
 * The terminal's severity words: high, medium, low. JSON and SARIF keep error, warning and note;
 * `--fail-on` accepts both spellings.
 */
export const SEVERITY_WORDS: Readonly<Record<Severity, string>> = { error: "high", warning: "medium", note: "low" };

/** Derivation text for the terminal: the bracket word of certaintyLabel and the scan's own terms in plain words. */
export function plainText(text: string): string {
  return text
    .replace(/\[could not resolve\]/g, "[unclear from code]")
    .replace(/\(could not resolve\)/g, "(unclear from code)")
    .replace(/lift this off switch/g, "switch it back on")
    .replace(/\b(this|that|the) off switch\b/g, "$1 switch")
    .replace(/\ban off switch\b/g, "a switch")
    .replace(/\boff switch\b/g, "the switch");
}

/** A setting's state as the answer to its concern's statement (concernLabel). */
export function stateLabel(s: SettingState): string {
  switch (s) {
    case "exposed":
      return "yes";
    case "protected":
      return "no";
    case "dashboard-dependent":
      return "depends on dashboard";
    case "unknown":
      return "could not tell";
  }
}

const VENDOR_NAMES: Readonly<Record<VendorId, string>> = {
  sentry: "Sentry",
  posthog: "PostHog",
  "datadog-rum": "Datadog RUM",
  mixpanel: "Mixpanel",
  amplitude: "Amplitude",
  segment: "Segment",
  logrocket: "LogRocket",
  openreplay: "OpenReplay",
  highlight: "Highlight",
  rrweb: "rrweb",
  smartlook: "Smartlook",
  statsig: "Statsig",
  "x-pixel": "X Pixel",
  "pinterest-tag": "Pinterest Tag",
  "tiktok-pixel": "TikTok Pixel",
  "meta-pixel": "Meta Pixel",
  "reddit-pixel": "Reddit Pixel",
  "snap-pixel": "Snap Pixel",
  "microsoft-uet": "Microsoft UET",
  agentops: "AgentOps",
  opik: "Opik",
  laminar: "Laminar",
  lunary: "Lunary",
  "posthog-ai": "PostHog LLM analytics",
  "sentry-ai": "Sentry AI monitoring",
  "vercel-ai-sdk": "Vercel AI SDK",
  helicone: "Helicone",
  langsmith: "LangSmith",
  langfuse: "Langfuse",
  portkey: "Portkey",
  promptlayer: "PromptLayer",
  braintrust: "Braintrust",
  weave: "W&B Weave",
  openinference: "OpenInference (Arize Phoenix)",
  traceloop: "Traceloop OpenLLMetry",
  "otel-openai": "OpenTelemetry OpenAI instrumentation",
  "newrelic-browser": "New Relic",
  "azure-appinsights": "Azure Application Insights",
  "splunk-rum": "Splunk RUM",
  "elastic-apm-rum": "Elastic APM RUM",
  "rollbar": "Rollbar",
  "bugsnag": "Bugsnag",
  "grafana-faro": "Grafana Faro",
  customerio: "Customer.io",
  jitsu: "Jitsu",
  rudderstack: "RudderStack",
  hightouch: "Hightouch",
  "treasure-data": "Treasure Data",
  snowplow: "Snowplow",
  matomo: "Matomo",
  countly: "Countly",
  openpanel: "OpenPanel",
  gleap: "Gleap",
  pendo: "Pendo",
  braze: "Braze",
  dub: "Dub",
  clickstack: "ClickStack (HyperDX)",
  "algolia-insights": "Algolia Insights",
  "adobe-alloy": "Adobe Experience Platform Web SDK",
  "yandex-metrica": "Yandex Metrica",
  "mux-data": "Mux Data",
  "firebase-analytics": "Firebase Analytics",
  "sentry-react-native": "Sentry React Native",
  "datadog-react-native": "Datadog React Native",
  "appsflyer": "AppsFlyer",
  branch: "Branch",
  "instabug": "Instabug",
  "posthog-react-native": "PostHog React Native",
  fullstory: "FullStory",
  hotjar: "Hotjar",
  clarity: "Microsoft Clarity",
  heap: "Heap",
  launchdarkly: "LaunchDarkly",
  unleash: "Unleash",
  devcycle: "DevCycle",
  flagsmith: "Flagsmith",
  growthbook: "GrowthBook",
  optimizely: "Optimizely",
  split: "Split",
  "google-tag": "Google tag",
  "vercel-analytics": "Vercel Analytics",
  plausible: "Plausible",
  umami: "Umami",
  intercom: "Intercom",
  mouseflow: "Mouseflow",
  "lucky-orange": "Lucky Orange",
  inspectlet: "Inspectlet",
  "crazy-egg": "Crazy Egg",
  hubspot: "HubSpot",
  "linkedin-insight": "LinkedIn Insight Tag",
  brevo: "Brevo",
};

export function vendorName(v: VendorId): string {
  return VENDOR_NAMES[v] ?? v;
}

/** Each concern as a statement that is true when its setting is "exposed", in a user's words. */
const CONCERN_LABELS: Readonly<Record<Concern, string>> = {
  "replay.enabled": "session replay can record",
  "replay.text": "replays show page text",
  "replay.inputs": "replays show input values",
  "replay.media": "replays show images and media",
  "replay.attributes": "replays show element attributes",
  "replay.canvas": "replays show canvas content",
  "replay.iframes": "replays show cross-origin iframes",
  "replay.network.bodies": "replays keep request and response bodies",
  "replay.network.headers": "replays keep request and response headers",
  "replay.network.timing": "replays keep request URLs",
  "replay.console": "replays keep console output",
  "replay.unmaskScope": "replays unmask large page areas",
  "feedback.screenshot": "feedback can attach a screen capture",
  "autocapture.text": "events carry element text",
  "autocapture.attributes": "events carry element attributes",
  "autocapture.inputs": "events carry input values",
  "url.capture": "events carry full page URLs",
  "identity.userId": "the user identifier may be personal data",
  "identity.traits": "user profiles carry direct identifiers",
  "identity.forwarded": "identifiers are passed between services",
  "pii.defaults": "default personal-data collection is on",
  "pii.ip": "IP addresses are collected",
  "event.payload": "event and error data carry request data",
  "network.bodies": "events or spans carry request and response bodies or headers",
  "consent.startup": "tracking starts before consent",
  "consent.signals": "browser opt-out signals are ignored",
  "storage.persistence": "identifiers are kept in cookies or storage",
  "transport.region": "the destination host or region is set",
  "transport.proxy": "data goes through a proxy or tunnel",
  "key.embedded": "a project key is written in code",
  "scrubbing.hook": "no scrubbing hook runs before sending",
  "config.remote": "the dashboard can change these settings",
  "llm.content": "AI telemetry records prompts and responses",
  "own.payload": "the app sends listed values itself",
};

export function concernLabel(c: Concern): string {
  return CONCERN_LABELS[c] ?? c;
}

export function destinationLabel(d: Destination, vendor: VendorId): string {
  const unless = d.conditional === true ? ", unless another value set at run time replaces it" : "";
  if (d.kind === "vendor-cloud") return `${vendorName(vendor)} cloud (region: ${d.region === "unknown" ? "unknown" : d.region}${unless})`;
  if (d.kind === "other-host") return d.host === null ? `a path on the app's own site${unless === "" ? "" : ` (${unless.slice(2)})`}` : `another host: ${d.host}${unless === "" ? "" : ` (${unless.slice(2)})`}`;
  return "not known from code";
}

export function replayLabel(r: VendorSummary["replay"]): string {
  switch (r) {
    case "possible":
      return "on";
    case "impossible":
      return "appears off in code";
    case "dashboard-dependent":
      return "depends on dashboard";
    case "unknown":
      return "unclear from code";
    case "none":
      return "not offered";
  }
}

export function versionLabel(v: PackageVersion, kbChecked: string): string {
  const s = v.source;
  const version = v.version ?? (v.range === null ? "version unknown" : `range ${v.range}`);
  let from: string;
  switch (s.kind) {
    case "lockfile":
      from = s.file;
      break;
    case "range":
      from = s.unreadLockfile === null ? `${s.packageJson}, no lockfile` : `${s.packageJson}, ${s.unreadLockfile} not readable`;
      break;
    case "cdn-url":
      from = "CDN URL";
      break;
    case "latest":
      from = `latest as of ${kbChecked}`;
      break;
    case "unknown":
      from = s.reason;
      break;
  }
  return `${v.package} ${version} (${from})`;
}

/** 1284 -> "1,284" without depending on the platform's locale data. */
export function groupDigits(n: number): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}
