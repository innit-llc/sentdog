import type { PostHog } from "posthog-node";

let current: PostHog | null = null;

export function setClient(next: PostHog): void {
  current = next;
}

export function getClient(): PostHog | null {
  return lookup();
}

function lookup(): PostHog | null {
  return current;
}
