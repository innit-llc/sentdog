import type { PostHog as ProductAnalytics } from "posthog-node";

export class Events {
  private sink: ProductAnalytics;

  constructor(sink: ProductAnalytics) {
    this.sink = sink;
  }

  afterSignIn(member: { id: string; email: string }): void {
    this.sink.identify({ distinctId: member.id, properties: { email: member.email } }); // expect: ID-002 unresolved
  }
}
