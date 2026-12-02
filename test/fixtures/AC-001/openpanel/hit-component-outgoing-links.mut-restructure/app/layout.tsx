import { OpenPanelComponent } from "@openpanel/nextjs";
const analytics = { clientId: "fixture-client", trackOutgoingLinks: true }; // expect: AC-001 code
export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>
        <OpenPanelComponent {...analytics} trackScreenViews />
        {children}
      </body>
    </html>
  );
}
