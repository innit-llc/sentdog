import type { ReactNode } from "react";
import { MemberSync } from "../components/member-sync";

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <MemberSync />
        {children}
      </body>
    </html>
  );
}
