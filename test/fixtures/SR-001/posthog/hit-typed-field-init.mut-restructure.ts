import type { PostHog } from "posthog-js";

export class Analytics {
  constructor(private readonly client: PostHog) {}

  start(key: string): void {
    const options = { api_host: "https://eu.i.posthog.com" };
    this.client.init(key, options); // expect: SR-001 unresolved
  }
}
