import { GoogleAnalytics } from "@next/third-parties/google";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
      <GoogleAnalytics gaId="G-FIXTURE01" /> {/* expect: CN-001 vendor-default */}
    </html>
  );
}
