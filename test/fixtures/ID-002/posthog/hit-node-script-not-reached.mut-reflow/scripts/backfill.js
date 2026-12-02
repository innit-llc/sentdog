import { PostHog } from "posthog-node";
const client = new PostHog(
  process.env.POSTHOG_KEY,
  { host: "https://eu.i.posthog.com" },
);
export function backfill(rows) {
  for (const row of rows) {
    client.identify({
      distinctId: row.id,
      properties: {
        email: row.email, // expect: ID-002 unresolved
      },
    });
  }
}
