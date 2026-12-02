import { captureAiGeneration } from "@posthog/ai";
import { PostHog } from "posthog-node";

const analytics = new PostHog(process.env.POSTHOG_KEY ?? "", { host: "https://eu.i.posthog.com" });

export function generationLogger(userId: string, isApproved: (id: string) => boolean) {
  const keepText = isApproved(userId);
  let lastPrompt: unknown;
  return {
    onStart(prompt: unknown) {
      lastPrompt = prompt;
    },
    onEnd(answer: unknown) {
      return captureAiGeneration(analytics, {
        distinctId: userId,
        input: lastPrompt ?? null,
        output: answer,
        privacyMode: !keepText, // expect: AI-001 unresolved
      });
    },
  };
}
