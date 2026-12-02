import type { ReactNode } from "react";
import { AccountTracker } from "../components/account-tracker";
import { ErrorShell } from "../components/error-shell";

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <ErrorShell />
        <AccountTracker accountId="a-1" plan="pro" />
        {children}
      </body>
    </html>
  );
}
