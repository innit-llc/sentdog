import { PostHog } from "posthog-node";

export async function noteJoin(member: { uid: string }): Promise<void> {
  const tracker = new PostHog(process.env.ANALYTICS_TOKEN ?? "");
  tracker.capture({ distinctId: member.uid, event: "joined" });
  await tracker.shutdown();
}
