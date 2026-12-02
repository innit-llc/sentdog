import type { ReactNode } from "react";
import { ProfileSync } from "../components/profile-sync";
import { MetricsBoot } from "../components/metrics-boot";

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <MetricsBoot />
        <ProfileSync email="someone@example.com" />
        {children}
      </body>
    </html>
  );
}
