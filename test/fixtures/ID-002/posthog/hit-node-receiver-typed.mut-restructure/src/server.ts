import type { PostHog } from "posthog-node";

const registry = new Map<string, PostHog>();

function getClient(): PostHog | null {
  return registry.get("default") ?? null;
}

export function onLogin(user: { id: string; email: string }): void {
  const properties = { email: user.email }; // expect: ID-002 unresolved
  getClient()?.identify({ distinctId: user.id, properties });
}
