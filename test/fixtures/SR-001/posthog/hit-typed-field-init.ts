import type { PostHog } from "posthog-js";

export class Analytics {
  private client: PostHog | null = null;

  start(client: PostHog, key: string): void {
    this.client = client;
    this.client.init(key, { api_host: "https://eu.i.posthog.com" }); // expect: SR-001 unresolved
  }
}
