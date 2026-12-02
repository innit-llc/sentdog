import { captureAiGeneration } from "@posthog/ai";
import { PostHog } from "posthog-node";

const analytics = new PostHog(process.env.POSTHOG_KEY ?? "", { host: "https://eu.i.posthog.com" });

export async function recordUsage(userId: string, inputTokens: number, outputTokens: number) {
  await captureAiGeneration(analytics, {
    distinctId: userId,
    model: "gpt-4o-mini",
    input: null,
    usage: { inputTokens, outputTokens },
    latency: 1.2,
  });
}
