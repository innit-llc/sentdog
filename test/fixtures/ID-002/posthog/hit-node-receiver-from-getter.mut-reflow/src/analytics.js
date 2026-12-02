import { PostHog } from "posthog-node";

let instance;

export function analytics() {
  if (!instance && process.env.POSTHOG_KEY) {
    instance = new PostHog(
      process.env.POSTHOG_KEY,
      { host: "https://eu.i.posthog.com" },
    );
  }

  return instance;
}
