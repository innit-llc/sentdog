import type { PostHog } from "posthog-node";

const clients = new Map<string, PostHog>();

function clientFor(name: string): PostHog | null {
  return clients.get(name) ?? null;
}

export async function onSignup(user: { id: string; email: string }): Promise<void> {
  try {
    const client = clientFor("default");
    const properties = { email: user.email }; // expect: ID-002 unresolved
    client?.identify({ distinctId: user.id, properties });
  } catch {
    // ignored
  }
}
