import { GoogleAnalytics as SiteTag } from "@next/third-parties/google";

export default function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <html lang="de">
      <body>
        {children}
        <SiteTag gaId="G-FIXTURE02" /> {/* expect: CN-001 vendor-default */}
      </body>
    </html>
  );
}
