"use client";

import posthog from "posthog-js";

export function MetricsBoot() {
  posthog.init("phc_fixtureKey0123456789abcdefghijklmnopqrstuv", { api_host: "https://eu.i.posthog.com" });
  return null;
}
