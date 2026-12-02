import posthog from "posthog-js";
import { PostHogProvider } from "posthog-js/react";

export const Root = ({ children }: { children: React.ReactNode }) => (
  <PostHogProvider client={posthog}>{children}</PostHogProvider>
);
