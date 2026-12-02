import { OpenPanelComponent } from "@openpanel/nextjs";
export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>
        <OpenPanelComponent clientId="fixture-client" trackScreenViews trackOutgoingLinks={false} />
        {children}
      </body>
    </html>
  );
}
