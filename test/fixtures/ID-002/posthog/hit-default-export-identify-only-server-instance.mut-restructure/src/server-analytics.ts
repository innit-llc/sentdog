import { PostHog } from "posthog-node";

const client = new PostHog(process.env.POSTHOG_KEY ?? "");

export const serverAnalytics = {
  async signup(account: { id: string }): Promise<void> {
    client.capture({ distinctId: account.id, event: "signed up" });
    await client.flush();
  },
};
