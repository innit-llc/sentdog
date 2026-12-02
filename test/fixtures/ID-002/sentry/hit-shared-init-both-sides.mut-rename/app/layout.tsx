import type { ReactNode } from "react";
import { TelemetryShell } from "../components/telemetry-shell";

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <TelemetryShell>{children}</TelemetryShell>
      </body>
    </html>
  );
}
