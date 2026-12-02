import posthog from "posthog-js";

export function startEmbed(): void {
  posthog.init(
    import.meta.env.VITE_EMBED_KEY,
    {
      api_host: "https://us.i.posthog.com",
    },
  );
}
