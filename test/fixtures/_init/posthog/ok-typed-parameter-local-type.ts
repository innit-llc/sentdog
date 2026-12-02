import type { Tracker } from "./tracker";

export function startAnalytics(posthog: Tracker, key: string): void {
  posthog.init(key, { api_host: "/ingest" });
}
