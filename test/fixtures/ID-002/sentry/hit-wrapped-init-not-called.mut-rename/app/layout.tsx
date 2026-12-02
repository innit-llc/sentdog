import type { ReactNode } from "react";
import { AccountBeacon } from "../components/account-beacon";

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <AccountBeacon email="someone@example.com" />
        {children}
      </body>
    </html>
  );
}
