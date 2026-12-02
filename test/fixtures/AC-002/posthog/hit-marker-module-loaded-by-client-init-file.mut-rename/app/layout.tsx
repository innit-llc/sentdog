import type { ReactNode } from "react";
import { CardForm } from "../components/card-form";

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <CardForm />
        {children}
      </body>
    </html>
  );
}
