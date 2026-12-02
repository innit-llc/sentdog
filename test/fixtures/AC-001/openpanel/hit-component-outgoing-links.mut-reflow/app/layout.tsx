import { OpenPanelComponent } from "@openpanel/nextjs";
export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>
        <OpenPanelComponent
          clientId="fixture-client"
          trackScreenViews
          trackOutgoingLinks // expect: AC-001 code
        />
        {children}
      </body>
    </html>
  );
}
