import { PostHogProvider } from "@posthog/next";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <PostHogProvider clientOptions={{ api_host: "/ingest" }}>{children}</PostHogProvider> {/* expect-init: posthog posthog-next-provider */}
      </body>
    </html>
  );
}
