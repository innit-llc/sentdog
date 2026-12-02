import type { ReactNode } from "react";
import { AccountSync } from "../components/account-sync";

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <AccountSync />
        {children}
      </body>
    </html>
  );
}
