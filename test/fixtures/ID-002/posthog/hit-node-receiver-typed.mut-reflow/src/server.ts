import type { PostHog } from "posthog-node";

export class Telemetry {
  private client: PostHog;

  constructor(client: PostHog) {
    this.client = client;
  }

  onLogin(user: { id: string; email: string }): void {
    this.client.identify({
      distinctId: user.id,
      properties: {
        email: user.email, // expect: ID-002 unresolved
      },
    });
  }
}
