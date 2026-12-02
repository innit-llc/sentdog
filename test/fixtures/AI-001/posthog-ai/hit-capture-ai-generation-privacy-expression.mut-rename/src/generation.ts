import { captureAiGeneration as sendLlmEvent } from "@posthog/ai";
import { PostHog } from "posthog-node";

const productEvents = new PostHog(process.env.PH_PROJECT_TOKEN ?? "", { host: "https://us.i.posthog.com" });

export async function saveCompletion(memberId: string, settings: { shareTranscripts: boolean }, question: string, reply: string) {
  await sendLlmEvent(productEvents, {
    distinctId: memberId,
    model: "claude-haiku",
    input: question,
    output: reply,
    privacyMode: settings.shareTranscripts === false, // expect: AI-001 unresolved
  });
}
