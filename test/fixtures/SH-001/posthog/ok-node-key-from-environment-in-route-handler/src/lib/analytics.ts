import { PostHog } from "posthog-node";
const client = new PostHog(process.env.POSTHOG_KEY as string, { host: "https://eu.i.posthog.com" });
export async function trackServerEvent(name: string) {
  client.capture({ distinctId: "server", event: name });
}
