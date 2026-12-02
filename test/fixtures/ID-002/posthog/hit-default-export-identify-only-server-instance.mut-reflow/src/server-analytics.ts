import { PostHog } from "posthog-node";

const client = new PostHog(
  process.env.POSTHOG_KEY ?? "",
);

export async function recordSignup(
  account: { id: string },
): Promise<void> {
  client.capture({
    distinctId: account.id,
    event: "signed up",
  });
  await client.flush();
}
