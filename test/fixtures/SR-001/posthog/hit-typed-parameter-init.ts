import type { PostHog } from "posthog-js";

export function startAnalytics(client: PostHog, key: string): void {
  client.init(key, { api_host: "https://eu.i.posthog.com" }); // expect: SR-001 unresolved
}
