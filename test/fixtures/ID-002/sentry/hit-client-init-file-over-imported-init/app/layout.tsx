import type { ReactNode } from "react";
import { SessionReporter } from "../components/session-reporter";

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <SessionReporter email="someone@example.com" />
        {children}
      </body>
    </html>
  );
}
