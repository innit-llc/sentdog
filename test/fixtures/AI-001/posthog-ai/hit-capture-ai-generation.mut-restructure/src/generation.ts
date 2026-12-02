import { captureAiGeneration } from "@posthog/ai";
import { PostHog } from "posthog-node";

const analytics = new PostHog(process.env.POSTHOG_KEY ?? "", { host: "https://eu.i.posthog.com" });

function generationEvent(userId: string, prompt: string, answer: string) {
  const event = { distinctId: userId, provider: "openai", model: "gpt-4o-mini" };
  return { ...event, input: [{ role: "user", content: prompt }], output: [{ role: "assistant", content: answer }] };
}

export function tracker(userId: string) {
  return {
    onFinish(prompt: string, answer: string) {
      const details = generationEvent(userId, prompt, answer);
      return captureAiGeneration(analytics, details); // expect: AI-001 unresolved
    },
  };
}
