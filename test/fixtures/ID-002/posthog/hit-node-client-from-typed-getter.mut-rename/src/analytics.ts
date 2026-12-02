import type { PostHog as ProductAnalytics } from "posthog-node";

let shared: ProductAnalytics | undefined;

export function register(sink: ProductAnalytics): void {
  shared = sink;
}

export function analyticsSink(): ProductAnalytics | undefined {
  return resolveSink();
}

function resolveSink(): ProductAnalytics | undefined {
  return shared;
}
