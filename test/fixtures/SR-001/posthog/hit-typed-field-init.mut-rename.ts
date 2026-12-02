import type { PostHog as ProductAnalytics } from "posthog-js";

export class Tracking {
  private sdk: ProductAnalytics | undefined;

  boot(sdk: ProductAnalytics, token: string): void {
    this.sdk = sdk;
    this.sdk.init(token, { api_host: "https://us.i.posthog.com" }); // expect: SR-001 unresolved
  }
}
