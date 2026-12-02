import { PostHog } from "posthog-node";
const client = new PostHog(process.env.POSTHOG_KEY, { host: "https://eu.i.posthog.com" });
export function onAccountMerge(user, previous) {
  client.alias({ distinctId: user.id, alias: previous.id });
}
