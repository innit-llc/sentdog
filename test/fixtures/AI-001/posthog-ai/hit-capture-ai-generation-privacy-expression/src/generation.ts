import { captureAiGeneration } from "@posthog/ai";
import { PostHog } from "posthog-node";

const analytics = new PostHog(process.env.POSTHOG_KEY ?? "", { host: "https://eu.i.posthog.com" });

export async function recordGeneration(userId: string, consented: boolean, prompt: string, answer: string) {
  await captureAiGeneration(analytics, {
    distinctId: userId,
    model: "gpt-4o-mini",
    input: prompt,
    output: answer,
    privacyMode: !consented, // expect: AI-001 unresolved
  });
}
