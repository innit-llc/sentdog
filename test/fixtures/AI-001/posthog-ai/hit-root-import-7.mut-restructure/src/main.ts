import * as PostHogAI from "@posthog/ai";
import { phClient } from "./analytics";

export function assistant() {
  return new PostHogAI.Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, posthog: phClient }); // expect: AI-001 unresolved
}
