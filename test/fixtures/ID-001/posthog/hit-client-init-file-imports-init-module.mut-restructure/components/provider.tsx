"use client";

import posthog from "posthog-js";

function start(): void {
  posthog.init("phc_fixtureKey0123456789abcdefghijklmnopqrstuv", { api_host: "https://eu.i.posthog.com" });
}

export default function Provider() {
  start();
  return null;
}
