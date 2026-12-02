import { PostHog } from "posthog-node";
const analytics = new PostHog(process.env.POSTHOG_KEY, { host: "https://eu.i.posthog.com" });
export function onAddressChange(updatedEmail) {
  analytics.identify({ distinctId: updatedEmail }); // expect: ID-001 unresolved
}
export function onOpen(reader_email) {
  analytics.identify({ distinctId: reader_email, properties: { plan: "free" } }); // expect: ID-001 unresolved
}
