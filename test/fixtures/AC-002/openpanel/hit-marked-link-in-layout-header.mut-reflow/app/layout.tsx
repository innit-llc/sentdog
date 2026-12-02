import { OpenPanelComponent } from "@openpanel/nextjs";
import { SiteHeader } from "../components/site-header";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <OpenPanelComponent clientId="fixture-client" trackAttributes trackScreenViews />
        <SiteHeader />
        {children}
      </body>
    </html>
  );
}
