import { LangChainCallbackHandler } from "@posthog/ai/langchain";
import { PostHog } from "posthog-node";

const phClient = new PostHog(process.env.POSTHOG_KEY ?? "", { host: "https://eu.i.posthog.com" });

export const handler = new LangChainCallbackHandler({ client: phClient, privacyMode: true });
