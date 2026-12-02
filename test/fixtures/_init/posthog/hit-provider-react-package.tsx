import * as PH from "@posthog/react";

export const Root = ({ children }: { children: React.ReactNode }) => (
  <PH.PostHogProvider apiKey="key" options={{ disable_session_recording: true }}> {/* expect-init: posthog posthog-react-provider-apikey */}
    {children}
  </PH.PostHogProvider>
);
