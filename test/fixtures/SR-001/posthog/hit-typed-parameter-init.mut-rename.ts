import type { PostHog as AnalyticsClient } from "posthog-js";

export function bootTelemetry(sdk: AnalyticsClient, projectToken: string): void {
  sdk.init(projectToken, { api_host: "https://eu.i.posthog.com" }); // expect: SR-001 unresolved
}
