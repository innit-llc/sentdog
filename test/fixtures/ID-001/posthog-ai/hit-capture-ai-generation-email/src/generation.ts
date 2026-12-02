import { captureAiGeneration } from "@posthog/ai";
import { PostHog } from "posthog-node";

const analytics = new PostHog(process.env.POSTHOG_KEY ?? "", { host: "https://eu.i.posthog.com" });

export async function recordUsage(user: { email: string }, inputTokens: number) {
  await captureAiGeneration(analytics, {
    distinctId: user.email, // expect: ID-001 unresolved
    model: "gpt-4o-mini",
    usage: { inputTokens },
  });
}
