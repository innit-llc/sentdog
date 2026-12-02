import { PostHog } from "posthog-node";
import { createRecorder } from "./recorder.js";
let client = new PostHog(process.env.POSTHOG_KEY, { host: "https://eu.i.posthog.com" });
if (process.env.NODE_ENV === "test") client = createRecorder();
export function onLogin(user) {
  client.identify({ distinctId: user.id, properties: { email: user.email, plan: user.plan } });
}
