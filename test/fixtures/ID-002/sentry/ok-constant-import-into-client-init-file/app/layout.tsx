import type { ReactNode } from "react";
import { AccountTracker } from "../components/account-tracker";
import { Monitor } from "../components/monitor";

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Monitor />
        <AccountTracker accountId="a-1" plan="pro" />
        {children}
      </body>
    </html>
  );
}
