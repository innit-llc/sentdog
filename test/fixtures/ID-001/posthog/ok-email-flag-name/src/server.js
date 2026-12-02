import { PostHog } from "posthog-node";
const client = new PostHog(process.env.POSTHOG_KEY, { host: "https://eu.i.posthog.com" });
export function onVerify(account, emailVerified, hasEmail) {
  client.identify({ distinctId: emailVerified ? account.id : account.anonymousId });
  client.identify({ distinctId: hasEmail });
}
