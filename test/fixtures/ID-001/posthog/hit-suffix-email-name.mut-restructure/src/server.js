import { PostHog } from "posthog-node";
const client = new PostHog(process.env.POSTHOG_KEY, { host: "https://eu.i.posthog.com" });
export function onSignup(signupEmailAddress) {
  const message = { distinctId: signupEmailAddress }; // expect: ID-001 unresolved
  client.identify(message);
}
