import type { ReactNode } from "react";
import { AccountTracker } from "../components/account-tracker";
import { ErrorShell } from "../components/error-shell";

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <ErrorShell>
          <AccountTracker email="someone@example.com" />
          {children}
        </ErrorShell>
      </body>
    </html>
  );
}
