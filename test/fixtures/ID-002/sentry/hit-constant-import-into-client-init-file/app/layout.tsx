import type { ReactNode } from "react";
import { AccountTracker } from "../components/account-tracker";
import { Monitor } from "../components/monitor";

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Monitor />
        <AccountTracker email="someone@example.com" />
        {children}
      </body>
    </html>
  );
}
