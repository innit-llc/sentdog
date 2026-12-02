import type { ReactNode } from "react";
import { MonitoringProvider } from "../components/monitoring-provider";

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <MonitoringProvider>{children}</MonitoringProvider>
      </body>
    </html>
  );
}
