import { PostHogProvider } from "posthog-js/react";
import posthog from "./lib/analytics";

export const Root = ({ children }: { children: React.ReactNode }) => (
  <PostHogProvider client={posthog}>{children}</PostHogProvider>
);
