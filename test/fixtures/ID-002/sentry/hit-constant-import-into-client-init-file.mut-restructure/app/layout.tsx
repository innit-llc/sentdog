import type { ReactNode } from "react";
import { AccountTracker } from "../components/account-tracker";

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <AccountTracker email="someone@example.com" />
        {children}
      </body>
    </html>
  );
}
