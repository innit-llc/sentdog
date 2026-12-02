import { PostHog } from "posthog-node";
const client = new PostHog(process.env.POSTHOG_KEY, { host: "https://eu.i.posthog.com" });
export function onEmailChange(user, previous) {
  client.alias({
    distinctId: previous.id,
    alias: user.email, // expect: ID-001 code
  });
}
