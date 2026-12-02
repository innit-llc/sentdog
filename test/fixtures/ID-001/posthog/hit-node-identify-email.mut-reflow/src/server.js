import { PostHog } from "posthog-node";
const client = new PostHog(
  process.env.POSTHOG_KEY,
  { host: "https://eu.i.posthog.com" },
);
export function onSignup(user) {
  client.identify({
    distinctId: user.email, // expect: ID-001 code
    properties: { plan: user.plan },
  });
}
