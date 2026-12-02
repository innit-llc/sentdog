import { PostHog } from "posthog-node";
const client = new PostHog(process.env.POSTHOG_KEY, { host: "https://eu.i.posthog.com" });
function traitsOf(user) {
  return { plan: user.plan };
}
export async function onLogin(user) {
  await client.captureImmediate({ distinctId: user.id, event: "login", properties: { $set: { name: user.displayName } } }); // expect: ID-002 code
  return traitsOf(user);
}
