import { captureAiGeneration as logModelCall } from "@posthog/ai";
import { PostHog } from "posthog-node";

const productEvents = new PostHog(process.env.PH_PROJECT_TOKEN ?? "", { host: "https://us.i.posthog.com" });

export async function saveUsage(member: { emailAddress: string }, promptTokens: number) {
  await logModelCall(productEvents, {
    distinctId: member.emailAddress, // expect: ID-001 unresolved
    model: "claude-haiku",
    usage: { inputTokens: promptTokens },
  });
}
