import type { PostHog } from "./types";

export class Analytics {
  private client: PostHog | null = null;

  start(client: PostHog, key: string): void {
    this.client = client;
    this.client.init(key, { api_host: "https://eu.i.posthog.com" });
  }
}
