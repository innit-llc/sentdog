import { captureAiGeneration } from "@posthog/ai";
import { PostHog } from "posthog-node";

const analytics = new PostHog(process.env.POSTHOG_KEY ?? "", { host: "https://eu.i.posthog.com" });

export function usageReporter(userEmail: string) {
  return {
    onEnd(inputTokens: number) {
      return captureAiGeneration(analytics, {
        model: "gpt-4o-mini",
        usage: { inputTokens },
        distinctId: userEmail, // expect: ID-001 unresolved
      });
    },
  };
}
