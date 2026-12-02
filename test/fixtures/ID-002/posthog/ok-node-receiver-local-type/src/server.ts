import type { PostHog } from "./sink";

export class Telemetry {
  private client: PostHog | null = null;

  onLogin(user: { id: string; email: string }): void {
    this.client?.identify({ distinctId: user.id, properties: { email: user.email } });
  }
}
