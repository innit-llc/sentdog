import { captureAiGeneration } from "@posthog/ai";
import { PostHog } from "posthog-node";

const analytics = new PostHog(process.env.POSTHOG_KEY ?? "", { host: "https://eu.i.posthog.com" });

export async function recordGeneration(userId: string, prompt: string, answer: string) {
  await captureAiGeneration(analytics, { // expect: AI-001 unresolved
    distinctId: userId,
    provider: "openai",
    model: "gpt-4o-mini",
    input: [{ role: "user", content: prompt }],
    output: [{ role: "assistant", content: answer }],
  });
}
