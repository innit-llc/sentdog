import type { ReactNode } from "react";
import { ProfileSync } from "../components/profile-sync";
import { TelemetryGate } from "../components/telemetry-gate";

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <TelemetryGate />
        <ProfileSync email="someone@example.com" />
        {children}
      </body>
    </html>
  );
}
