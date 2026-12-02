import { PostHog } from "posthog-node";

export async function recordSignup(
  account: { id: string },
): Promise<void> {
  const client = new PostHog(
    process.env.POSTHOG_KEY ?? "",
  );
  client.capture({
    distinctId: account.id,
    event: "signed up",
  });
  await client.shutdown();
}
