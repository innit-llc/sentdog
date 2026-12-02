import { PostHog } from "posthog-node";
const client = new PostHog(process.env.POSTHOG_KEY, { host: "https://eu.i.posthog.com" });
const eventFor = (user, form) => ({ distinctId: user.id, event: "password_reset", properties: { password: form.password } }); // expect: ER-003 code
export function onReset(user, form) {
  client.capture(eventFor(user, form));
}
