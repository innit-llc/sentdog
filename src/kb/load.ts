// The bundled knowledge base.
//
// Contract:
// - The vendor JSON files in kb/ are imported statically (`import x from "../../kb/<vendor>.json"
//   with { type: "json" }`), so esbuild inlines them into the one bundle file. Nothing is read from
//   disk and nothing is fetched at run time.
// - Returns vendors sorted by id; `checked` is the newest date a row was checked (newestCheck), shown in the
//   output header.
//
// kb/<vendor>.json is written by scripts/kb-import.mjs (never by hand); kb/overlay/ holds the
// corrections and hand-written machine fields the import applies and is not imported here.

import amplitude from "../../kb/amplitude.json" with { type: "json" };
import bugsnag from "../../kb/bugsnag.json" with { type: "json" };
import customerio from "../../kb/customerio.json" with { type: "json" };
import clarity from "../../kb/clarity.json" with { type: "json" };
import datadogRum from "../../kb/datadog-rum.json" with { type: "json" };
import devcycle from "../../kb/devcycle.json" with { type: "json" };
import flagsmith from "../../kb/flagsmith.json" with { type: "json" };
import growthbook from "../../kb/growthbook.json" with { type: "json" };
import elasticApmRum from "../../kb/elastic-apm-rum.json" with { type: "json" };
import fullstory from "../../kb/fullstory.json" with { type: "json" };
import grafanaFaro from "../../kb/grafana-faro.json" with { type: "json" };
import heap from "../../kb/heap.json" with { type: "json" };
import hightouch from "../../kb/hightouch.json" with { type: "json" };
import highlight from "../../kb/highlight.json" with { type: "json" };
import jitsu from "../../kb/jitsu.json" with { type: "json" };
import hotjar from "../../kb/hotjar.json" with { type: "json" };
import launchdarkly from "../../kb/launchdarkly.json" with { type: "json" };
import logrocket from "../../kb/logrocket.json" with { type: "json" };
import azureAppinsights from "../../kb/azure-appinsights.json" with { type: "json" };
import mixpanel from "../../kb/mixpanel.json" with { type: "json" };
import newrelicBrowser from "../../kb/newrelic-browser.json" with { type: "json" };
import openreplay from "../../kb/openreplay.json" with { type: "json" };
import optimizely from "../../kb/optimizely.json" with { type: "json" };
import split from "../../kb/split.json" with { type: "json" };
import posthog from "../../kb/posthog.json" with { type: "json" };
import rollbar from "../../kb/rollbar.json" with { type: "json" };
import rrweb from "../../kb/rrweb.json" with { type: "json" };
import segment from "../../kb/segment.json" with { type: "json" };
import sentry from "../../kb/sentry.json" with { type: "json" };
import smartlook from "../../kb/smartlook.json" with { type: "json" };
import splunkRum from "../../kb/splunk-rum.json" with { type: "json" };
import statsig from "../../kb/statsig.json" with { type: "json" };
import unleash from "../../kb/unleash.json" with { type: "json" };
import pinterestTag from "../../kb/pinterest-tag.json" with { type: "json" };
import xPixel from "../../kb/x-pixel.json" with { type: "json" };
import tiktokPixel from "../../kb/tiktok-pixel.json" with { type: "json" };
import metaPixel from "../../kb/meta-pixel.json" with { type: "json" };
import redditPixel from "../../kb/reddit-pixel.json" with { type: "json" };
import snapPixel from "../../kb/snap-pixel.json" with { type: "json" };
import microsoftUet from "../../kb/microsoft-uet.json" with { type: "json" };
import googleTag from "../../kb/google-tag.json" with { type: "json" };
import otelOpenai from "../../kb/otel-openai.json" with { type: "json" };
import traceloop from "../../kb/traceloop.json" with { type: "json" };
import openinference from "../../kb/openinference.json" with { type: "json" };
import weave from "../../kb/weave.json" with { type: "json" };
import braintrust from "../../kb/braintrust.json" with { type: "json" };
import promptlayer from "../../kb/promptlayer.json" with { type: "json" };
import portkey from "../../kb/portkey.json" with { type: "json" };
import langfuse from "../../kb/langfuse.json" with { type: "json" };
import langsmith from "../../kb/langsmith.json" with { type: "json" };
import helicone from "../../kb/helicone.json" with { type: "json" };
import vercelAiSdk from "../../kb/vercel-ai-sdk.json" with { type: "json" };
import sentryAi from "../../kb/sentry-ai.json" with { type: "json" };
import posthogAi from "../../kb/posthog-ai.json" with { type: "json" };
import lunary from "../../kb/lunary.json" with { type: "json" };
import laminar from "../../kb/laminar.json" with { type: "json" };
import opik from "../../kb/opik.json" with { type: "json" };
import agentops from "../../kb/agentops.json" with { type: "json" };
import treasureData from "../../kb/treasure-data.json" with { type: "json" };
import rudderstack from "../../kb/rudderstack.json" with { type: "json" };
import snowplow from "../../kb/snowplow.json" with { type: "json" };
import countly from "../../kb/countly.json" with { type: "json" };
import matomo from "../../kb/matomo.json" with { type: "json" };
import openpanel from "../../kb/openpanel.json" with { type: "json" };
import gleap from "../../kb/gleap.json" with { type: "json" };
import pendo from "../../kb/pendo.json" with { type: "json" };
import braze from "../../kb/braze.json" with { type: "json" };
import muxData from "../../kb/mux-data.json" with { type: "json" };
import clickstack from "../../kb/clickstack.json" with { type: "json" };
import algoliaInsights from "../../kb/algolia-insights.json" with { type: "json" };
import adobeAlloy from "../../kb/adobe-alloy.json" with { type: "json" };
import dub from "../../kb/dub.json" with { type: "json" };
import yandexMetrica from "../../kb/yandex-metrica.json" with { type: "json" };
import branch from "../../kb/branch.json" with { type: "json" };
import umami from "../../kb/umami.json" with { type: "json" };
import firebaseAnalytics from "../../kb/firebase-analytics.json" with { type: "json" };
import hubspot from "../../kb/hubspot.json" with { type: "json" };
import linkedinInsight from "../../kb/linkedin-insight.json" with { type: "json" };
import intercom from "../../kb/intercom.json" with { type: "json" };
import brevo from "../../kb/brevo.json" with { type: "json" };
import sentryReactNative from "../../kb/sentry-react-native.json" with { type: "json" };
import datadogReactNative from "../../kb/datadog-react-native.json" with { type: "json" };
import appsflyer from "../../kb/appsflyer.json" with { type: "json" };
import instabug from "../../kb/instabug.json" with { type: "json" };
import posthogReactNative from "../../kb/posthog-react-native.json" with { type: "json" };
import luckyOrange from "../../kb/lucky-orange.json" with { type: "json" };
import mouseflow from "../../kb/mouseflow.json" with { type: "json" };
import inspectlet from "../../kb/inspectlet.json" with { type: "json" };
import type { KbVendor, KnowledgeBase } from "../types.ts";

