import { PostHog } from "posthog-node";
const client = new PostHog(process.env.POSTHOG_KEY, { host: "https://eu.i.posthog.com" });
export function onEmailChange(newEmail) {
  client.identify({
    distinctId: newEmail, // expect: ID-001 unresolved
  });
}
export function onView(viewerEmail) {
  client.identify({
    distinctId: viewerEmail, // expect: ID-001 unresolved
    properties: { plan: "free" },
  });
}
