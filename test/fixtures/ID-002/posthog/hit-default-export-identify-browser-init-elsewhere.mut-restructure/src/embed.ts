import posthog from "posthog-js";

export const embed = {
  start(): void {
    posthog.init(import.meta.env.VITE_EMBED_KEY, { api_host: "https://us.i.posthog.com" });
  },
};
