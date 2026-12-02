import type { Mixpanel } from "mixpanel";

export function eventsOf(client: Mixpanel | null): number {
  return client === null ? 0 : 1;
}