// The JSON is checked by validateKbVendor in the import and in test/kb/; the cast only tells the
// compiler what the checked shape is.
const FILES = [
  amplitude,
  azureAppinsights,
  bugsnag,
  clarity,
  customerio,
  appsflyer,
  datadogReactNative,
  datadogRum,
  devcycle,
  elasticApmRum,
  flagsmith,
  fullstory,
  grafanaFaro,
  growthbook,
  heap,
  highlight,
  hightouch,
  hotjar,
  launchdarkly,
  jitsu,
  instabug,
  logrocket,
  mixpanel,
  newrelicBrowser,
  openreplay,
  optimizely,
  split,
  posthog,
  rollbar,
  posthogReactNative,
  rrweb,
  segment,
  sentry,
  sentryReactNative,
  smartlook,
  splunkRum,
  statsig,
  unleash,
  xPixel,
  pinterestTag,
  tiktokPixel,
  metaPixel,
  redditPixel,
  snapPixel,
  microsoftUet,
  googleTag,
  otelOpenai,
  traceloop,
  openinference,
  weave,
  braintrust,
  promptlayer,
  portkey,
  langfuse,
  langsmith,
  helicone,
  vercelAiSdk,
  sentryAi,
  posthogAi,
  lunary,
  laminar,
  opik,
  agentops,
  treasureData,
  rudderstack,
  snowplow,
  countly,
  matomo,
  openpanel,
  gleap,
  pendo,
  braze,
  muxData,
  clickstack,
  algoliaInsights,
  adobeAlloy,
  dub,
  yandexMetrica,
  branch,
  umami,
  firebaseAnalytics,
  hubspot,
  linkedinInsight,
  intercom,
  brevo,
  luckyOrange,
  mouseflow,
  inspectlet,
] as unknown as readonly KbVendor[];

let cached: KnowledgeBase | null = null;

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The newest date a row of the knowledge base was checked: a vendor's `checked`, or a `checked` or `retrieved` date
 * written in its rows (a delivered script's check, a document's or a CDN script's retrieval). A vendor's own date
 * stays as its draft wrote it, so rows added later (with later evidence) move this date, not the vendor's.
 */
function newestCheck(vendors: readonly KbVendor[]): string {
  let newest = "";
  const visit = (o: unknown): void => {
    if (Array.isArray(o)) {
      for (const x of o) visit(x);
      return;
    }
    if (o === null || typeof o !== "object") return;
    for (const k in o) {
      const v = (o as Record<string, unknown>)[k];
      if (typeof v !== "string") visit(v);
      else if ((k === "checked" || k === "retrieved") && v > newest && DATE.test(v)) newest = v;
    }
  };
  visit(vendors);
  return newest;
}

export function loadKnowledgeBase(): KnowledgeBase {
  if (cached) return cached;
  const vendors = [...FILES].sort((a, b) => (a.vendor < b.vendor ? -1 : a.vendor > b.vendor ? 1 : 0));
  cached = Object.freeze({ checked: newestCheck(vendors), vendors: Object.freeze(vendors) });
  return cached;
}
