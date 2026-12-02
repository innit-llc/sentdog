import { captureAiGeneration as logLlmCall } from "@posthog/ai";
import { PostHog } from "posthog-node";

const productEvents = new PostHog(process.env.PH_PROJECT_TOKEN ?? "", { host: "https://us.i.posthog.com" });

export async function saveCompletion(memberId: string, question: string, reply: string) {
  await logLlmCall(productEvents, { // expect: AI-001 unresolved
    distinctId: memberId,
    provider: "anthropic",
    model: "claude-haiku",
    input: [{ role: "user", content: question }],
    output: [{ role: "assistant", content: reply }],
  });
}
