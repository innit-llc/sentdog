import { PostHogProvider } from "posthog-js/react";

export function Root({ children }: { children: React.ReactNode }) {
  return (
    <PostHogProvider apiKey={process.env.NEXT_PUBLIC_KEY} options={{ api_host: "/ingest" }}> {/* expect-init: posthog posthog-react-provider-apikey */}
      {children}
    </PostHogProvider>
  );
}
