import type { ReactNode } from "react";
import { SignedIn } from "../components/signed-in";
import { Provider } from "../components/provider";

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Provider />
        <SignedIn email="someone@example.com" />
        {children}
      </body>
    </html>
  );
}
