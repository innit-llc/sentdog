import { PostHog } from "posthog-node";

const tracker = new PostHog(process.env.ANALYTICS_TOKEN ?? "");

export async function noteJoin(member: { uid: string }): Promise<void> {
  tracker.capture({ distinctId: member.uid, event: "joined" });
  await tracker.flush();
}
