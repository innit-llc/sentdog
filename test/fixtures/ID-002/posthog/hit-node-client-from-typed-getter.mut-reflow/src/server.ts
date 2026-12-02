import { getClient } from "./client";

export function onSignup(user: { id: string; email: string }): void {
  const client = getClient();
  if (client) {
    client.identify({
      distinctId: user.id,
      properties: {
        email: user.email, // expect: ID-002 unresolved
      },
    });
  }
}
