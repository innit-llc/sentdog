import type { ReactNode } from "react";
import { StatsRoot } from "../components/stats-root";
import { MemberLink } from "../components/member-link";

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <StatsRoot>
          <MemberLink email="someone@example.com" />
          {children}
        </StatsRoot>
      </body>
    </html>
  );
}
