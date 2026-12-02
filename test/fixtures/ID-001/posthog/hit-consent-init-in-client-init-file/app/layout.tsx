import type { ReactNode } from "react";
import { AnalyticsProvider } from "../components/analytics-provider";
import { SignedIn } from "../components/signed-in";

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <AnalyticsProvider>
          <SignedIn email="someone@example.com" />
          {children}
        </AnalyticsProvider>
      </body>
    </html>
  );
}
