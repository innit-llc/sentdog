import type { ReactNode } from "react";
import { PaymentForm } from "../components/payment-form";

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <PaymentForm />
        {children}
      </body>
    </html>
  );
}
