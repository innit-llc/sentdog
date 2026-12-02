import type { ReactNode } from "react";
import { MemberProvider } from "../components/member-provider";

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <MemberProvider>{children}</MemberProvider>
      </body>
    </html>
  );
}
