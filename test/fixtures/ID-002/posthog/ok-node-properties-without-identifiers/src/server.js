import { PostHog } from "posthog-node";
const client = new PostHog(process.env.POSTHOG_KEY, { host: "https://eu.i.posthog.com" });
export function onLogin(user) {
  client.identify({ distinctId: user.id, properties: { plan: user.plan, seats: user.seats } });
  client.capture({ distinctId: user.id, event: "login", properties: { source: "web" } });
}
