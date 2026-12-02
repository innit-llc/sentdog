import { PostHogProvider } from "@posthog/next/pages";

export default function App({ Component, pageProps }: { Component: React.FC; pageProps: object }) {
  return (
    <PostHogProvider apiKey="key" clientOptions={{ capture_pageview: true }}> {/* expect-init: posthog posthog-next-provider */}
      <Component {...pageProps} />
    </PostHogProvider>
  );
}
