import type { ReactNode } from "react";
import { ProfileSync } from "../components/profile-sync";

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <ProfileSync email="someone@example.com" />
        {children}
      </body>
    </html>
  );
}
