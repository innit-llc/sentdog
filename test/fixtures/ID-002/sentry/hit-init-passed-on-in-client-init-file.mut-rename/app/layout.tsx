import type { ReactNode } from "react";
import { ProfileSync } from "../components/profile-sync";
import { CrashBoundary } from "../components/crash-boundary";

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <CrashBoundary>
          <ProfileSync email="someone@example.com" />
          {children}
        </CrashBoundary>
      </body>
    </html>
  );
}
