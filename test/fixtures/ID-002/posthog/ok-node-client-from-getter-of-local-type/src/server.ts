import type { PostHog } from "./types";

function clientFor(name: string): PostHog | null {
  return name === "default" ? null : null;
}

export function onSignup(user: { id: string; email: string }): void {
  const client = clientFor("default");
  client?.identify({ distinctId: user.id, properties: { email: user.email } });
}
