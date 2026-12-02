import { PostHog } from "./local-client";
import { PostHogProvider } from "./local-provider";

const analytics = { init(key: string) { return key; } };
analytics.init("key");

const server = new PostHog("key", { host: "https://example.com" });
server.capture({ distinctId: "1", event: "x" });

export const Wrapper = () => <PostHogProvider apiKey="key" />;
const mention = "window.posthog is set by the snippet";
