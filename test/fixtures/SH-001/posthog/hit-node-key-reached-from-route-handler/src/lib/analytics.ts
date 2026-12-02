import { PostHog } from "posthog-node";
const client = new PostHog(process.env.POSTHOG_KEY ?? "phc_RouteFixtureTokn0123456789abcdefghijklmnopq", { host: "https://eu.i.posthog.com" }); // expect: SH-001 code
export async function trackServerEvent(name: string) {
  client.capture({ distinctId: "server", event: name });
}
