import { PostHog } from "posthog-node";
const LOCAL_KEY = "phc_NodeFixtureToken0123456789abcdefghijklmnopq";
const apiKey = process.env.NODE_ENV === "test" ? LOCAL_KEY : process.env.POSTHOG_KEY;
export const client = new PostHog(apiKey, { host: "https://eu.i.posthog.com" });
