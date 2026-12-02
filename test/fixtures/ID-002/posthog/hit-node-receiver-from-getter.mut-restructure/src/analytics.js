import { PostHog } from "posthog-node";
let instance = null;
export const analytics = () => (instance ??= new PostHog(process.env.POSTHOG_KEY, { host: "https://eu.i.posthog.com" }));
