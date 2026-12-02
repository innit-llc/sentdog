import analytics from "posthog-js";

export function bootWidget(): void {
  analytics.init(import.meta.env.VITE_WIDGET_TOKEN, { api_host: "https://us.i.posthog.com" });
}
