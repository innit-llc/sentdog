import Script from "next/script";
import { SUPPORT_LOADER } from "./config";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        {children}
        <Script id="support-loader" src={SUPPORT_LOADER} strategy="afterInteractive" /> {/* expect-init: hubspot hubspot-script */}
      </body>
    </html>
  );
}
